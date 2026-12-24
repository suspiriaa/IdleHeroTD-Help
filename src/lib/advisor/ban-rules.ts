// Warnings from the game's ban rules (`banRules` in the model). A rule that already holds for the
// account is `over`. For values the buy lists move (the best wave, a spend statistic, the most energy
// held) the value after a day's lists counts too: a rule that holds only for that value is
// `planCrosses`. A rule marked warnNear (a value that grows with normal play) is `near` when its
// value, after the lists where they move it, is at least 90% of a `gt` / `gte` threshold. A rule is
// checked only when every value it reads comes from the save or is derived from it; rules that need
// a value only the running game has are skipped and reported. BigDouble amounts are log10 in
// banInputs, so their thresholds are log10 too and 90% is a ratio: a log10 difference of at most
// log10(1 / 0.9).
import type { AccountState } from '../save/types'
import { comparableThreshold, isLog10Field } from './thresholds'
import type { AdvisorModel, AdvisorUpgradeData, BanBracket, BanCondition, BanWarning } from './types'

const OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'infinite'] as const
type Op = (typeof OPS)[number]
const NEAR_OPS: ReadonlySet<Op> = new Set(['gt', 'gte'])
/** Guard terms (brackets such as "fewer than N gifts"); a warning names another leaf when it can. */
const GUARD_OPS: ReadonlySet<Op> = new Set(['lt', 'lte'])
const NEAR_RATIO = 0.9
const SOURCES = new Set(['save', 'derived', 'runtime'])
/** The derived value that compares a level of every cell of a tree with a limit (the cell max level by name). */
const CELL_LEVEL = 'cellLevel'
const CELL_MAX_LEVEL = 'maxLevel'

// No < near < holds after the lists < holds, so `and` / `all` take the lowest status and `any` the highest.
const NO = 0
const NEAR = 1
const CROSSES = 2
const HOLDS = 3

/** A value a rule reads that the account does not have. */
export class MissingBanValue extends Error {
  constructor(id: string, name: string) {
    super(`ban rule ${id}: the account has no value for ${name}`)
    this.name = 'MissingBanValue'
  }
}

interface Shown {
  field: string
  current: number | boolean
  limit: number | boolean
  /** The value after the lists, for a value they move. */
  after: number | null
  isLog10: boolean
  op: Op
}

interface Result {
  status: number
  shown: Shown
}

export interface RuleScope {
  id: string
  account: AccountState
  model: AdvisorModel
  upgradeData: AdvisorUpgradeData
  /** Values after a day's buy lists, by save field, for the fields the lists move. */
  projected: Readonly<Record<string, number>>
}

export interface BanReport {
  warnings: BanWarning[]
  runtimeSkipped: string[]
  withoutData: string[]
  /** A cellLevel rule was checked (over the modelled cells only). */
  checkedCellLevels: boolean
}

export function leavesOf(condition: BanCondition): BanCondition[] {
  if (condition.all || condition.any) return (condition.all ?? condition.any ?? []).flatMap(leavesOf)
  return [condition, ...(condition.and ? leavesOf(condition.and) : [])]
}

export function opOf(leaf: BanCondition, id: string): Op {
  const ops = OPS.filter((op) => op in leaf)
  if (ops.length !== 1) throw new Error(`ban rule ${id}: a condition needs exactly one operator`)
  return ops[0]
}

function sourceOf(leaf: BanCondition, model: AdvisorModel, id: string): string {
  if (leaf.field !== undefined) return 'save'
  const source = leaf.value === undefined ? undefined : model.banValues[leaf.value]?.source
  if (source === undefined || !SOURCES.has(source)) throw new Error(`ban rule ${id}: no known source for the value ${String(leaf.value)}`)
  return source
}

// The cells of a tree the advisor has levels for: the model upgrades of that tree.
function cellsOf(tree: string, scope: RuleScope): Array<{ field: string; level: number; maxLevel: number }> {
  return scope.model.upgrades.filter((upgrade) => upgrade.tree === tree).flatMap((upgrade) => {
    const cell = scope.upgradeData.trees[tree]?.cells.find((entry) => entry.cell === upgrade.cell)
    const level = scope.account.levels[upgrade.saveField]
    return cell && Number.isFinite(level) ? [{ field: upgrade.saveField, level, maxLevel: cell.maxLevel }] : []
  })
}

const hasCellData = (leaf: BanCondition, scope: RuleScope): boolean =>
  leaf.value !== CELL_LEVEL || (leaf.tree !== undefined && cellsOf(leaf.tree, scope).length > 0)

/** A leaf's threshold on the scale of banInputs. */
export function thresholdOf(raw: unknown, op: Op, isLog10: boolean, id: string): number | boolean {
  if (op === 'infinite') return Infinity
  if (typeof raw === 'boolean') return raw
  if (typeof raw !== 'number' || Number.isNaN(raw)) throw new Error(`ban rule ${id}: the threshold ${JSON.stringify(raw)} is not a number`)
  return comparableThreshold(raw, isLog10, `ban rule ${id}`)
}

function compare(op: Op, current: number | boolean, limit: number | boolean): boolean {
  if (op === 'eq') return current === limit
  if (op === 'infinite') return current === Infinity
  if (typeof current !== 'number' || typeof limit !== 'number') return false
  if (op === 'gt') return current > limit
  if (op === 'gte') return current >= limit
  return op === 'lt' ? current < limit : current <= limit
}

function isNear(value: number | boolean, shown: Shown): boolean {
  const { limit } = shown
  if (!NEAR_OPS.has(shown.op) || typeof value !== 'number' || typeof limit !== 'number' || !Number.isFinite(limit)) return false
  if (shown.isLog10) return value >= limit + Math.log10(NEAR_RATIO)
  return limit > 0 && value >= NEAR_RATIO * limit
}

// A cell level rule holds when any cell is past its limit; a cell at its max level is where the
// game's panel stops, so it is never reported as near.
function cellLevelResult(leaf: BanCondition, op: Op, scope: RuleScope): Result {
  const raw = leaf[op]
  const shownOf = (cell: { field: string; level: number; maxLevel: number }): Shown => ({
    field: cell.field,
    current: cell.level,
    limit: raw === CELL_MAX_LEVEL ? cell.maxLevel : thresholdOf(raw, op, false, scope.id),
    after: null,
    isLog10: false,
    op,
  })
  const shown = cellsOf(leaf.tree ?? '', scope).map(shownOf)
  const over = shown.find((entry) => compare(op, entry.current, entry.limit))
  return over ? { status: HOLDS, shown: over } : { status: NO, shown: shown[0] }
}

function leafResult(leaf: BanCondition, scope: RuleScope): Result {
  const op = opOf(leaf, scope.id)
  if (leaf.value === CELL_LEVEL) return cellLevelResult(leaf, op, scope)
  const name = leaf.field ?? leaf.value ?? ''
  const current = scope.account.banInputs[name]
  if (current === undefined || Number.isNaN(current)) throw new MissingBanValue(scope.id, name)
  const isLog10 = leaf.field !== undefined && isLog10Field(name)
  const after = scope.projected[name] ?? null
  const shown: Shown = { field: name, current, limit: thresholdOf(leaf[op], op, isLog10, scope.id), after, isLog10, op }
  if (compare(op, current, shown.limit)) return { status: HOLDS, shown }
  // Only a growing value crosses: the lists never lower one, and a guard term is read as it is now.
  if (after !== null && NEAR_OPS.has(op) && compare(op, after, shown.limit)) return { status: CROSSES, shown }
  return { status: isNear(after ?? current, shown) ? NEAR : NO, shown }
}

// The leaf a warning names: one whose status is the rule's, preferring a leaf that is not a guard term.
function shownOf(results: Result[], status: number): Shown {
  const matching = results.filter((result) => result.status === status)
  return (matching.find((result) => !GUARD_OPS.has(result.shown.op)) ?? matching[0] ?? results[0]).shown
}

function evaluate(condition: BanCondition, scope: RuleScope): Result {
  if (condition.all || condition.any) {
    const results = (condition.all ?? condition.any ?? []).map((inner) => evaluate(inner, scope))
    const statuses = results.map((result) => result.status)
    const status = condition.all ? Math.min(...statuses) : Math.max(...statuses)
    return { status, shown: shownOf(results, status) }
  }
  const own = leafResult(condition, scope)
  if (!condition.and) return own
  return { status: Math.min(own.status, evaluate(condition.and, scope).status), shown: own.shown }
}

/** True when the condition holds for the account; a value it cannot read counts as holding. */
export function holdsOrUnknown(condition: BanCondition, scope: RuleScope): boolean {
  try {
    return evaluate(condition, { ...scope, projected: {} }).status === HOLDS
  } catch (error) {
    if (error instanceof MissingBanValue) return true
    throw error
  }
}

function warnNearOf(rule: { id: string; warnNear?: unknown }): boolean {
  if (typeof rule.warnNear !== 'boolean') throw new Error(`ban rule ${rule.id}: warnNear must be true or false`)
  return rule.warnNear
}

// The terms every match of a rule needs: the leaves joined by `and` / `all` (an `any` branch is optional).
function requiredLeaves(condition: BanCondition): BanCondition[] {
  if (condition.any) return []
  if (condition.all) return condition.all.flatMap(requiredLeaves)
  return [condition, ...(condition.and ? requiredLeaves(condition.and) : [])]
}

/**
 * The guard terms of a rule (`lt` / `lte` with a numeric threshold, such as "fewer than 10 daily
 * gifts"), other than the field a warning shows: the rule applies only while all of them hold.
 */
export function bracketsOf(condition: BanCondition, shownField: string, id: string): BanBracket[] {
  return requiredLeaves(condition).flatMap((leaf): BanBracket[] => {
    const name = leaf.field ?? leaf.value ?? ''
    if (name === shownField || name === CELL_LEVEL) return []
    const op = opOf(leaf, id)
    const raw = leaf[op]
    if ((op !== 'lt' && op !== 'lte') || typeof raw !== 'number') return []
    const isLog10 = leaf.field !== undefined && isLog10Field(name)
    return [{ field: name, op, limit: comparableThreshold(raw, isLog10, `ban rule ${id}`), isLog10 }]
  })
}

const KIND_OF_STATUS: Readonly<Record<number, BanWarning['kind']>> = { [HOLDS]: 'over', [CROSSES]: 'planCrosses', [NEAR]: 'near' }

/** Ban rule warnings for an account, and the rules that could not be checked. */
export function banReport(account: AccountState, model: AdvisorModel, upgradeData: AdvisorUpgradeData, projected: Readonly<Record<string, number>>): BanReport {
  const report: BanReport = { warnings: [], runtimeSkipped: [], withoutData: [], checkedCellLevels: false }
  return model.banRules.reduce((next, rule): BanReport => {
    const warnNear = warnNearOf(rule)
    const scope: RuleScope = { id: rule.id, account, model, upgradeData, projected }
    const leaves = leavesOf(rule.condition)
    if (leaves.some((leaf) => sourceOf(leaf, model, rule.id) === 'runtime')) return { ...next, runtimeSkipped: [...next.runtimeSkipped, rule.id] }
    if (!leaves.every((leaf) => hasCellData(leaf, scope))) return { ...next, withoutData: [...next.withoutData, rule.id] }
    const checked = { ...next, checkedCellLevels: next.checkedCellLevels || leaves.some((leaf) => leaf.value === CELL_LEVEL) }
    const { status, shown } = evaluate(rule.condition, scope)
    if (status === NO || (status === NEAR && !warnNear)) return checked
    const warning: BanWarning = {
      ruleId: rule.id,
      field: shown.field,
      current: shown.current,
      limit: shown.limit,
      after: shown.after,
      kind: KIND_OF_STATUS[status],
      isLog10: shown.isLog10,
      brackets: bracketsOf(rule.condition, shown.field, rule.id),
    }
    return { ...checked, warnings: [...checked.warnings, warning] }
  }, report)
}
