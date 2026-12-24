// The enemy tags of a goal: the aura and mark skills of the team whose effect a kill pays (skills-*.json,
// readAt death; skills.json applies names the goal and the op). goals.json killRules.auraCoverage is a
// modelChoice: an aura counts on the kills whose death point lies in the aura hero's range while its
// skill is active, so its weight is the hero's uptime when it covers the death point. Copies follow
// skills.json duplicateRules: `max` keeps the largest value of the active covering copies (the first in
// team order on a tie, which also gives the chances that come with it), `each` lets every copy mark
// other enemies. The uptime of an aura or mark hero is measured on the waves played (tag-timing.ts). On a
// lane the one-shot race decides, the marks are the ones the race played (LaneKill.marks). Elsewhere a
// copy's marks fall on the enemies that walk into its range alive: its marks of a wave (casts per second ×
// the wave's length × marks per cast) shared over them, the copies reaching an enemy adding up to at most
// one mark. The mastery accumulators of the ballista and the veteran (skill-mastery.json accumulator) enter as
// each copy's own count of the kills it covers in its window (mastery-accumulator.ts, a modelChoice): an enemy
// reads the largest among the active copies covering it. Other kill-rate dependent mastery terms are left out
// (skills.json notModelled).
import { add32, f32, mul32, roundHalfEven } from './f32'
import { inReach } from './geometry'
import { coverIntervals } from './lanes'
import type { LaneKill, RealizedTags } from './kill-share'
import type { SkillEffect } from './tables'
import type { TeamKills } from './team-kills'
import type { Goal, GroundPosition } from './types'
import { masteryOf } from './mastery'
import { accumulatorReads, accumulatorSpec, accumulatorTable, largestRead } from './mastery-accumulator'
import type { AccumulatorSlot } from './mastery-accumulator'
import { effectValue } from './skill'
import { tagTiming } from './tag-timing'

/** Where an effect enters the payout of a kill, by skills.json `applies`. */
const APPLIES_SLOT: Readonly<Record<string, keyof TagValues>> = {
  killExp: 'killMul',
  killGold: 'killMul',
  superExpChance: 'superChanceAdd',
  superGoldChance: 'superChanceAdd',
  superGoldAmount: 'superAmountMul',
  killEnergy: 'energyAdd',
  expShareChance: 'shareChance',
}

/** How copies of an aura or mark hero combine (skills.json duplicateRules), as this module models them. */
const COPY_RULE: Readonly<Record<'aura' | 'mark', string>> = { aura: 'max', mark: 'each' }

/** The tag values one enemy carries at its death. */
export interface TagValues {
  killMul: number
  superChanceAdd: number
  superAmountMul: number
  energyAdd: number
  shareChance: number
  /** Team index of the aura hero the share chance comes from; -1 without one. */
  shareFrom: number
  /** The ballista accumulator the enemy carries (kill exp × (1 + m)); 0 without one. */
  killExpMastery: number
  /** The veteran accumulator the enemy carries (super exp amount × (1 + m)); 0 without one. */
  superExpMastery: number
}

export interface TagState extends TagValues {
  /** Identifies the values (for memoizing payouts). */
  key: string
  probability: number
}

export const NO_TAGS: TagValues = Object.freeze({ killMul: 1, superChanceAdd: 0, superAmountMul: 1, energyAdd: 0, shareChance: 0, shareFrom: -1, killExpMastery: 0, superExpMastery: 0 })

export interface TagEffect {
  applies: string
  value: number
}

/** One aura or mark hero of the team for the goal. */
export interface TagSource {
  index: number
  heroId: string
  kind: 'aura' | 'mark'
  effects: TagEffect[]
  /** The value copies are compared by (the main effect). */
  rank: number
  /** Share of time the skill is active (aura) or casts per second (mark). */
  uptime: number
  range: number
  position: GroundPosition
  /** Enemies marked per cast. */
  marksPerCast: number
  /** First arc length of each lane inside the hero's range; Infinity when it does not reach the lane. */
  entry: number[]
  /** Where its mastery accumulator enters a payout; null for a hero without one or at mastery level 0. */
  masterySlot: AccumulatorSlot | null
  /** Its mean accumulator over the kills its window covers (skill-mastery.json accumulator.timeAverage). */
  masteryMean: number
  /** Its step and the law of the steps those kills read (P(X ≥ j)), for the largest read of several copies. */
  masteryStep: number
  masteryTails: number[]
}

/** The copies of one mark hero type, each with the share of the enemies it reaches that it marks. */
export interface MarkGroup {
  sources: TagSource[]
  /** By source: its marks of a wave over the enemies of a wave it reaches alive, at most 1; 0 when it reaches none. */
  rates: number[]
}

/** The tag sources of a goal, by hero type. */
export interface TagModel {
  auras: TagSource[][]
  marks: MarkGroup[]
}

/** The energy a kill energy effect needs: a new wave's energy (ci::bfw) and cf.avgEnergySuperUltraBonus. */
export interface EnergyBase {
  bfb: number
  esub: number
}

interface SkillsView { applies: Record<string, { goal: string; readAt?: string }> }

type EffectEntry = SkillEffect & { pct?: { value: number }; also?: EffectEntry[] }

/**
 * skills.json formula `energy`: roundEven(max(max(a + b·sp, bfb × (a + b·sp) × pct) × esub, 1)) in
 * double, the core a + b·sp in float32 and pct the float literal widened to double (cq::bnw, cq::bnx:
 * 0.01f is 0.009999999776482582).
 */
export function energyFormula(effect: EffectEntry, skillPower: number, base: EnergyBase): number {
  const core = add32(f32(effect.a), mul32(f32(effect.b), skillPower))
  const pct = effect.pct?.value
  if (pct === undefined) throw new Error('skills: an energy effect has no pct')
  return roundHalfEven(Math.max(Math.max(core, base.bfb * (core * f32(pct))) * base.esub, 1))
}

function effectsFor(goal: Goal, effect: EffectEntry, applies: SkillsView['applies']): EffectEntry[] {
  return [effect, ...(effect.also ?? [])].filter((entry) => applies[entry.applies]?.goal === goal && applies[entry.applies]?.readAt === 'death')
}

function sourceOf(kills: TeamKills, index: number, goal: Goal, energy: EnergyBase | undefined): TagSource | null {
  const inst = kills.instances[index]
  const hero = kills.heroes[index]
  const env = kills.envs[index]
  const spec = env.tables.skills.get(inst.heroId)
  if (!spec || (spec.effect.kind !== 'aura' && spec.effect.kind !== 'mark')) return null
  const expected = COPY_RULE[spec.effect.kind]
  if (spec.effect.duplicates !== expected) {
    throw new Error(`skills: the ${spec.effect.kind} of ${inst.heroId} combines its copies by ${spec.effect.duplicates}, the ${spec.effect.kind} model by ${expected}`)
  }
  const effects = effectsFor(goal, spec.effect as EffectEntry, (env.ctx.models.skills as unknown as SkillsView).applies)
  if (effects.length === 0) return null
  const mastery = masteryOf(env, hero)
  const valueOf = (entry: EffectEntry): number => {
    if (entry.formula === 'energy' && !energy) throw new Error(`the ${goal} tags need the energy of a new wave for ${inst.heroId}`)
    const value = entry.formula === 'energy' && energy
      ? energyFormula(entry, hero.skillPower, energy)
      : effectValue(entry, hero.skillPower, inst.heroId, env)
    return entry.applies === spec.effect.applies && spec.effect.kind === 'mark' ? value * mastery.markFactor : value
  }
  const values = effects.map((entry) => ({ applies: entry.applies, value: valueOf(entry) }))
  const timing = tagTiming(kills, index)
  return {
    index,
    heroId: inst.heroId,
    kind: spec.effect.kind,
    effects: values,
    rank: valueOf(spec.effect as EffectEntry),
    uptime: timing.uptime,
    range: hero.rangeWorld,
    position: kills.positions[index],
    marksPerCast: 1 + timing.extraMarks,
    entry: kills.lanes.map((lane) => coverIntervals(lane, kills.positions[index], hero.rangeWorld)[0]?.[0] ?? Infinity),
    masterySlot: null,
    masteryMean: 0,
    masteryStep: 0,
    masteryTails: [],
  }
}

// The copies of an accumulator hero type with their mean accumulator (mastery-accumulator.ts); the copies of
// any other type, or at mastery level 0, as they are.
function withAccumulator(kills: TeamKills, group: TagSource[], seconds: number): TagSource[] {
  const first = group[0]
  const table = accumulatorTable(kills.envs[first.index].ctx.models, first.heroId)
  if (!table) return group
  const level = kills.instances[first.index].state.masteryLevel
  const spec = accumulatorSpec(table.perLevel, kills.heroes[first.index].skill.masteryPower, level, table.capSteps)
  if (!(spec.steps > 0)) return group
  const deaths = kills.enemies.flatMap(({ enemy, kills: outcomes }) =>
    outcomes.flatMap((kill) => (kill.point ? [{ point: kill.point, perWave: enemy.perWave * kill.weight }] : [])))
  const copies = group.map((source) => ({
    uptime: source.uptime,
    activeTime: kills.heroes[source.index].skill.activeTime,
    covers: (point: GroundPosition) => inReach(source.position, point, source.range),
  }))
  const reads = accumulatorReads(spec, copies, deaths, seconds)
  return group.map((source, at) => ({ ...source, masterySlot: table.slot, masteryMean: reads[at].mean, masteryStep: spec.step, masteryTails: reads[at].tails }))
}

function groupByHero(sources: TagSource[]): TagSource[][] {
  const groups = new Map<string, TagSource[]>()
  for (const source of sources) groups.set(source.heroId, [...(groups.get(source.heroId) ?? []), source])
  return [...groups.values()]
}

/** True when the enemy walks into the source's range alive: before or where it dies (or leaks) on its lane. */
const reaches = (source: TagSource, kill: LaneKill): boolean => source.entry[kill.lane] <= kill.arc

/** Mean game seconds a wave lasts: the spawns, then the mean time an enemy walks until it ends. */
export function waveSeconds(kills: TeamKills): number {
  let count = 0
  let walk = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    count += enemy.perWave
    for (const kill of outcomes) walk += enemy.perWave * kill.weight * kill.seconds
  }
  const { firstDelay, spacing } = kills.wave
  return count > 0 ? firstDelay + spacing * (count - 1) + walk / count : 0
}

// The marks of a copy fall only on the enemies it reaches alive: a hero attacks, and so casts, only while
// it has a target in its range (cl::Update cl.cs:3153-3160, cl::bmo cl.cs:1388). Its rate is its marks of
// a wave (casts per second × the wave's length × marks per cast) over the enemies of a wave it reaches.
function markRate(source: TagSource, kills: TeamKills, seconds: number): number {
  let reached = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) if (reaches(source, kill)) reached += enemy.perWave * kill.weight
  }
  return reached > 0 ? Math.min(1, (source.uptime * seconds * source.marksPerCast) / reached) : 0
}

/** The tag sources of the team for a goal; `without` drops the sources of these hero ids. */
export function tagModel(kills: TeamKills, goal: Goal, energy?: EnergyBase, without: ReadonlyArray<string> = []): TagModel {
  const sources = kills.instances
    .map((_, index) => sourceOf(kills, index, goal, energy))
    .filter((source): source is TagSource => source !== null && !without.includes(source.heroId))
  const seconds = waveSeconds(kills)
  return {
    auras: groupByHero(sources.filter((source) => source.kind === 'aura')).map((group) => withAccumulator(kills, group, seconds)),
    marks: groupByHero(sources.filter((source) => source.kind === 'mark')).map((group) => ({ sources: group, rates: group.map((source) => markRate(source, kills, seconds)) })),
  }
}

interface Option {
  probability: number
  key: string
  source: TagSource | null
  /** The accumulator the enemy reads from the active copies (an accumulator type only). */
  mastery?: number
}

// skills.json duplicateRules max: the largest value among the active covering copies (team order on a tie).
const byValue = (a: TagSource, b: TagSource): number => b.rank - a.rank || a.index - b.index

// An accumulator type (skill-mastery.json accumulator): every set of active copies covering the point, the
// tag of the best copy among them (duplicateRules max) and the mean of the largest of their accumulators
// (by::bag), the copies' reads taken as independent.
function accumulatorOptions(covering: TagSource[]): Option[] {
  const options: Option[] = []
  for (let mask = 0; mask < 1 << covering.length; mask += 1) {
    let probability = 1
    const active: TagSource[] = []
    covering.forEach((source, at) => {
      const uptime = Math.min(1, Math.max(0, source.uptime))
      const on = (mask >> at) & 1
      probability *= on ? uptime : 1 - uptime
      if (on) active.push(source)
    })
    if (!(probability > 0)) continue
    if (active.length === 0) {
      options.push({ probability, key: '-', source: null })
      continue
    }
    const [best] = [...active].sort(byValue)
    const mastery = active.length === 1 ? active[0].masteryMean : active[0].masteryStep * largestRead(active.map((source) => source.masteryTails))
    options.push({ probability, key: `${best.index}+${active.map((source) => source.index).join('.')}`, source: best, mastery })
  }
  return options
}

function auraOptions(group: TagSource[], point: GroundPosition): Option[] {
  const covering = group.filter((source) => inReach(source.position, point, source.range))
  if (covering.some((source) => source.masterySlot !== null && source.masteryMean > 0)) return accumulatorOptions(covering)
  const ordered = [...covering].sort(byValue)
  const options: Option[] = []
  let none = 1
  for (const source of ordered) {
    const p = none * Math.min(1, Math.max(0, source.uptime))
    if (p > 0) options.push({ probability: p, key: `${source.index}`, source })
    none *= 1 - Math.min(1, Math.max(0, source.uptime))
  }
  if (none > 0) options.push({ probability: none, key: '-', source: null })
  return options
}

// skills.json duplicateRules each: a copy skips an enemy its type has marked, so the rates of the copies
// that reach the enemy add up, to at most 1; the mark is a copy's in proportion to its rate.
function markOptions(group: MarkGroup, kill: LaneKill): Option[] {
  let total = 0
  group.sources.forEach((source, at) => {
    if (reaches(source, kill)) total += group.rates[at]
  })
  if (!(total > 0)) return [{ probability: 1, key: '-', source: null }]
  const marked = Math.min(1, total)
  const options = group.sources.flatMap((source, at) => (reaches(source, kill) && group.rates[at] > 0
    ? [{ probability: (marked * group.rates[at]) / total, key: `${source.index}`, source }]
    : []))
  return marked < 1 ? [...options, { probability: 1 - marked, key: '-', source: null }] : options
}

function applyOption(values: TagValues, source: TagSource | null, mastery = 0): TagValues {
  if (!source) return values
  const next = { ...values }
  if (source.masterySlot !== null && mastery > 0) next[source.masterySlot] = mastery
  for (const effect of source.effects) {
    const slot = APPLIES_SLOT[effect.applies]
    if (slot === undefined) throw new Error(`skills: no payout slot for ${effect.applies}`)
    if (slot === 'killMul' || slot === 'superAmountMul') next[slot] *= effect.value
    else if (slot === 'shareChance') {
      next.shareChance = effect.value
      next.shareFrom = source.index
    } else next[slot] += effect.value
  }
  return next
}

/**
 * The one tag state of a played enemy (kill.realized): per aura hero type the copy it carried with the
 * largest value (skills.json duplicateRules max, team order on a tie), per mark hero type the copy whose
 * mark it carried. The key has the form of tagStates.
 */
function realizedState(model: TagModel, realized: RealizedTags): TagState {
  let values: TagValues = NO_TAGS
  let key = ''
  const take = (source: TagSource | undefined, at: number, mastery = 0): void => {
    values = applyOption(values, source ?? null, mastery)
    key += `${at}:${source ? source.index : '-'}${mastery > 0 ? `@${mastery}` : ''};`
  }
  // The accumulator the enemy carried at its death (the simulation's), else the copy's mean.
  const carried = (source: TagSource | undefined): number =>
    (source && source.masterySlot !== null ? realized.mastery?.[source.heroId] ?? source.masteryMean : 0)
  model.auras.forEach((group, at) => {
    const source = group.filter((entry) => realized.auras.includes(entry.index)).sort(byValue)[0]
    take(source, at, carried(source))
  })
  model.marks.forEach((group, at) => take(group.sources.find((source) => realized.marks.includes(source.index)), model.auras.length + at))
  return { ...values, key, probability: 1 }
}

// The mark an outcome of the one-shot race carried (LaneKill.marks): the copy of this hero type among them.
function playedMark(group: MarkGroup, marks: ReadonlyArray<number>): Option[] {
  const source = group.sources.find((entry) => marks.includes(entry.index)) ?? null
  return [{ probability: 1, key: source ? `${source.index}` : '-', source }]
}

/** The tag states of an enemy dying at a lane outcome, with their probabilities. */
export function tagStates(model: TagModel, kill: LaneKill): TagState[] {
  if (!kill.point) return []
  if (kill.realized) return [realizedState(model, kill.realized)]
  const point = kill.point
  let states: TagState[] = [{ ...NO_TAGS, key: '', probability: 1 }]
  const { marks } = kill
  const groups: Option[][] = [
    ...model.auras.map((group) => auraOptions(group, point)),
    ...model.marks.map((group) => (marks ? playedMark(group, marks) : markOptions(group, kill))),
  ]
  groups.forEach((options, at) => {
    states = states.flatMap((state) => options.map((option) => ({
      ...applyOption(state, option.source, option.mastery),
      key: `${state.key}${at}:${option.key};`,
      probability: state.probability * option.probability,
    })))
  })
  return states
}

