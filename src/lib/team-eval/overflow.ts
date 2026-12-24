// Aggregates that leave the float32 range. The game keeps the team aggregates as C# floats (cq.cs:240
// `public float synergyUltraGoldAmountAll`, and every other field cq::bnn and cq::bnp write) and applies
// each active synergy to them per owner instance in float32 (cq::bnp IL_018B-IL_019F: ldfld
// System.Single cq::synergyUltraGoldAmountAll, ldc.r4 1, ldloc.0, conv.r4, ldc.r4 0.01, mul, add, mul,
// stfld System.Single). A team that stacks enough copies overflows a field to +Infinity, and every stat or
// payout that reads it is broken in the game. The evaluator builds the aggregates in float32 the same way
// (aggregate.ts), so such a field is not finite there either: the team gets no valid yield for any goal and
// names the fields (goals.ts overflowYield), so the search never proposes it.
import type { Aggregates } from './types'

const cache = new WeakMap<Aggregates, string[]>()

/** The aggregate fields that are not finite, team fields by name and personal ones as name@slot. */
export function overflowOf(aggregates: Aggregates): string[] {
  const known = cache.get(aggregates)
  if (known) return known
  const fields = Object.entries(aggregates.global).filter(([, value]) => !Number.isFinite(value)).map(([field]) => field)
  for (const [slot, personal] of Object.entries(aggregates.personal)) {
    for (const [field, value] of Object.entries(personal)) if (!Number.isFinite(value)) fields.push(`${field}@${slot}`)
  }
  cache.set(aggregates, fields)
  return fields
}
