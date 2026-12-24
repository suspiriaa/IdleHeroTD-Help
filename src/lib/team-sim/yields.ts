// The yields of the played kills, through the evaluator's own goal yields: each enemy the simulation
// played becomes one lane outcome of its kind (killer share 1, or a leak) with the tags it carried at
// its death (LaneKill.realized), and goalYield pays them with the same per-kill payouts, roundings, procs
// and new-wave gates the closed form uses. A kind counts its played number per wave.
import { goalYield } from '../team-eval/goals'
import type { LaneKill } from '../team-eval/kill-share'
import type { EnemyKills, TeamKills } from '../team-eval/team-kills'
import type { Goal } from '../team-eval/types'
import type { EnemyRecord } from './types'
import type { SimWorld } from './world'

export const GOALS: ReadonlyArray<Goal> = ['dps', 'gold', 'energy', 'exp']

function outcomeOf(record: EnemyRecord): LaneKill {
  const leak = record.killer < 0
  return {
    lane: record.lane,
    weight: 0,
    regime: leak ? 'leak' : record.oneShot ? 'oneShot' : 'manyHits',
    arc: record.arc,
    point: record.point,
    seconds: record.endedAt - record.spawnedAt,
    shares: leak ? [] : [{ index: record.killer, share: 1 }],
    realized: record.realized,
  }
}

/** The team's kills with the played enemies in place of the closed-form lane outcomes. */
export function playedKills(world: SimWorld, records: ReadonlyArray<EnemyRecord>, waves: number): TeamKills {
  const byKind = new Map<string, LaneKill[]>()
  for (const record of records) {
    const list = byKind.get(record.kind) ?? []
    list.push(outcomeOf(record))
    byKind.set(record.kind, list)
  }
  const enemies: EnemyKills[] = world.kinds.flatMap((kind) => {
    const list = byKind.get(kind.id)
    if (!list) return []
    const weight = 1 / list.length
    return [{ enemy: { ...kind, perWave: list.length / waves }, kills: list.map((outcome) => ({ ...outcome, weight })) }]
  })
  return { ...world.kills, enemies }
}

/** log10 of the yield of every goal from the played enemies. */
export function playedYields(world: SimWorld, records: ReadonlyArray<EnemyRecord>, waves: number): Record<Goal, number> {
  const kills = playedKills(world, records, waves)
  const { heroes, aggregates } = world.core
  const entries = GOALS.map((goal) => [goal, goalYield(goal, heroes, aggregates, kills, world.ctx, { info: false }).valueLog10] as const)
  return Object.fromEntries(entries) as Record<Goal, number>
}
