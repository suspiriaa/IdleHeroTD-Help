// Spend caps. A purchase in some currencies adds its price to a save statistic
// (`currencies.<id>.spentField`; every gem upgrade raises statGemsSpent), and ban rules flag accounts
// above set amounts of it. The tightest of those rules that applies to the account (its other terms
// hold, or cannot be read from the save) limits what that currency's buy list may spend: the
// statistic stays below the threshold, so the headroom is threshold - current - 1.
import { holdsOrUnknown, opOf, thresholdOf } from './ban-rules'
import type { RuleScope } from './ban-rules'
import { isLog10Field } from './thresholds'
import type { BanCondition } from './types'

export interface SpendCap {
  ruleId: string
  field: string
  current: number
  threshold: number
  /** How the rule compares the statistic with the threshold. */
  op: 'gt' | 'gte'
  /** How much more may be spent; 0 or less when the statistic is already at the threshold. */
  headroom: number
}

interface Limit {
  threshold: number
  op: 'gt' | 'gte'
  /** The terms that must hold next to the spend comparison for the rule to flag the account. */
  others: BanCondition[]
}

// Every `gt` / `gte` comparison of `field` in a condition, with the terms joined to it by `and` / `all`.
function limitsIn(condition: BanCondition, field: string, id: string, others: BanCondition[] = []): Limit[] {
  if (condition.all) {
    const all = condition.all
    return all.flatMap((child, at) => limitsIn(child, field, id, [...others, ...all.filter((_, other) => other !== at)]))
  }
  if (condition.any) return condition.any.flatMap((child) => limitsIn(child, field, id, others))
  const { and, ...leaf } = condition
  const nested = and ? limitsIn(and, field, id, [...others, leaf]) : []
  if (leaf.field !== field) return nested
  const op = opOf(leaf, id)
  if (op !== 'gt' && op !== 'gte') return nested
  const threshold = thresholdOf(leaf[op], op, false, id)
  if (typeof threshold !== 'number') throw new Error(`ban rule ${id}: ${field} needs a numeric threshold`)
  return [{ threshold, op, others: and ? [...others, and] : others }, ...nested]
}

/** The tightest spend cap of a currency for this account, or null when no rule limits its spend statistic. */
export function spendCapOf(field: string | null | undefined, scope: Omit<RuleScope, 'id'>): SpendCap | null {
  if (!field) return null
  if (isLog10Field(field)) throw new Error(`the spend statistic ${field} is a BigDouble; only plain counts are supported`)
  const caps = scope.model.banRules.flatMap((rule) => limitsIn(rule.condition, field, rule.id)
    .filter((limit) => limit.others.every((other) => holdsOrUnknown(other, { ...scope, id: rule.id })))
    .map((limit) => ({ ruleId: rule.id, threshold: limit.threshold, op: limit.op })))
  if (caps.length === 0) return null
  const current = scope.account.banInputs[field]
  if (typeof current !== 'number' || Number.isNaN(current)) throw new Error(`the account has no value for the spend statistic ${field}`)
  const tightest = caps.reduce((low, cap) => (cap.threshold < low.threshold ? cap : low))
  return { ...tightest, field, current, headroom: tightest.threshold - current - 1 }
}
