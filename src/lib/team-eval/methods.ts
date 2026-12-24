// A stat method of the game, evaluated from every table term read in it: team and instance aggregate
// fields (aggregation.json, styles.json aggregateFields, hero-attributes.json readBy), the hero
// attributes read in it, the style constants (styles.json personal entries), the account entries
// (goals-account-*.json), map perks and placement bonuses (goals-maps.json readers) and the fixed map
// terms. The terms are applied in IL order, in the precision the method computes in.
import { accountEntryFactors, perkValue, placementValue, shapeFactor } from './account'
import { accApply, accApplyAll, accStart, literal } from './accumulate'
import type { Acc, Factor, Precision } from './accumulate'
import { onePlus32, oneMinus32 } from './f32'
import { gatedAttribute } from './reads'
import type { ReadEnv } from './reads'
import { fieldName, ilMethod, ilOffset } from './tables'
import type { AttrSpec, EffectSpec, PerkSpec, PlacementBonusSpec, StylePersonalTerm, TableIndex } from './tables'

type Combine = 'mul' | 'add'

type Contribution =
  | { kind: 'team' | 'personal'; at: number; field: string; combine: Combine }
  | { kind: 'attribute'; at: number; name: string; spec: AttrSpec }
  | { kind: 'style'; at: number; style: string; entry: StylePersonalTerm }
  | { kind: 'account'; at: number; entry: number }
  | { kind: 'perk'; at: number; perk: PerkSpec; shape: string }
  | { kind: 'placement'; at: number; bonus: PlacementBonusSpec }
  | { kind: 'mapFixed'; at: number; mapIndex: number; value: number }

/** Hero attribute ops a stat method applies as a factor; cap, floor and flag are read by their own rules. */
const ATTRIBUTE_FACTOR_OPS = new Set(['mul', 'add', 'mulReduce', 'pow'])
const MUL_OPS = new Set(['mulPct', 'cooldownSpecial', 'product', 'mul', 'mulTriangular'])

const combineOf = (op: string): Combine => (MUL_OPS.has(op) ? 'mul' : 'add')

// The readBy references of an effect follow aggregation.json readByOrder (milestone, then synergy,
// repeated when a reader reads each field twice); each field is taken at its first reference.
function effectReads(effect: EffectSpec, order: ReadonlyArray<'milestone' | 'synergy'>): Array<{ field: string; ref: string }> {
  const fields = order.map((key) => effect.aggregateField[key]).filter((field): field is string => field !== null)
  if (fields.length === 1) return [{ field: fields[0], ref: effect.readBy[0] }]
  if (fields.length === 0 || effect.readBy.length % fields.length !== 0) throw new Error(`aggregation.json: the readBy of ${fields.join(', ')} do not follow readByOrder`)
  return fields.map((field, at) => ({ field, ref: effect.readBy[at] }))
}

function aggregationReads(tables: TableIndex, push: (ref: string, item: Contribution) => void): void {
  for (const effect of Object.values(tables.aggregation.effects)) {
    const kind = effect.scope === 'global' ? 'team' : 'personal'
    for (const { field, ref } of effectReads(effect, tables.aggregation.readByOrder.fields)) {
      push(ref, { kind, at: ilOffset(ref), field: fieldName(field), combine: combineOf(effect.op) })
    }
  }
  for (const [field, spec] of Object.entries(tables.styles.aggregateFields)) {
    for (const ref of spec.readBy) push(ref, { kind: 'team', at: ilOffset(ref), field, combine: combineOf(spec.combine) })
  }
}

function attributeReads(tables: TableIndex, push: (ref: string, item: Contribution) => void): void {
  const specs = [...Object.entries(tables.heroAttributes.rankAttributes), ...Object.entries(tables.heroAttributes.ascension)]
  for (const [name, spec] of specs) {
    if (spec.scope === 'global' && spec.aggregateField) {
      const field = fieldName(spec.aggregateField)
      for (const ref of spec.readBy ?? []) push(ref, { kind: 'team', at: ilOffset(ref), field, combine: combineOf(spec.op) })
    } else if (spec.scope === 'personal' && ATTRIBUTE_FACTOR_OPS.has(spec.op)) {
      push(spec.il.read, { kind: 'attribute', at: ilOffset(spec.il.read), name, spec })
    }
  }
}

function otherReads(tables: TableIndex, push: (ref: string, item: Contribution) => void): void {
  for (const [style, spec] of Object.entries(tables.styles.styles)) {
    for (const entry of spec.personal) push(entry.il, { kind: 'style', at: ilOffset(entry.il), style, entry })
  }
  for (const entries of tables.accountByMethod.values()) {
    entries.forEach((entry, at) => push(entry.il.read, { kind: 'account', at: ilOffset(entry.il.read), entry: at }))
  }
  for (const perk of tables.goalsMaps.mapPerks.perks) {
    perk.readers.forEach((ref, at) => push(ref, { kind: 'perk', at: ilOffset(ref), perk, shape: perk.shapes[at] }))
  }
  for (const bonus of tables.goalsMaps.placementBonuses.bonuses) push(bonus.reader, { kind: 'placement', at: ilOffset(bonus.reader), bonus })
  for (const map of tables.goalsMaps.mapPerks.maps) {
    for (const term of map.fixed) push(term.il.op, { kind: 'mapFixed', at: ilOffset(term.il.op), mapIndex: map.onMapNum, value: term.value })
  }
}

function buildMethodTerms(tables: TableIndex): Map<string, Contribution[]> {
  const byMethod = new Map<string, Contribution[]>()
  const push = (ref: string, item: Contribution): void => {
    const method = ilMethod(ref)
    const list = byMethod.get(method) ?? []
    list.push(item)
    byMethod.set(method, list)
  }
  aggregationReads(tables, push)
  attributeReads(tables, push)
  otherReads(tables, push)
  for (const list of byMethod.values()) list.sort((a, b) => a.at - b.at)
  return byMethod
}

const termCache = new WeakMap<TableIndex, Map<string, Contribution[]>>()

function contributionsOf(tables: TableIndex, method: string): Contribution[] {
  let byMethod = termCache.get(tables)
  if (!byMethod) {
    byMethod = buildMethodTerms(tables)
    termCache.set(tables, byMethod)
  }
  return byMethod.get(method) ?? []
}

/** The terms a method reads, in IL order, as `kind:name` (for checks against the decompiled method). */
export function methodTerms(tables: TableIndex, method: string): string[] {
  return contributionsOf(tables, method).map((item) => {
    switch (item.kind) {
      case 'team':
      case 'personal': return `${item.kind}:${item.field}`
      case 'attribute': return `attribute:${item.name}`
      case 'style': return `style:${item.style}.${item.entry.effect}`
      case 'account': return `account:${(tables.accountByMethod.get(method) ?? [])[item.entry].field}`
      case 'perk': return `perk:${item.perk.perk}`
      case 'placement': return `placement:${item.bonus.bonus}`
      case 'mapFixed': return `mapFixed:${item.mapIndex}`
    }
  })
}

function attributeFactor(name: string, spec: AttrSpec, env: ReadEnv): Factor | null {
  const level = gatedAttribute(env.inst, name, env.tables)
  if (level === 0) return null
  if (spec.op === 'mul') return { op: 'mul', value: onePlus32(spec.perLevel, level) }
  if (spec.op === 'mulReduce') return { op: 'mul', value: oneMinus32(spec.perLevel, level) }
  if (spec.op === 'pow') return { op: 'mul', value: spec.perLevel ** level }
  return { op: 'add', value: spec.perLevel * level }
}

function styleFactor(entry: StylePersonalTerm, precision: Precision): Factor {
  if (entry.op === 'mul') return { op: 'mul', value: literal(precision, entry.value) }
  if (entry.op === 'add') return { op: 'add', value: entry.value }
  throw new Error(`styles.json: a stat method takes no ${entry.op} style term (${entry.il})`)
}

// The factor of one contribution, or null when it gives none; `account` is the method's account entry factors.
function factorOf(item: Contribution, account: ReadonlyArray<Factor | null>, env: ReadEnv, precision: Precision): Factor | null {
  const { inst, aggregates, ctx, tables } = env
  switch (item.kind) {
    case 'team': return { op: item.combine, value: aggregates.global[item.field] ?? 0 }
    case 'personal': return { op: item.combine, value: aggregates.personal[inst.slot]?.[item.field] ?? 0 }
    case 'attribute': return attributeFactor(item.name, item.spec, env)
    case 'style': return inst.style === item.style ? styleFactor(item.entry, precision) : null
    case 'account': return account[item.entry]
    case 'perk': return shapeFactor(item.shape, perkValue(item.perk, ctx, tables), tables)
    case 'placement': return shapeFactor(item.bonus.shape, placementValue(item.bonus, inst, ctx, tables), tables)
    case 'mapFixed': return ctx.mapIndex === item.mapIndex ? { op: 'mul', value: literal(precision, item.value) } : null
  }
}

export interface MethodOptions {
  precision: Precision
  /** The starting value; the method's IL_0000 constant (goals.json) when absent, else 1 for a product and 0 for a sum. */
  start?: number
  /** The starting value as log10, for a BigDouble method whose start passes the double range. */
  startLog10?: number
  /** 'product' or 'sum': the default start when the table names none. */
  mode: 'product' | 'sum'
  /** Factors applied right after the start: the global part the method calls first. */
  inner?: Factor[]
}

function startOf(method: string, env: ReadEnv, options: MethodOptions): Acc {
  if (options.startLog10 !== undefined) {
    if (options.precision !== 'log') throw new Error('a log10 start needs a BigDouble method')
    return { precision: 'log', value: options.startLog10, zero: false }
  }
  const start = options.start ?? env.tables.startByMethod.get(method) ?? (options.mode === 'product' ? 1 : 0)
  return accStart(options.precision, start)
}

/** The running value of a stat method after all its terms. */
export function evalMethod(method: string, env: ReadEnv, options: MethodOptions): Acc {
  let acc = accApplyAll(startOf(method, env, options), options.inner ?? [])
  const account = accountEntryFactors(method, env.ctx.account, options.precision, env.tables)
  for (const item of contributionsOf(env.tables, method)) {
    const factor = factorOf(item, account, env, options.precision)
    if (factor) acc = accApply(acc, factor)
  }
  return acc
}
