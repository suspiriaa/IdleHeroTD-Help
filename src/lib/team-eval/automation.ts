// The automation boosts (goals-account-other.json automation, the method its automationAmount and
// automationStep entries are read in). Every cf.autoIdle<X> value starts neutral (reset). With the gate
// flag on, a boost whose function sits in one of the slots takes its level, at most ci::bje(maxEnum) as
// the save load clamps it, and sets
//   Amount      = 1 + k × L × bje(amountEnum)                      (automationAmount entry: k, enum)
//   SuperAmount = 1 + superPercent × n × bje(superEnum) × factor   (automationStep entry: n = L / k, factor)
//   SuperChance = n × bje(superEnum)                              (only for n > 0)
// in float32, bje(e) = the workshop level the upgrade e reads × its perLevel (ci::bjc × ci::bjd). The goal
// methods use the values through their `automation` entries (`uses`). The level is the one the save holds
// (automation.levelChoice); the rise of the level during play is not modelled.
import type { TeamAccount } from '../team-account/types'
import { literal } from './accumulate'
import type { Factor, Precision } from './accumulate'
import { add32, f32, mul32 } from './f32'
import { fieldName, tablesOf } from './tables'
import type { AccountEntry, AutomationBoostSpec, AutomationTable, TableIndex } from './tables'
import type { EvalContext } from './types'

export type AutomationGoal = AutomationBoostSpec['goal']

export interface AutomationBoost {
  /** One of the slots holds the boost's function. */
  equipped: boolean
  /** The level the values are worked out at: the saved level, at most the cap. */
  level: number
  /** cf.autoIdle<X>Amount (float32); 1 when automation is off or the boost is not equipped. */
  amount: number
  /** cf.autoIdle<X>SuperAmount (float32); 1 also below the first super step. */
  superAmount: number
  /** cf.autoIdle<X>SuperChance, a whole number; 0 also below the first super step. */
  superChance: number
}

export interface AutomationState {
  /** The gate flag (bt.isAutomationActive). */
  on: boolean
  boosts: Readonly<Record<AutomationGoal, AutomationBoost>>
}

const AMOUNT_OP = 'automationAmount'
const STEP_OP = 'automationStep'
const GATE_OP = 'gate'
/** The order of a boost's `uses`: amount, super amount, super chance. */
const SUPER_CHANCE_AT = 2

interface BoostRule {
  spec: AutomationBoostSpec
  /** automationAmount: Amount = 1 + k × L × bje(enum). */
  amount: { k: number; enum: number }
  /** automationStep: n = L / step, SuperAmount and SuperChance from bje(enum) × factor. */
  step: { step: number; enum: number; factor: number }
}

interface AutomationRules {
  table: AutomationTable
  gateField: string
  boosts: BoostRule[]
}

const levelOf = (account: TeamAccount, field: string): number => account.levels[fieldName(field)] ?? 0

function entryOf(entries: ReadonlyArray<AccountEntry>, op: string, field: string): AccountEntry {
  const found = entries.filter((entry) => entry.op === op && entry.field === field)
  if (found.length !== 1) throw new Error(`goals-account: ${found.length} ${op} entries read ${field}`)
  return found[0]
}

function numberOf(entry: AccountEntry, key: 'k' | 'enum' | 'factor'): number {
  const value = entry[key]
  if (typeof value !== 'number') throw new Error(`goals-account: ${entry.id} has no ${key}`)
  return value
}

function boostRule(spec: AutomationBoostSpec, entries: ReadonlyArray<AccountEntry>): BoostRule {
  const amount = entryOf(entries, AMOUNT_OP, spec.levelField)
  const step = entryOf(entries, STEP_OP, spec.levelField)
  if (numberOf(amount, 'enum') !== spec.amountEnum || numberOf(step, 'enum') !== spec.superEnum) {
    throw new Error(`goals-account automation: the ${spec.goal} enums differ from its ${AMOUNT_OP} and ${STEP_OP} entries`)
  }
  return {
    spec,
    amount: { k: numberOf(amount, 'k'), enum: spec.amountEnum },
    step: { step: numberOf(step, 'k'), enum: spec.superEnum, factor: numberOf(step, 'factor') },
  }
}

const rulesCache = new WeakMap<TableIndex, AutomationRules>()

function rulesOf(tables: TableIndex): AutomationRules {
  const cached = rulesCache.get(tables)
  if (cached) return cached
  const table = tables.automation
  const all = [...tables.accountByMethod.values()].flat()
  const boosts = table.boosts.map((spec) => boostRule(spec, all))
  const method = entryOf(all, AMOUNT_OP, table.boosts[0].levelField).method
  const gates = (tables.accountByMethod.get(method) ?? []).filter((entry) => entry.op === GATE_OP)
  if (gates.length !== 1) throw new Error(`goals-account automation: ${gates.length} gate entries`)
  const rules = { table, gateField: fieldName(gates[0].field), boosts }
  rulesCache.set(tables, rules)
  return rules
}

/** ci::bje(e): the workshop level the upgrade e reads × its perLevel. */
function bje(table: AutomationTable, account: TeamAccount, at: number): number {
  const upgrade = table.upgrades.find((entry) => entry.enum === at)
  if (!upgrade) throw new Error(`goals-account automation: no upgrade ${at}`)
  return levelOf(account, upgrade.reads) * upgrade.perLevel
}

function boostOf(rule: BoostRule, table: AutomationTable, account: TeamAccount, on: boolean): AutomationBoost {
  const { reset } = table
  const equipped = table.slots.reads.some((field) => levelOf(account, field) === rule.spec.function)
  const level = Math.min(levelOf(account, rule.spec.levelField), bje(table, account, rule.spec.maxEnum))
  const neutral = { equipped, level, amount: f32(reset.amount), superAmount: f32(reset.superAmount), superChance: reset.superChance }
  if (!on || !equipped) return neutral
  const amount = add32(f32(reset.amount), mul32(f32(rule.amount.k), f32(level * bje(table, account, rule.amount.enum))))
  const steps = Math.trunc(level / rule.step.step)
  if (steps <= 0) return { ...neutral, amount }
  const superLevel = steps * bje(table, account, rule.step.enum)
  return {
    equipped,
    level,
    amount,
    superAmount: add32(f32(reset.superAmount), mul32(f32(table.superPercent.value), f32(superLevel * rule.step.factor))),
    superChance: reset.superChance + superLevel,
  }
}

const stateCache = new WeakMap<TableIndex, WeakMap<TeamAccount, AutomationState>>()

/** cf::bba for an account: the values of the four boosts (an account is not changed after it is built). */
export function automationStateOf(account: TeamAccount, tables: TableIndex): AutomationState {
  let byAccount = stateCache.get(tables)
  if (!byAccount) {
    byAccount = new WeakMap()
    stateCache.set(tables, byAccount)
  }
  const cached = byAccount.get(account)
  if (cached) return cached
  const rules = rulesOf(tables)
  const on = account.flags[rules.gateField] === true
  const boosts = Object.fromEntries(rules.boosts.map((rule) => [rule.spec.goal, boostOf(rule, rules.table, account, on)])) as Record<AutomationGoal, AutomationBoost>
  const state = { on, boosts: Object.freeze(boosts) }
  byAccount.set(account, state)
  return state
}

/** automationStateOf with the tables of the context's models. */
export const automationState = (account: TeamAccount, ctx: Pick<EvalContext, 'models'>): AutomationState =>
  automationStateOf(account, tablesOf(ctx.models))

// The boost a cf.autoIdle… value belongs to and its place in the boost's `uses`.
function usesOf(uses: string | undefined, tables: TableIndex, where: string): { rule: BoostRule; at: number } {
  const rule = uses === undefined ? undefined : rulesOf(tables).boosts.find((candidate) => candidate.spec.uses.includes(uses))
  if (!rule || uses === undefined) throw new Error(`${where} uses ${uses ?? 'nothing'}, which the automation block does not name`)
  return { rule, at: rule.spec.uses.indexOf(uses) }
}

function valueAt(rule: BoostRule, at: number, account: TeamAccount, tables: TableIndex): number {
  const boost = automationStateOf(account, tables).boosts[rule.spec.goal]
  if (at === SUPER_CHANCE_AT) return boost.superChance
  return at === 0 ? boost.amount : boost.superAmount
}

/** A cf.autoIdle… value of the account by its name (`cf::autoIdleGoldAmount`). */
export function automationValue(uses: string | undefined, account: TeamAccount, tables: TableIndex): number {
  const { rule, at } = usesOf(uses, tables, 'automation')
  return valueAt(rule, at, account, tables)
}

/**
 * The factor an `automation` entry gives: its cf.autoIdle… value (`uses`) as a product for an amount and
 * as a sum for a chance; null while the value is neutral.
 */
export function automationFactor(entry: AccountEntry, account: TeamAccount, precision: Precision, tables: TableIndex): Factor | null {
  const { rule, at } = usesOf(entry.uses, tables, `goals-account: ${entry.id}`)
  const value = valueAt(rule, at, account, tables)
  if (at === SUPER_CHANCE_AT) return value === 0 ? null : { op: 'add', value }
  return value === 1 ? null : { op: 'mul', value: literal(precision, value) }
}

/** The account with one boost taken out of its slots (the yield without it, for the factors). */
export function withoutBoost(account: TeamAccount, goal: AutomationGoal, tables: TableIndex): TeamAccount {
  const { table, boosts } = rulesOf(tables)
  const rule = boosts.find((candidate) => candidate.spec.goal === goal)
  if (!rule) throw new Error(`goals-account automation: no ${goal} boost`)
  const levels = { ...account.levels }
  for (const field of table.slots.reads) {
    const name = fieldName(field)
    if (levels[name] === rule.spec.function) levels[name] = 0
  }
  return { ...account, levels }
}
