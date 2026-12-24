// The copy cap of a team (aggregation.json activation.copyCap): the game builds a hero type only while the
// player holds more of its cards than it has copies placed, and a hero type holds at most that many cards
// (cm::bmx, cx::updPanel, dz::brd). A team over the cap cannot be built in the game; the evaluator gives it
// no valid yield for any goal and names the heroes (evaluate.ts), as it does a team whose aggregates leave
// the float32 range.
import type { TableIndex } from './tables'

/**
 * The most copies of one hero type a team may hold.
 * @throws Error when the table has no whole value from 1
 */
export function copyCap(tables: TableIndex): number {
  const value = tables.aggregation.activation.copyCap?.value
  if (!Number.isInteger(value) || value < 1) throw new Error('aggregation.json activation.copyCap has no whole value from 1')
  return value
}

/** The heroes a team holds more than `cap` copies of, in the order of their first member. */
export function overCapHeroes(team: ReadonlyArray<{ heroId: string }>, cap: number): string[] {
  const counts = new Map<string, number>()
  for (const { heroId } of team) counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
  return [...counts].filter(([, count]) => count > cap).map(([heroId]) => heroId)
}
