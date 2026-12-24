// The expected payout of the kills of a wave: for every enemy kind, its lane outcomes (kill-share.ts),
// the tag states at each death point (tags.ts) and the killer shares, the payout of one kill by each
// killer in each tag state. A leak pays nothing.
import { addLog, emptySum, sumLog10 } from './log10'
import type { Amount, LogSum } from './log10'
import { tagStates } from './tags'
import type { TagModel, TagState } from './tags'
import type { EnemyKills } from './team-kills'
import type { WaveEnemy } from './wave'

/** The payout of one kill of `enemy` by the hero at team index `killer` carrying `tags`. */
export type Payout = (enemy: WaveEnemy, killer: number, tags: TagState) => Amount

export interface KillTotals {
  /** log10 of the expected payout of these kills. */
  totalLog10: number
  /** log10 of the expected payout of the kills each hero lands (team index). */
  byKillerLog10: number[]
  /** Expected kills by team index. */
  kills: number[]
  /** Expected enemies that leak. */
  leaks: number
  /** Expected enemies in all. */
  enemies: number
}

/**
 * The expected payout of the kills of `enemies`; each kind counts `count(enemy)` times (its number per
 * wave by default). Payouts are memoized per enemy kind, killer and tag values.
 */
export function expectKills(
  enemies: ReadonlyArray<EnemyKills>,
  teamSize: number,
  model: TagModel,
  payout: Payout,
  count: (enemy: WaveEnemy) => number = (enemy) => enemy.perWave,
): KillTotals {
  const total = emptySum()
  const byKiller: LogSum[] = Array.from({ length: teamSize }, emptySum)
  const kills = new Array<number>(teamSize).fill(0)
  let leaks = 0
  let all = 0
  for (const { enemy, kills: outcomes } of enemies) {
    const n = count(enemy)
    if (!(n > 0)) continue
    all += n
    const memo = new Map<string, Amount>()
    for (const kill of outcomes) {
      const weight = n * kill.weight
      if (kill.regime === 'leak') {
        leaks += weight
        continue
      }
      const states = tagStates(model, kill)
      for (const { index, share } of kill.shares) {
        kills[index] += weight * share
        for (const state of states) {
          const key = `${index}|${state.key}`
          let value = memo.get(key)
          if (!value) {
            value = payout(enemy, index, state)
            memo.set(key, value)
          }
          const w = weight * share * state.probability
          addLog(total, value.log10, w)
          addLog(byKiller[index], value.log10, w)
        }
      }
    }
  }
  return { totalLog10: sumLog10(total), byKillerLog10: byKiller.map(sumLog10), kills, leaks, enemies: all }
}

/**
 * The expected value over the deaths of one enemy kind of a payout that does not depend on the killer
 * (the trainer pays every active hero): `value(tags)` by tag state, a leak pays nothing.
 */
export function expectDeaths(enemy: EnemyKills, model: TagModel, value: (tags: TagState) => Amount): number {
  const total = emptySum()
  const memo = new Map<string, Amount>()
  for (const kill of enemy.kills) {
    if (kill.regime === 'leak') continue
    for (const state of tagStates(model, kill)) {
      let amount = memo.get(state.key)
      if (!amount) {
        amount = value(state)
        memo.set(state.key, amount)
      }
      addLog(total, amount.log10, kill.weight * state.probability)
    }
  }
  return sumLog10(total)
}
