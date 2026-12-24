// One result from several searches of the same request with different seeds (one per worker), the same
// whatever order the results come in:
// - best: a best team that clears the farm wave before one that does not, then the highest stage-2 mean;
//   of two bests that do not clear, the one closer to clearing (the search's objective, scorer.ts) first;
//   on a tie the smaller team key, then the smaller stage-2 seeds;
// - runnersUp: every other team of every result, each team once: the entry with a stage-2 score over one
//   without, then the higher mean, then the smaller seeds; the teams that clear the farm wave first, the
//   others by how close they come to clearing, then the stage-2 teams by their stage-2 mean, then the rest
//   by their stage-1 mean, each tie by team key and seeds;
// - compared, starts, rerank, noRecommendation, its reason and noClear: those of the winning result. The starts and the closed
//   forms of the presets are the same in every result; the simulated numbers of a result follow its
//   seed's stage seeds, and the winner's are the ones its best team was played on;
// - stats: evaluations and moves summed; the winner's stop reason, budget, reserve and ms per
//   evaluation; each other timing the longest (the searches run side by side).
// Teams of different results were played on different seeds, so their simulated means compare less
// tightly than those of one result.
import { objectiveOf } from './scorer'
import { membersKey } from './space'
import type { Candidate, SearchResult, SimScore } from './types'

/** A team of a result, with the seeds of the deepest stage it was played on. */
interface Entry {
  key: string
  team: Candidate
  seeds: number[]
}

/** A team of a result as a runner-up: its evaluation and its stage scores, nothing of the best's own fields. */
function asCandidate(team: Candidate): Candidate {
  const { members, goal, yield: teamYield, activeSynergies, factors, stage1, stage2 } = team
  return stage2 ? { members, goal, yield: teamYield, activeSynergies, factors, stage1, stage2 } : { members, goal, yield: teamYield, activeSynergies, factors, stage1 }
}

function bySeeds(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) if (a[at] !== b[at]) return a[at] - b[at]
  return a.length - b.length
}

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const deepest = (team: Candidate): SimScore => team.stage2 ?? team.stage1

/**
 * Teams that clear the farm wave first, and of two that do not, the one closer to clearing; then stage-2
 * entries; then the higher mean of the deepest stage; then team key; then seeds.
 */
function canonical(a: Entry, b: Entry): number {
  if (a.team.yield.clears !== b.team.yield.clears) return a.team.yield.clears ? -1 : 1
  const closer = a.team.yield.clears ? 0 : objectiveOf(b.team.yield) - objectiveOf(a.team.yield)
  if (closer !== 0) return closer
  if (Boolean(a.team.stage2) !== Boolean(b.team.stage2)) return a.team.stage2 ? -1 : 1
  return deepest(b.team).yieldLog10 - deepest(a.team).yieldLog10 || byKey(a.key, b.key) || bySeeds(a.seeds, b.seeds)
}

const seedsOf = (result: SearchResult, team: Candidate): number[] => (team.stage2 ? result.rerank.stage2.seeds : result.rerank.stage1.seeds)

function longest(results: ReadonlyArray<SearchResult>, field: 'searchMs' | 'stage1Ms' | 'stage2Ms' | 'totalMs'): number {
  return Math.max(...results.map((result) => result.stats.timings[field]))
}

/** The result whose best team ranks first by canonical: it clears the farm wave (else comes closest), then the highest stage-2 mean. */
function winnerOf(results: ReadonlyArray<SearchResult>): SearchResult {
  const entries = results.map((result) => ({ result, entry: { key: membersKey(result.best.members), team: result.best, seeds: result.rerank.stage2.seeds } }))
  return entries.sort((a, b) => canonical(a.entry, b.entry))[0].result
}

/**
 * @throws RangeError for no result
 */
export function mergeResults(results: ReadonlyArray<SearchResult>): SearchResult {
  if (results.length === 0) throw new RangeError('mergeResults needs at least one result')
  const winner = winnerOf(results)
  const bestKey = membersKey(winner.best.members)
  const kept = new Map<string, Entry>()
  for (const result of results) {
    for (const team of [result.best, ...result.runnersUp]) {
      const entry = { key: membersKey(team.members), team, seeds: seedsOf(result, team) }
      const known = kept.get(entry.key)
      if (entry.key !== bestKey && (!known || canonical(entry, known) < 0)) kept.set(entry.key, entry)
    }
  }
  const { timings } = winner.stats
  return {
    best: winner.best,
    noRecommendation: winner.noRecommendation,
    noRecommendationReason: winner.noRecommendationReason,
    noClear: winner.noClear,
    runnersUp: [...kept.values()].sort(canonical).map((entry) => asCandidate(entry.team)),
    compared: winner.compared,
    starts: winner.starts,
    rerank: winner.rerank,
    stats: {
      evaluations: results.reduce((sum, result) => sum + result.stats.evaluations, 0),
      iterations: results.reduce((sum, result) => sum + result.stats.iterations, 0),
      stoppedBy: winner.stats.stoppedBy,
      timeBudgetMs: winner.stats.timeBudgetMs,
      budgetClamped: winner.stats.budgetClamped,
      timings: {
        searchMs: longest(results, 'searchMs'), stage1Ms: longest(results, 'stage1Ms'), stage2Ms: longest(results, 'stage2Ms'), totalMs: longest(results, 'totalMs'),
        msPerEvaluation: timings.msPerEvaluation, reserve: timings.reserve,
      },
    },
  }
}
