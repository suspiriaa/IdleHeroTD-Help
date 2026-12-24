// Range and reach, as styles.json rangeRule states them: range = baseRange × baseRangeRatio ×
// (1 + rarityStep × (rarity − 1)) × rangeSum × rangeSlider in scene units, every term of the sum a
// fraction of the base range, all in float32 (cl::bkw and cl::bkx keep Single values). A member is in
// reach when dx² + dz² <= range² on the ground plane; only the owner's range counts.
import { accountFlag, perkValue, placementValue } from './account'
import { add32, f32, mul32, scaled32, sub32 } from './f32'
import { bucket, readLevel } from './reads'
import type { ReadEnv } from './reads'
import { ilMethod, ilRefs, styleSpec, tablesOf } from './tables'
import type { PerkSpec, RangeTerm } from './tables'
import type { Aggregates, EvalContext, GroundPosition, Instance } from './types'

/**
 * Range terms of styles.json rangeRule the evaluator leaves out: the run and temporary levels the
 * table excludes (`evaluate.excluded`) and the astral map term, whose perk group is server-set and not
 * part of an account. A test checks this list against the table.
 */
export const RANGE_TERMS_NOT_MODELLED = Object.freeze(['astralMapPerkRange', 'wavePerkRange', 'skillRangeHero35', 'rangeSpell'])

/** Squared X/Z distance in float32. */
export function distanceSq32(a: GroundPosition, b: GroundPosition): number {
  const dx = sub32(f32(b.x), f32(a.x))
  const dz = sub32(f32(b.z), f32(a.z))
  return add32(mul32(dx, dx), mul32(dz, dz))
}

/** cl::bmk: the member position is within the owner's range, the boundary included (dx² + dz² ≤ range², cl::bmk IL_002B-IL_0068). */
export const inReach = (owner: GroundPosition, member: GroundPosition, range: number): boolean =>
  distanceSq32(owner, member) <= mul32(range, range)

/** baseRange × baseRangeRatio × (1 + rarityStep × (rarity − 1)): the range at a range sum of 1. */
export function baseRange(inst: Pick<Instance, 'hero'>, ctx: Pick<EvalContext, 'models'>): number {
  const { baseRange: scale, rarityStep } = tablesOf(ctx.models).styles.rangeRule.constants
  const rarity = add32(1, scaled32(rarityStep.value, inst.hero.rarity - 1))
  return mul32(mul32(f32(scale.value), f32(inst.hero.baseRangeRatio)), rarity)
}

const termPerks = new WeakMap<RangeTerm, PerkSpec[]>()

// The map perks read in the term's method (one per map), found once.
function perksOfTerm(term: RangeTerm, env: ReadEnv): PerkSpec[] {
  let perks = termPerks.get(term)
  if (!perks) {
    const methods = new Set(ilRefs(term.il).map(ilMethod))
    perks = env.tables.goalsMaps.mapPerks.perks.filter((perk) => perk.readers.some((reader) => methods.has(ilMethod(reader))))
    termPerks.set(term, perks)
  }
  return perks
}

// Only the perk of the current map can act.
function mapPerkTerm(term: RangeTerm, env: ReadEnv): number {
  let sum = 0
  for (const perk of perksOfTerm(term, env)) {
    const value = perkValue(perk, env.ctx, env.tables)
    if (value !== 0) sum = add32(sum, scaled32(term.perLevel ?? 0, value))
  }
  return sum
}

function placementTerm(term: RangeTerm, env: ReadEnv): number {
  const method = ilMethod(term.il)
  const bonus = env.tables.goalsMaps.placementBonuses.bonuses.find((entry) => ilMethod(entry.reader) === method)
  if (!bonus) throw new Error(`goals-maps.json has no placement bonus read in ${method}`)
  return scaled32(term.perLevel ?? 0, placementValue(bonus, env.inst, env.ctx, env.tables))
}

// The range constants of the instance's style, read in the term's method (styles.json personal effects).
function styleTerm(term: RangeTerm, env: ReadEnv): number {
  const method = ilMethod(ilRefs(term.il)[0])
  let sum = 0
  for (const entry of styleSpec(env.tables, env.inst.style).personal) {
    if (ilMethod(entry.il) === method && entry.op === 'add') sum = add32(sum, f32(entry.value))
  }
  return sum
}

function readTerm(term: RangeTerm, env: ReadEnv): number {
  const read = term.reads ?? ''
  const { vocabulary } = env.tables
  if (read === vocabulary.perkHelper) return mapPerkTerm(term, env)
  if (read === vocabulary.placementHelper) return placementTerm(term, env)
  if (read === vocabulary.styleField) return styleTerm(term, env)
  if (bucket(env, read) === 'save' && term.perLevel === undefined) {
    return term.value !== undefined && accountFlag(env.ctx.account, read) ? f32(term.value) : 0
  }
  return scaled32(term.perLevel ?? 0, readLevel(read, env))
}

/** One term of the range sum; 0 for a term of an excluded level or an astral term. */
export function rangeTermValue(term: RangeTerm, inst: Instance, aggregates: Aggregates, ctx: EvalContext): number {
  const tables = tablesOf(ctx.models)
  if (!tables.styles.rangeRule.evaluate.levels.includes(term.level)) return 0
  if (term.reads === tables.vocabulary.astralField) return 0
  const env: ReadEnv = { inst, aggregates, ctx, tables }
  if (term.loads !== undefined) return readLevel(term.loads, env)
  return readTerm(term, env)
}

/** The range sum of cl::bkw: the start, the team, account and map terms of cl::bkx, then the instance's own. */
export function rangeSum(inst: Instance, aggregates: Aggregates, ctx: EvalContext): number {
  const rule = tablesOf(ctx.models).styles.rangeRule
  let sum = f32(rule.constants.rangeSumStart.value)
  for (const term of rule.terms) sum = add32(sum, rangeTermValue(term, inst, aggregates, ctx))
  return sum
}

/** The full range of the instance in scene units: the reach of the synergies it owns (cl.range). */
export function heroRange(inst: Instance, aggregates: Aggregates, ctx: EvalContext): number {
  return mul32(mul32(baseRange(inst, ctx), rangeSum(inst, aggregates, ctx)), f32(inst.rangeSlider))
}
