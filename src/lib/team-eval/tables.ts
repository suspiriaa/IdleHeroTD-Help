// The lookups over the model tables, built once per models object (the table shapes are in
// table-types.ts). An IL reference ("cl::bky IL_0017") names a method of the game and an offset in it:
// the evaluator groups terms by the method they are read in and orders them by offset, so it never
// names a method itself.
import type { TeamModels } from '../team-account/types'
import { percentOf, roundHalfUp32 } from './f32'
import type {
  AccountEntry, AggregationView, AutomationTable, GoalsMapsView, GoalsTerm, PurchaseScale, SkillSpec, SkillTerm, StyleSpec, StylesView,
  TableIndex, TableNumbers, UpgradeSpec, Vocabulary,
} from './table-types'

export type * from './table-types'

const IL_SEPARATOR = ' IL_'
const HEX = 16

// The parsed forms of the reference strings, kept: the evaluator reads the same few hundred many times.
const methodMemo = new Map<string, string>()
const offsetMemo = new Map<string, number>()
const nameMemo = new Map<string, string>()

function splitRef(ref: string): number {
  const at = ref.indexOf(IL_SEPARATOR)
  if (at < 0) throw new Error(`not an IL reference: ${ref}`)
  return at
}

/** The method of an IL reference: `cl::bky` of "cl::bky IL_0017". */
export function ilMethod(ref: string): string {
  let method = methodMemo.get(ref)
  if (method === undefined) {
    method = ref.slice(0, splitRef(ref))
    methodMemo.set(ref, method)
  }
  return method
}

/** The offset of an IL reference: 0x17 of "cl::bky IL_0017". */
export function ilOffset(ref: string): number {
  let offset = offsetMemo.get(ref)
  if (offset === undefined) {
    offset = Number.parseInt(ref.slice(splitRef(ref) + IL_SEPARATOR.length), HEX)
    offsetMemo.set(ref, offset)
  }
  return offset
}

/** The IL references of a string that may list several ("cl::bkx IL_0096, cl::bkx IL_00CC"). */
export const ilRefs = (text: string): string[] => text.split(',').map((part) => part.trim()).filter(Boolean)

/** The class-free name of a field: `synergyDamageAll` of "cq.synergyDamageAll" or "cq::synergyDamageAll". */
export function fieldName(qualified: string): string {
  let name = nameMemo.get(qualified)
  if (name === undefined) {
    name = qualified.replace(/^[A-Za-z]+(?:\.|::)/, '')
    nameMemo.set(qualified, name)
  }
  return name
}

function collectGoalsTerms(node: unknown, into: GoalsTerm[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectGoalsTerms(item, into)
    return
  }
  if (node === null || typeof node !== 'object') return
  const record = node as Record<string, unknown>
  if (typeof record.term === 'string' && typeof record.op === 'string') into.push(record as unknown as GoalsTerm)
  for (const value of Object.values(record)) collectGoalsTerms(value, into)
}

function startValues(terms: GoalsTerm[]): Map<string, number> {
  const starts = new Map<string, number>()
  for (const term of terms) {
    const k = term.il?.k
    if (typeof k !== 'string' || typeof term.value !== 'number' || ilOffset(k) !== 0) continue
    const method = ilMethod(k)
    const known = starts.get(method)
    if (known !== undefined && known !== term.value) throw new Error(`goals.json: two start values for ${method}`)
    starts.set(method, term.value)
  }
  return starts
}

function byTerm(terms: GoalsTerm[]): Map<string, GoalsTerm> {
  const map = new Map<string, GoalsTerm>()
  for (const term of terms) if (!map.has(term.term)) map.set(term.term, term)
  return map
}

function skillsByHero(models: TeamModels): Map<string, SkillSpec> {
  const result = new Map<string, SkillSpec>()
  for (const family of [models.skillsDamage, models.skillsEconomy, models.skillsSupport]) {
    const skills = (family as unknown as { skills: Record<string, SkillSpec> }).skills
    for (const [hero, spec] of Object.entries(skills)) result.set(hero, spec)
  }
  return result
}

function masteryHeroes(models: TeamModels): Map<string, string> {
  const mastery = (models.skillMastery as unknown as { mastery: Record<string, { il: string; also?: Array<{ il: string }> }> }).mastery
  const result = new Map<string, string>()
  for (const [hero, entry] of Object.entries(mastery)) {
    for (const il of [entry.il, ...(entry.also ?? []).map((also) => also.il)]) result.set(il, hero)
  }
  return result
}

function accountEntries(models: TeamModels): Map<string, AccountEntry[]> {
  const result = new Map<string, AccountEntry[]>()
  for (const table of Object.values(models.goalsAccount)) {
    for (const entry of (table as unknown as { entries: AccountEntry[] }).entries) {
      const list = result.get(entry.method) ?? []
      list.push(entry)
      result.set(entry.method, list)
    }
  }
  for (const list of result.values()) list.sort((a, b) => ilOffset(a.il.read) - ilOffset(b.il.read))
  return result
}

/** The purchaseScale of the goals-account tables; exactly one table holds it. */
function purchaseScaleOf(models: TeamModels): PurchaseScale {
  const found = Object.values(models.goalsAccount)
    .map((table) => (table as unknown as { purchaseScale?: PurchaseScale }).purchaseScale)
    .filter((scale): scale is PurchaseScale => scale !== undefined)
  if (found.length !== 1) throw new Error(`the goals-account tables hold ${found.length} purchaseScale entries`)
  return found[0]
}

/** The automation block of the goals-account tables; exactly one table holds it. */
function automationOf(models: TeamModels): AutomationTable {
  const found = Object.values(models.goalsAccount)
    .map((table) => (table as unknown as { automation?: AutomationTable }).automation)
    .filter((block): block is AutomationTable => block !== undefined)
  if (found.length !== 1) throw new Error(`the goals-account tables hold ${found.length} automation blocks`)
  return found[0]
}

function returnTypes(models: TeamModels): Map<string, string> {
  const methods = (models.goalsInputs as unknown as { methods: Record<string, { returns: string }> }).methods
  return new Map(Object.entries(methods).map(([method, spec]) => [method, spec.returns]))
}

/** The one value a list holds; throws when it holds none or several (the vocabulary must be unambiguous). */
function onlyValue(values: Array<string | undefined>, what: string): string {
  const distinct = [...new Set(values.filter((value): value is string => value !== undefined))]
  if (distinct.length !== 1) throw new Error(`the model tables name ${distinct.length} values for ${what}`)
  return distinct[0]
}

const TIMING_SECTIONS = ['duration', 'activeTime', 'cooldown', 'cooldownSpeed', 'instantChance'] as const

function skillTerms(index: Pick<TableIndex, 'skillPower' | 'skillTiming'>): SkillTerm[] {
  return [
    ...index.skillPower.terms,
    ...index.skillPower.masteryPower.terms,
    ...TIMING_SECTIONS.flatMap((section) => index.skillTiming[section].terms),
  ]
}

function bucketPrefixes(models: TeamModels): Map<string, string> {
  const buckets = (models.goalsInputs as unknown as { buckets: Record<string, string> }).buckets
  const result = new Map<string, string>()
  for (const [name, text] of Object.entries(buckets)) for (const prefix of text.match(/[A-Za-z]+::/g) ?? []) result.set(prefix, name)
  return result
}

function buildVocabulary(models: TeamModels, index: Pick<TableIndex, 'skillPower' | 'skillTiming' | 'goalsMaps'>): Vocabulary {
  const terms = skillTerms(index)
  const perkReaders = new Set(index.goalsMaps.mapPerks.perks.flatMap((perk) => perk.readers))
  const bonusReaders = new Set(index.goalsMaps.placementBonuses.bonuses.map((bonus) => bonus.reader))
  const readAt = (readers: Set<string>) => terms.filter((term) => term.il.read !== undefined && readers.has(term.il.read))
  const placementHelper = onlyValue(readAt(bonusReaders).map((term) => term.calls), 'the placement bonus helper')
  const gate = index.goalsMaps.placementBonuses.rules.find((rule) => rule.il?.read !== undefined && ilMethod(rule.il.read) === placementHelper)
  if (!gate) throw new Error('goals-maps.json: the placement rules do not read the placement bonus helper')
  return {
    buckets: bucketPrefixes(models),
    perkHelper: onlyValue(readAt(perkReaders).map((term) => term.calls), 'the map perk helper'),
    placementHelper,
    styleField: onlyValue(terms.filter((term) => term.style !== undefined).map((term) => term.loads), 'the style field'),
    astralField: onlyValue(terms.filter((term) => term.scaling !== undefined).map((term) => term.loads), 'the astral field'),
    masteryLevelField: onlyValue([index.skillPower.symbols.L?.field], 'the mastery level field'),
    durationField: onlyValue([index.skillPower.symbols.D?.field], 'the skill duration field'),
  }
}

/** The bucket of a qualified field (save, team, hero, runtime, event, enemy); `other` for an unknown class. */
export function bucketOf(tables: TableIndex, qualified: string): string {
  for (const [prefix, bucket] of tables.vocabulary.buckets) if (qualified.startsWith(prefix)) return bucket
  return 'other'
}

function numbersOf(aggregation: AggregationView, skillPower: TableIndex['skillPower']): TableNumbers {
  const rollRange = skillPower.symbols.p?.rollRange?.value
  if (rollRange === undefined) throw new Error('skill-power.json has no instant cooldown roll range')
  return { percentScale: aggregation.percentScale.value, roundThreshold: aggregation.amount.rounding.value, rollRange }
}

function levelDpsFormula(models: TeamModels): TableIndex['levelDps'] {
  const formula = (models.upgradeModel as unknown as { formulas?: { heroLevel?: Partial<TableIndex['levelDps']> } }).formulas?.heroLevel
  const { dpsStart, dpsAdd, dpsGrowth } = formula ?? {}
  if (typeof dpsStart !== 'number' || typeof dpsAdd !== 'number' || typeof dpsGrowth !== 'number') {
    throw new Error('upgrade-model.json formulas.heroLevel has no dpsStart, dpsAdd and dpsGrowth')
  }
  return { dpsStart, dpsAdd, dpsGrowth }
}

function buildIndex(models: TeamModels): TableIndex {
  const terms: GoalsTerm[] = []
  collectGoalsTerms(models.goals, terms)
  const base = {
    skillPower: models.skillPower as unknown as TableIndex['skillPower'],
    skillTiming: models.skillTiming as unknown as TableIndex['skillTiming'],
    goalsMaps: models.goalsMaps as unknown as GoalsMapsView,
  }
  const aggregation = models.aggregation as unknown as AggregationView
  return {
    ...base,
    vocabulary: buildVocabulary(models, base),
    numbers: numbersOf(aggregation, base.skillPower),
    levelDps: levelDpsFormula(models),
    styles: models.styles as unknown as StylesView,
    aggregation,
    heroAttributes: models.heroAttributes as unknown as TableIndex['heroAttributes'],
    skills: skillsByHero(models),
    masteryHeroByIl: masteryHeroes(models),
    goalsTerms: byTerm(terms),
    startByMethod: startValues(terms),
    returnsByMethod: returnTypes(models),
    accountByMethod: accountEntries(models),
    upgrades: new Map(models.upgradeModel.upgrades.map((upgrade) => [upgrade.id, upgrade as unknown as UpgradeSpec])),
    purchaseScale: purchaseScaleOf(models),
    automation: automationOf(models),
  }
}

const cache = new WeakMap<TeamModels, TableIndex>()

/** The lookups of a models object, built on first use. */
export function tablesOf(models: TeamModels): TableIndex {
  let index = cache.get(models)
  if (!index) {
    index = buildIndex(models)
    cache.set(models, index)
  }
  return index
}

/** A goals.json term by its id; throws when the table lacks it. */
export function goalsTerm(tables: TableIndex, id: string): GoalsTerm {
  const term = tables.goalsTerms.get(id)
  if (!term) throw new Error(`goals.json has no term ${id}`)
  return term
}

/** The numeric constant of a goals.json term. */
export function goalsValue(tables: TableIndex, id: string): number {
  const value = goalsTerm(tables, id).value
  if (typeof value !== 'number') throw new Error(`goals.json term ${id} has no value`)
  return value
}

/** The method that reads a personal effect of styles.json (personalEffects[effect].readBy). */
export function personalMethod(tables: TableIndex, effect: string): string {
  const spec = tables.styles.personalEffects[effect]
  if (!spec) throw new Error(`styles.json has no personal effect ${effect}`)
  return spec.readBy
}

/** The method that reads the aggregate fields of an aggregation.json effect. */
export function effectMethod(tables: TableIndex, effect: string): string {
  const spec = tables.aggregation.effects[effect]
  if (!spec || spec.readBy.length === 0) throw new Error(`aggregation.json has no reader for ${effect}`)
  return ilMethod(spec.readBy[0])
}

/** ci::bby of a value, with the threshold of the tables. */
export const bbp = (tables: TableIndex, value: number): number => roundHalfUp32(value, tables.numbers.roundThreshold)

/** A percent amount as the share the game uses: (float)amount × the percent literal of the tables. */
export const percent = (tables: TableIndex, amount: number): number => percentOf(tables.numbers.percentScale, amount)

/** The style spec of a style name; throws for a name styles.json lacks. */
export function styleSpec(tables: TableIndex, style: string): StyleSpec {
  const spec = tables.styles.styles[style]
  if (!spec) throw new Error(`styles.json has no style ${style}`)
  return spec
}
