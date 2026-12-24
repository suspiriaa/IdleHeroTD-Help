// The search for the best team of a map for a goal: a seeded local search (anneal.ts) over the closed
// form of the team evaluator, from the starting points of seeds.ts, then the two-stage simulation
// re-rank of its best teams (rerank.ts). The time budget covers the whole call, read on the caller's
// clock (performance.now unless given):
// - the presets come first (presets.ts), timed as they are played;
// - before the local search the best start is played in the stages the re-rank will play for its goal
//   and evaluated in full (reserve.ts; its scores kept, should it reach the re-rank), and the local
//   search stops early enough to leave the rest of the re-rank and the final evaluations what those
//   runs took;
// - three quarters of the way to that deadline, the same is measured on the best three teams of the
//   re-rank set as it then stands, the likely finalists, and the deadline is set again from them;
// - on a machine too slow for the full re-rank to leave the walk WALK_SHARE of the budget, the re-rank
//   takes fewer teams (rerank.ts RERANK_TIERS, reserve.ts pickTier), and at the second measure it takes
//   fewer again when its reserve no longer fits in the time left. A search stopped by maxEvaluations keeps
//   the full re-rank, so its result follows from the request and the context alone.
import { teamResult } from '../team-eval/evaluate'
import { LOG10_ZERO } from '../team-eval/log10'
import type { EvalContext } from '../team-eval/types'
import { createRng } from '../team-sim/rng'
import { anneal } from './anneal'
import type { AnnealOutcome } from './anneal'
import { noHeroesResult } from './empty'
import { moveTables } from './moves'
import { comparePresets } from './presets'
import { RERANK_TIERS, rerank, rerankSet, STAGE_1, STAGE_2, stagePlan } from './rerank'
import type { Reranked, RerankInput, RerankOutcome, RerankTier } from './rerank'
import { fullEvaluation, measureReserve, pickTier, reserveMs } from './reserve'
import type { ReserveRun } from './reserve'
import { createScorer } from './scorer'
import { analyseGoal, analysisBase, baseStarts, rankedStarts, walkStarts } from './seeds'
import type { Start } from './seeds'
import { buildSpace, membersOf, spaceHeroes } from './space'
import type { BestTeam, Candidate, ComparedEntry, NoRecommendationReason, ReserveTiming, SearchOptions, SearchRequest, SearchResult, SimScore, StartPoint } from './types'
import { checkRequest, presetProblems, priorProblems } from './validate'

export { reserveMs } from './reserve'

/** With maxEvaluations, the local search also stops after this many moves per evaluation (moves onto scored teams cost no evaluation). */
const ITERATIONS_PER_EVALUATION = 20
/** The smallest budget kept to: the starts, the goal analysis and the re-rank take about this long on a desktop. */
export const MIN_TIME_BUDGET_MS = 2500
/**
 * Where between the start of the local search and its first deadline the reserve is measured again: late
 * enough that the re-rank set is close to the final one (the teams found later play longer), early enough
 * that the measure itself fits. At 5 s on Barren Desert exp, 0.5 ran 15 % over the budget, 0.75 ended
 * within it, 0.9 ran 3-5 % over.
 */
const REVISE_AT = 0.75
/**
 * The share of the budget the walk keeps before the re-rank takes fewer teams. With the search's clock run
 * three times fast (a machine three times slower, as a loaded laptop can be), the full re-rank left the
 * walk next to nothing: Island Hideout energy (rank 250, level 2500, wave 1000) made 131 evaluations
 * (formula 1.84), Barren Desert exp (rank 1500, level 6000, wave 12800) 111 (stage-2 mean 1.40, no team
 * passing the farm wave) and took 6.3 s of 4. With this share they made 496 and 297 (2.09; 3.12, passing)
 * and ended within 4.4 s; a share of 0.25 gave 2.06 and 3.12 where this one gave 2.10 and 3.41 in the same
 * side-by-side. At the real clock the two rose from 2.19 to 2.20 and from 3.46 to 3.71 (8 seeds each, a
 * desktop under load, 2026-12-24). A setting of the search, not a value of the game.
 */
export const WALK_SHARE = 0.4

/** Everything one search shares: the request, what the re-rank and the reserve read, and the kept results. */
interface Run extends ReserveRun {
  req: SearchRequest
}

const rerankInput = (run: Run): Omit<RerankInput, 'top'> => ({ goal: run.goal, ctx: run.ctx, space: run.space, plans: run.plans, cache: run.cache, now: run.now })

const spreadOf = (score: SimScore): number => score.rangeLog10[1] - score.rangeLog10[0]

function candidateOf(run: Run, entry: Reranked): Candidate {
  const evaluation = fullEvaluation(run, entry.scored.genome)
  return entry.stage2 ? { ...evaluation, stage1: entry.stage1, stage2: entry.stage2 } : { ...evaluation, stage1: entry.stage1 }
}

function bestOf(candidate: Candidate): BestTeam {
  const { stage2 } = candidate
  if (!stage2) throw new Error('the best team has no stage-2 score')
  return { ...candidate, stage2, simYieldLog10: stage2.yieldLog10, simSpreadLog10: spreadOf(stage2) }
}

function startPoints(run: Run, starts: ReadonlyArray<Start>): StartPoint[] {
  return starts.map((start) => ({ label: start.label, source: start.source, members: membersOf(start.genome, run.space), yieldLog10: run.scorer.score(start.genome) }))
}

interface Walked {
  starts: Start[]
  outcome: AnnealOutcome
  reserve: ReserveTiming
  /** The re-rank size the walk left time for. */
  tier: Readonly<RerankTier>
}

/**
 * The starting points, the goal analysis between the base starts and the goal cores, and the local search,
 * with the re-rank size it leaves time for (the full one with maxEvaluations).
 */
function walk(run: Run, started: number, budgetMs: number, readable: ReadonlyArray<boolean>): Walked {
  const { req, ctx, space, scorer } = run
  const priorReadable = priorProblems(req, ctx).map((problem) => problem === null)
  const base = baseStarts(req, ctx, space, readable, priorReadable)
  const analysis = analyseGoal(req.goal, ctx, space, scorer, analysisBase(base, scorer, space))
  const starts = walkStarts(base, space, analysis, scorer)
  const ranked = rankedStarts(starts, scorer)
  const timed = req.maxEvaluations === undefined
  let tier = RERANK_TIERS[0]
  let reserve = measureReserve(run, [ranked[0]], 'start')
  if (timed) {
    tier = pickTier(run.goal, reserve, started + budgetMs - run.now(), WALK_SHARE * budgetMs)
    reserve = { ...reserve, ms: reserveMs(run.goal, reserve, tier), tier }
  }
  const deadline = started + budgetMs - reserve.ms
  const revise = (): number => {
    const likely = rerankSet(scorer, tier.stage1).slice(0, Math.min(STAGE_2.candidates, tier.stage1)).map((entry) => entry.genome)
    reserve = measureReserve(run, likely, 'best', tier)
    if (timed) {
      tier = pickTier(run.goal, reserve, started + budgetMs - run.now(), 0, tier)
      reserve = { ...reserve, ms: reserveMs(run.goal, reserve, tier), tier }
    }
    return started + budgetMs - reserve.ms
  }
  const annealFrom = run.now()
  const reviseAt = annealFrom + REVISE_AT * (deadline - annealFrom)
  const maxEvaluations = req.maxEvaluations ?? Infinity
  const outcome = anneal(ranked, scorer, moveTables(ctx, space, analysis), createRng(req.seed), {
    maxEvaluations, maxIterations: ITERATIONS_PER_EVALUATION * maxEvaluations, deadline, now: run.now, revise: { at: reviseAt, deadline: revise },
  })
  return { starts, outcome, reserve, tier }
}

/**
 * Why the best team is no recommendation, or null when it yields something: its aggregates overflow; its
 * heroes are at level 0 in the account (a save without a run) or deal no damage; or it does not pass the
 * farm wave.
 */
function reasonOf(run: Run, best: BestTeam): NoRecommendationReason | null {
  if (best.yield.valueLog10 > LOG10_ZERO) return null
  if (best.yield.overflow) return 'overflow'
  if (best.members.every((member) => run.ctx.account.heroes[member.heroId].level === 0)) return 'noYield'
  const damage = run.goal === 'dps' ? best.yield.valueLog10 : teamResult(best.members, 'dps', run.ctx, { info: false }).yield.valueLog10
  return damage <= LOG10_ZERO || best.yield.clears ? 'noYield' : 'noClear'
}

function resultOf(run: Run, walked: Walked, reranked: RerankOutcome, compared: ComparedEntry[]): Omit<SearchResult, 'stats'> {
  const [first, ...rest] = reranked.ranked.map((entry) => candidateOf(run, entry))
  const best = bestOf(first)
  const reason = reasonOf(run, best)
  return {
    best,
    noRecommendation: reason !== null,
    noRecommendationReason: reason,
    noClear: !best.yield.clears,
    runnersUp: rest,
    compared,
    starts: startPoints(run, walked.starts),
    rerank: {
      stage1: { ...run.plans.stage1, candidates: walked.tier.stage1, played: reranked.played.stage1 },
      stage2: { ...run.plans.stage2, candidates: walked.tier.stage2, played: reranked.played.stage2 },
    },
  }
}

/**
 * The best team of the context's map for the request's goal.
 * @param options the clock (default performance.now)
 * With ownedOnly and an account that owns no hero, the answer is that reason (noHeroes), not a search.
 * @throws TypeError or RangeError for a request that is not valid, or a context whose account has no hero
 *   of the game data at all
 */
export function searchTeam(req: SearchRequest, ctx: EvalContext, options: SearchOptions = {}): SearchResult {
  const now = options.now ?? (() => performance.now())
  const started = now()
  checkRequest(req, ctx)
  const budgetMs = Math.max(req.timeBudgetMs, MIN_TIME_BUDGET_MS)
  if (req.ownedOnly && spaceHeroes(ctx, true).length === 0) return noHeroesResult(req, budgetMs, now() - started)
  const space = buildSpace(ctx, req.ownedOnly)
  const problems = presetProblems(req, ctx)
  const run: Run = {
    req, goal: req.goal, ctx, space, now, scorer: createScorer(req.goal, ctx, space, now), cache: { stage1: new Map(), stage2: new Map() }, evaluations: new Map(), times: new Map(),
    plans: { stage1: stagePlan(STAGE_1, req.seed, 1), stage2: stagePlan(STAGE_2, req.seed, 2) },
  }
  const presets = comparePresets({ ...rerankInput(run), req, problems, times: run.times })
  const walked = walk(run, started, budgetMs, problems.map((problem) => problem === null))
  const searchMs = now() - started - presets.stage1Ms - presets.stage2Ms
  const { tier } = walked
  const plans = { stage1: { ...run.plans.stage1, candidates: tier.stage1 }, stage2: { ...run.plans.stage2, candidates: tier.stage2 } }
  const reranked = rerank({ top: rerankSet(run.scorer, tier.stage1), ...rerankInput(run), plans })
  const result = resultOf(run, walked, reranked, presets.compared)
  const { outcome } = walked
  return {
    ...result,
    stats: {
      evaluations: run.scorer.evaluations(),
      iterations: outcome.iterations,
      stoppedBy: outcome.stoppedBy,
      timeBudgetMs: budgetMs,
      budgetClamped: budgetMs > req.timeBudgetMs,
      timings: {
        searchMs, stage1Ms: reranked.stage1Ms + presets.stage1Ms, stage2Ms: reranked.stage2Ms + presets.stage2Ms, totalMs: now() - started,
        msPerEvaluation: run.scorer.elapsedMs() / Math.max(1, run.scorer.evaluations()), reserve: walked.reserve,
      },
    },
  }
}
