// The aggregates of a team, built in the order of cq::bnn (aggregation.json activation.timing): the
// team style terms (styles.json), the reached milestones (aggregation.json milestoneGate and amount),
// the rank and ascension terms of every instance (hero-attributes.json scope global), then the active
// synergies. Each one is applied with the op of its effect (aggregation.json ops) in float32.
import { milestoneAmount } from './amounts'
import { f32, mul32, onePlus32 } from './f32'
import { heroRange } from './geometry'
import { gatedAttribute } from './reads'
import { fieldName, percent, styleSpec, tablesOf } from './tables'
import type { AttrSpec, EffectSpec, TableIndex } from './tables'
import { resolveTeam } from './team'
import type { ActiveSynergy, Aggregates, EvalContext, EvalTeam, Instance } from './types'

/** The team before its synergies: instances, aggregates of styles, milestones and attributes, ranges by slot. */
export interface TeamBase {
  instances: Instance[]
  aggregates: Aggregates
  /** Full range of each instance by placement slot. */
  ranges: Map<number, number>
}

const MUL_EFFECT_OPS = new Set(['mulPct', 'cooldownSpecial'])
const MUL_ATTRIBUTE_OPS = new Set(['mul', 'mulTriangular'])

const triangle = (level: number): number => (level * (level + 1)) / 2

/** The starting value of an effect's aggregate: 1 for the products, 0 for the sums. */
const effectInitial = (effect: EffectSpec): number => (MUL_EFFECT_OPS.has(effect.op) ? 1 : 0)

/** The aggregate after one amount of an effect (aggregation.json ops). */
export function applyEffect(op: string, current: number, amount: number, tables: TableIndex): number {
  if (MUL_EFFECT_OPS.has(op)) return mul32(current, f32(1 + percent(tables, amount)))
  if (op === 'addPoints') return f32(current + amount)
  if (op === 'addPct') return f32(current + percent(tables, amount))
  throw new Error(`aggregation.json: unknown op ${op}`)
}

function globalFields(tables: TableIndex): Record<string, number> {
  const fields: Record<string, number> = {}
  for (const effect of Object.values(tables.aggregation.effects)) {
    if (effect.scope !== 'global') continue
    for (const field of [effect.aggregateField.synergy, effect.aggregateField.milestone]) {
      if (field !== null) fields[fieldName(field)] = effectInitial(effect)
    }
  }
  for (const [field, spec] of Object.entries(tables.styles.aggregateFields)) fields[field] = spec.initial
  for (const spec of attributeSpecs(tables)) {
    if (spec.scope === 'global' && spec.aggregateField) fields[fieldName(spec.aggregateField)] = MUL_ATTRIBUTE_OPS.has(spec.op) ? 1 : 0
  }
  return fields
}

function personalFields(tables: TableIndex): Record<string, number> {
  const fields: Record<string, number> = {}
  for (const effect of Object.values(tables.aggregation.effects)) {
    if (effect.scope !== 'personal') continue
    for (const field of [effect.aggregateField.synergy, effect.aggregateField.milestone]) {
      if (field !== null) fields[fieldName(field)] = effectInitial(effect)
    }
  }
  return fields
}

const attributeSpecs = (tables: TableIndex): AttrSpec[] => [
  ...Object.values(tables.heroAttributes.rankAttributes),
  ...Object.values(tables.heroAttributes.ascension),
]

/** Aggregates at their starting values: every team field, and the personal fields of each slot. */
export function emptyAggregates(instances: Instance[], tables: TableIndex): Aggregates {
  const personal: Record<number, Record<string, number>> = {}
  const template = personalFields(tables)
  for (const inst of instances) personal[inst.slot] = { ...template }
  return { global: globalFields(tables), personal }
}

function applyStyles(instances: Instance[], global: Record<string, number>, tables: TableIndex): void {
  for (const inst of instances) {
    for (const term of styleSpec(tables, inst.style).team) {
      const current = global[term.field]
      if (current === undefined) throw new Error(`styles.json: ${term.field} is not an aggregate field`)
      global[term.field] = term.op === 'mul' ? mul32(current, f32(term.value)) : f32(current + f32(term.value))
    }
  }
}

function effectOf(tables: TableIndex, name: string): EffectSpec {
  const effect = tables.aggregation.effects[name]
  if (!effect) throw new Error(`aggregation.json has no effect ${name}`)
  return effect
}

function store(aggregates: Aggregates, effect: EffectSpec, field: string | null, slot: number, amount: number, path: string, tables: TableIndex): void {
  if (field === null) throw new Error(`aggregation.json: the effect has no ${path} path`)
  const name = fieldName(field)
  const target = effect.scope === 'global' ? aggregates.global : aggregates.personal[slot]
  target[name] = applyEffect(effect.op, target[name], amount, tables)
}

// Milestone i counts while the instance level is at least its level; the loop stops at the first one not reached.
function applyMilestones(instances: Instance[], aggregates: Aggregates, ctx: EvalContext, tables: TableIndex): void {
  for (const inst of instances) {
    for (const milestone of inst.hero.milestones) {
      if (milestone.level === null || milestone.baseAmount === null) throw new Error(`game-data: a milestone of ${inst.heroId} has no level or amount`)
      if (inst.level < milestone.level) break
      const effect = effectOf(tables, milestone.effectName)
      const amount = milestoneAmount(milestone.baseAmount, inst, aggregates, ctx)
      store(aggregates, effect, effect.aggregateField.milestone, inst.slot, amount, 'milestone', tables)
    }
  }
}

function applyAttribute(spec: AttrSpec, current: number, level: number): number {
  if (spec.op === 'mul') return mul32(current, onePlus32(spec.perLevel, level))
  if (spec.op === 'mulTriangular') return mul32(current, f32(1 + triangle(level)))
  if (spec.op === 'add') return current + spec.perLevel * level
  if (spec.op === 'addTriangular') return current + triangle(level)
  throw new Error(`hero-attributes.json: no team op ${spec.op}`)
}

function applyAttributes(instances: Instance[], global: Record<string, number>, tables: TableIndex): void {
  const specs = [...Object.entries(tables.heroAttributes.rankAttributes), ...Object.entries(tables.heroAttributes.ascension)]
  for (const inst of instances) {
    for (const [name, spec] of specs) {
      if (spec.scope !== 'global' || !spec.aggregateField) continue
      const field = fieldName(spec.aggregateField)
      global[field] = applyAttribute(spec, global[field], gatedAttribute(inst, name, tables))
    }
  }
}

/** Instances, the aggregates every synergy and range depends on, and each instance's range. */
export function teamBase(team: EvalTeam, ctx: EvalContext): TeamBase {
  const tables = tablesOf(ctx.models)
  const instances = resolveTeam(team, ctx)
  const aggregates = emptyAggregates(instances, tables)
  applyStyles(instances, aggregates.global, tables)
  applyMilestones(instances, aggregates, ctx, tables)
  applyAttributes(instances, aggregates.global, tables)
  const ranges = new Map(instances.map((inst) => [inst.slot, heroRange(inst, aggregates, ctx)]))
  return { instances, aggregates, ranges }
}

const copyAggregates = (aggregates: Aggregates): Aggregates => ({
  global: { ...aggregates.global },
  personal: Object.fromEntries(Object.entries(aggregates.personal).map(([slot, fields]) => [slot, { ...fields }])),
})

/** The base aggregates with the active synergies applied: global ones to the team, personal ones to the owner. */
export function withSynergies(base: Aggregates, active: ReadonlyArray<ActiveSynergy>, ctx: EvalContext): Aggregates {
  const tables = tablesOf(ctx.models)
  const result = copyAggregates(base)
  for (const synergy of active) {
    const effect = effectOf(tables, synergy.effectName)
    store(result, effect, effect.aggregateField.synergy, synergy.ownerSlot, synergy.amount, 'synergy', tables)
  }
  return result
}

/** The aggregates of a team with the given active synergies (see activeSynergies). */
export function aggregate(team: EvalTeam, active: ReadonlyArray<ActiveSynergy>, ctx: EvalContext): Aggregates {
  return withSynergies(teamBase(team, ctx).aggregates, active, ctx)
}
