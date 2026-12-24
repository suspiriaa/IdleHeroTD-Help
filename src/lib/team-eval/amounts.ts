// The int amount of one synergy activation (aggregation.json amount.synergy, ci::bcz) and of one
// reached milestone (amount.milestone, ci::bcx): the base times the team and account factor, the owner
// terms and the slot terms, all in float32, rounded half up last (amount.arithmetic, roundingOrder).
import { accountFlag, accountLevel, perkValue, placementValue } from './account'
import { f32, mul32, onePlus32 } from './f32'
import { bucket, readLevel } from './reads'
import type { ReadEnv } from './reads'
import { bbp, ilMethod, tablesOf } from './tables'
import type { AmountSpec, AmountTerm, TableIndex } from './tables'
import type { Aggregates, EvalContext, Instance } from './types'

/** Amount terms of the event level: a live event is not part of an account (none in v17.1, which dropped the synergy and milestone event). */
const EVENT_LEVEL = 'event'

/** A flag term: the list entry `index` when the table gives one, else the plain flag. */
export function flagOfTerm(field: string, index: number | undefined, env: Pick<ReadEnv, 'ctx'>): boolean {
  return accountFlag(env.ctx.account, field, index)
}

// The perk (goals-maps.json perks[].perk) or placement bonus (bonuses[].bonus) a slot term names.
function helperFactor(term: AmountTerm, env: ReadEnv): number {
  const { tables } = env
  if (term.reads === tables.vocabulary.perkHelper) {
    const perk = tables.goalsMaps.mapPerks.perks.find((entry) => entry.perk === term.perk)
    if (!perk) throw new Error(`amount term ${term.id}: names no map perk of goals-maps.json`)
    return onePlus32(term.perLevel ?? 0, perkValue(perk, env.ctx, tables))
  }
  const bonus = tables.goalsMaps.placementBonuses.bonuses.find((entry) => entry.bonus === term.bonus)
  if (!bonus) throw new Error(`amount term ${term.id}: names no placement bonus of goals-maps.json`)
  return onePlus32(term.perLevel ?? 0, placementValue(bonus, env.inst, env.ctx, tables))
}

// The owner's style constant read at this term's instruction (styles.json personal ownSynergyAmounts / ownMilestoneAmounts).
function styleFactor(term: AmountTerm, env: ReadEnv): number {
  const spec = env.tables.styles.styles[env.inst.style]
  const entry = spec?.personal.find((item) => item.il === term.il)
  return entry && entry.op === 'mul' ? f32(entry.value) : 1
}

function saveFactor(term: AmountTerm, env: ReadEnv): number {
  const field = term.reads ?? ''
  if (term.perLevel !== undefined) return onePlus32(term.perLevel, accountLevel(env.ctx.account, field))
  if (term.value === undefined) throw new Error(`amount term ${term.id}: no constant`)
  return flagOfTerm(field, term.index, env) ? f32(term.value) : 1
}

/** The factor one term gives; 1 when it does not apply (other slots, an event, the astral map). */
export function amountTermFactor(term: AmountTerm, env: ReadEnv, synergySlot: number | null): number {
  const { vocabulary } = env.tables
  if (term.slots && (synergySlot === null || synergySlot < term.slots[0] || synergySlot > term.slots[1])) return 1
  if (term.level === EVENT_LEVEL || term.reads === vocabulary.astralField) return 1
  if (term.loads !== undefined) return f32(readLevel(term.loads, env))
  const read = term.reads ?? ''
  if (read === vocabulary.perkHelper || read === vocabulary.placementHelper) return helperFactor(term, env)
  if (read === vocabulary.styleField) return styleFactor(term, env)
  if (bucket(env, read) === 'save') return saveFactor(term, env)
  if (term.perLevel !== undefined) return onePlus32(term.perLevel, readLevel(read, env))
  throw new Error(`amount term ${term.id}: no reader for ${read}`)
}

// The terms of an amount spec read in one method, in table order (kept per spec and method).
const termsCache = new WeakMap<AmountSpec, Map<string, AmountSpec['terms']>>()

function termsIn(spec: AmountSpec, method: string): AmountSpec['terms'] {
  let byMethod = termsCache.get(spec)
  if (!byMethod) termsCache.set(spec, (byMethod = new Map()))
  let terms = byMethod.get(method)
  if (!terms) byMethod.set(method, (terms = spec.terms.filter((term) => term.il !== undefined && ilMethod(term.il) === method)))
  return terms
}

function nestedProduct(spec: AmountSpec, method: string, env: ReadEnv, synergySlot: number | null): number {
  let product = f32(1)
  for (const term of termsIn(spec, method)) product = mul32(product, amountTermFactor(term, env, synergySlot))
  return product
}

function amountOf(spec: AmountSpec, base: number, env: ReadEnv, synergySlot: number | null): number {
  const roundMethod = env.tables.aggregation.amount.rounding.method
  let amount = f32(base)
  for (const term of termsIn(spec, spec.method)) {
    if (term.calls === roundMethod) return bbp(env.tables, amount)
    const factor = term.calls !== undefined ? nestedProduct(spec, term.calls, env, synergySlot) : amountTermFactor(term, env, synergySlot)
    amount = mul32(amount, factor)
  }
  throw new Error(`aggregation.json ${spec.method}: the amount has no rounding step`)
}

function envOf(owner: Instance, aggregates: Aggregates, ctx: EvalContext): ReadEnv {
  return { inst: owner, aggregates, ctx, tables: tablesOf(ctx.models) }
}

/** The int amount of a synergy of synergy slot `slot` with base `base`, owned by `owner` (ci::bcz). */
export function synergyAmount(base: number, slot: number, owner: Instance, aggregates: Aggregates, ctx: EvalContext): number {
  const env = envOf(owner, aggregates, ctx)
  return amountOf(env.tables.aggregation.amount.synergy, base, env, slot)
}

/** The int amount of a reached milestone with base `base` of the hero instance `inst` (ci::bcx). */
export function milestoneAmount(base: number, inst: Instance, aggregates: Aggregates, ctx: EvalContext): number {
  const env = envOf(inst, aggregates, ctx)
  return amountOf(env.tables.aggregation.amount.milestone, base, env, null)
}

/** The amount terms the evaluator leaves at 1: the event terms and the astral terms (server-set group). */
export function amountTermsNotModelled(tables: TableIndex): string[] {
  const { synergy, milestone } = tables.aggregation.amount
  return [...synergy.terms, ...milestone.terms]
    .filter((term) => term.level === EVENT_LEVEL || term.reads === tables.vocabulary.astralField)
    .map((term) => term.id)
}
