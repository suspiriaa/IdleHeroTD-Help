// The re-rank of the formula's best teams by the wave simulation (team-sim simulateMean), in two stages:
// - stage 1 plays the re-rank set (rerankSet: 8 teams in formula order, at most 2 of one hero line-up)
//   with 8 seeds of 10 waves each;
// - stage 2 plays stage 1's top 3 with 12 fresh seeds of 40 waves each, and its best mean is the result.
// On a machine too slow for that within the budget, a search timed by the clock plays fewer teams in each
// stage, with the same seeds and waves (RERANK_TIERS).
// In both stages a team that clears the farm wave (the offline clear test of the closed form) goes before
// every team that does not, and ranks by its mean; of two that do not, the one closer to clearing (the
// objective, scorer.ts: the clear test's margin, deterministic; a team with no valid yield last) goes
// first, and the mean only breaks a tie, so when no team clears, the result is the one closest to passing.
// The set comes in the objective's order.
// Near a team's wall one 8 × 10 mean moves by a standard deviation of about 0.077 log10, the size of
// the gaps between the best teams, so stage 1 only narrows the field and stage 2 picks. Every team of a
// stage plays the same seeds, so their difference is not seed noise. Both stages play at a frame of
// 1/60 s, the frame the simulation is checked against the closed form at.
// Work that cannot change the order is left out:
// - dps: the simulated dps yield is the closed form's (team-sim yields.ts pays it with goalYield('dps'),
//   which reads no kill), so no stage is played and every score is the closed form's value;
// - stage 2, when every stage-1 run of the top 3 gave its closed-form value: the runs are then
//   deterministic and stage 2 would repeat them, so the stage-1 scores stand for stage 2.
import type { EvalContext, EvalMember, Goal } from '../team-eval/types'
import { simulateMean } from '../team-sim/mean'
import { createRng } from '../team-sim/rng'
import { byValue } from './scorer'
import type { Scored, Scorer } from './scorer'
import { membersOf } from './space'
import type { Genome, SearchSpace } from './space'
import type { SimScore, StagePlan } from './types'

export interface StageSize {
  candidates: number
  seeds: number
  waves: number
}

export const STAGE_1: Readonly<StageSize> = Object.freeze({ candidates: 8, seeds: 8, waves: 10 })
export const STAGE_2: Readonly<StageSize> = Object.freeze({ candidates: 3, seeds: 12, waves: 40 })

/** How many teams each stage of a re-rank takes; the seeds and waves of a stage stay those of STAGE_1 and STAGE_2. */
export interface RerankTier {
  stage1: number
  stage2: number
}

/**
 * The re-rank's sizes, largest first: the full one of STAGE_1 and STAGE_2, then the smaller ones a search
 * timed by the clock takes when the full one would leave the walk too little of its budget (search.ts
 * WALK_SHARE, reserve.ts pickTier). Every stage keeps its seeds and waves, so a score means the same in
 * every size. A setting of the search, not a value of the game.
 */
export const RERANK_TIERS: ReadonlyArray<Readonly<RerankTier>> = Object.freeze([
  Object.freeze({ stage1: STAGE_1.candidates, stage2: STAGE_2.candidates }),
  Object.freeze({ stage1: 4, stage2: 2 }),
  Object.freeze({ stage1: 2, stage2: 1 }),
])
/** Frame time of both stages, real seconds: a display frame at game speed 1. */
export const RERANK_DT = 1 / 60
/** A stage-1 run counts as the closed form's value when it is within this of it (log10). */
export const FORMULA_MATCH = 1e-9
/** Teams of one hero line-up (the same heroes, in any slots and styles) the re-rank set takes before others. */
export const PER_LINEUP = 2

/** Seeds of the simulation runs fit in 31 bits. */
const SEED_RANGE = 2 ** 31
/** Mixed into the request's seed so each stage, and the search's own moves, draw from their own stream. */
const STAGE_SALT = 0x9e3779b9

/** The plan of a stage: its size and its seeds, drawn from the request's seed. */
export function stagePlan(size: Readonly<StageSize>, seed: number, stage: number): StagePlan {
  const rng = createRng(seed ^ Math.imul(STAGE_SALT, stage))
  return { candidates: size.candidates, seeds: Array.from({ length: size.seeds }, () => Math.floor(rng() * SEED_RANGE)), waves: size.waves, dt: RERANK_DT, played: true }
}

/** The mean of the plan's runs of a team for the goal. */
export function simScore(members: ReadonlyArray<EvalMember>, goal: Goal, ctx: EvalContext, plan: StagePlan): SimScore {
  const mean = simulateMean(members, ctx, { seeds: plan.seeds, waves: plan.waves, dt: plan.dt })
  return { yieldLog10: mean.yieldLog10[goal], rangeLog10: [...mean.yieldRange[goal]], runs: mean.runs, waves: plan.waves }
}

/** A score that was not played: the closed form's value, with no spread. */
export const formulaScore = (value: number): SimScore => ({ yieldLog10: value, rangeLog10: [value, value], runs: 0, waves: 0 })

/** True when every run of a score gave the closed form's value. */
export const matchesFormula = (score: SimScore, value: number): boolean =>
  Math.abs(score.rangeLog10[0] - value) <= FORMULA_MATCH && Math.abs(score.rangeLog10[1] - value) <= FORMULA_MATCH

const lineupOf = (genome: Genome): string => genome.map((gene) => gene.heroId).sort().join(',')

/** The re-rank set: the k best teams in formula order, at most PER_LINEUP of one hero line-up, then the best of the rest. */
export function rerankSet(scorer: Scorer, k: number): Scored[] {
  const all = scorer.top(Infinity)
  const counts = new Map<string, number>()
  const varied = all.filter((entry) => {
    const lineup = lineupOf(entry.genome)
    const count = counts.get(lineup) ?? 0
    counts.set(lineup, count + 1)
    return count < PER_LINEUP
  }).slice(0, k)
  const taken = new Set(varied.map((entry) => entry.key))
  return [...varied, ...all.filter((entry) => !taken.has(entry.key))].slice(0, k).sort(byValue)
}

export interface Reranked {
  scored: Scored
  stage1: SimScore
  stage2?: SimScore
}

export interface RerankOutcome {
  /** The stage-2 teams by their stage-2 mean, then the rest by their stage-1 mean. */
  ranked: Reranked[]
  stage1Ms: number
  stage2Ms: number
  played: { stage1: boolean; stage2: boolean }
}

export interface SimCache {
  stage1: Map<string, SimScore>
  stage2: Map<string, SimScore>
}

export interface RerankInput {
  top: Scored[]
  goal: Goal
  ctx: EvalContext
  space: SearchSpace
  plans: { stage1: StagePlan; stage2: StagePlan }
  /** Scores already played, by stage and team key; the re-rank adds the ones it plays. */
  cache: SimCache
  now: () => number
}

/** The score of a team in a stage, played on first use and kept in the cache. */
export function cachedScore(scored: Pick<Scored, 'key' | 'genome'>, stage: 'stage1' | 'stage2', input: Omit<RerankInput, 'top'>): SimScore {
  const known = input.cache[stage].get(scored.key)
  if (known) return known
  const score = simScore(membersOf(scored.genome, input.space), input.goal, input.ctx, input.plans[stage])
  input.cache[stage].set(scored.key, score)
  return score
}

/** A team that clears the farm wave before one that does not; of two that do not, the one closer to clearing. */
const byStanding = (a: Pick<Scored, 'clears' | 'objective'>, b: Pick<Scored, 'clears' | 'objective'>): number =>
  Number(b.clears) - Number(a.clears) || (a.clears ? 0 : b.objective - a.objective)

/** byStanding, then the higher mean; equal means keep the objective's order. */
const byMean = <T extends Reranked>(score: (entry: T) => number) => (a: T, b: T): number =>
  byStanding(a.scored, b.scored) || score(b) - score(a) || byValue(a.scored, b.scored)

/** dps: no stage is played; the objective's order and the formula's values stand. */
function formulaRanking(top: Scored[], finalists: number): RerankOutcome {
  const ranked = [...top].sort(byValue).map((scored, at) => {
    const score = formulaScore(scored.value)
    return at < finalists ? { scored, stage1: score, stage2: score } : { scored, stage1: score }
  })
  return { ranked, stage1Ms: 0, stage2Ms: 0, played: { stage1: false, stage2: false } }
}

export function rerank(input: RerankInput): RerankOutcome {
  if (input.goal === 'dps') return formulaRanking(input.top, input.plans.stage2.candidates)
  const started = input.now()
  const stage1 = input.top.map((scored) => ({ scored, stage1: cachedScore(scored, 'stage1', input) })).sort(byMean((entry) => entry.stage1.yieldLog10))
  const middle = input.now()
  const top = stage1.slice(0, input.plans.stage2.candidates)
  const settled = top.every((entry) => matchesFormula(entry.stage1, entry.scored.value))
  const finalists = top
    .map((entry) => ({ ...entry, stage2: settled ? entry.stage1 : cachedScore(entry.scored, 'stage2', input) }))
    .sort(byMean((entry) => entry.stage2.yieldLog10))
  const ranked = [...finalists, ...stage1.slice(input.plans.stage2.candidates)]
  return { ranked, stage1Ms: middle - started, stage2Ms: input.now() - middle, played: { stage1: true, stage2: !settled } }
}
