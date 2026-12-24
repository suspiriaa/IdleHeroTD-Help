// The answer of a search that has no hero to search with: an account that owns none, with ownedOnly. The
// best team is empty and yields nothing, nothing is compared, and the reason (noHeroes) is the one the
// screen shows; no stage is played.
import type { GoalYield } from '../team-eval/goals'
import { LOG10_ZERO } from '../team-eval/log10'
import { formulaScore, RERANK_TIERS, stagePlan, STAGE_1, STAGE_2 } from './rerank'
import type { SearchRequest, SearchResult } from './types'

/** @param elapsedMs the time the call took before it answered */
export function noHeroesResult(req: SearchRequest, budgetMs: number, elapsedMs: number): SearchResult {
  const none: GoalYield = { goal: req.goal, valueLog10: LOG10_ZERO, clears: false, clearRatioLog10: LOG10_ZERO, perHero: [], info: [] }
  const score = formulaScore(LOG10_ZERO)
  return {
    best: { members: [], goal: req.goal, yield: none, activeSynergies: [], factors: [], stage1: score, stage2: score, simYieldLog10: LOG10_ZERO, simSpreadLog10: 0 },
    noRecommendation: true,
    noRecommendationReason: 'noHeroes',
    noClear: true,
    runnersUp: [],
    compared: [],
    starts: [],
    rerank: { stage1: { ...stagePlan(STAGE_1, req.seed, 1), played: false }, stage2: { ...stagePlan(STAGE_2, req.seed, 2), played: false } },
    stats: {
      evaluations: 0,
      iterations: 0,
      stoppedBy: 'evaluations',
      timeBudgetMs: budgetMs,
      budgetClamped: budgetMs > req.timeBudgetMs,
      timings: {
        searchMs: elapsedMs, stage1Ms: 0, stage2Ms: 0, totalMs: elapsedMs, msPerEvaluation: 0,
        reserve: { stage1Ms: 0, stage2Ms: 0, fullMs: 0, ms: 0, teams: 0, measuredOn: 'start', tier: { ...RERANK_TIERS[0] } },
      },
    },
  }
}
