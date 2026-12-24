// Shapes of the team search: the request, the starting points it walks from, the simulated scores of
// the re-rank and the result.
import type { TeamEvaluation } from '../team-eval/evaluate'
import type { EvalContext, EvalMember, Goal } from '../team-eval/types'

export interface SearchRequest {
  goal: Goal
  /** `onMapNum` of the map; it must be the context's map. */
  mapIndex: number
  /** A whole number: the search's random moves and the seeds of both simulation stages follow from it. */
  seed: number
  /**
   * Wall time of the whole call in milliseconds, the simulation re-rank included: the formula search
   * stops early enough to leave the re-rank its measured share of the budget. The starts, the goal
   * analysis and the re-rank take about 2.5 s on a desktop (each preset adds about 0.1–0.3 s), so a
   * smaller budget is raised to MIN_TIME_BUDGET_MS (stats.budgetClamped).
   */
  timeBudgetMs: number
  /**
   * Use only heroes whose rank in the context's account is above 0. A neutral account gives every hero
   * the chosen rank (at least 1), so there it has no effect.
   */
  ownedOnly: boolean
  /**
   * The player's presets: starting points of the search, and compared in `compared`. A member may carry
   * its Skill Support and range settings; a stored level is dropped (the account's levels are used).
   * A preset the context cannot read is left out of both and marked in `compared`.
   */
  extraSeeds?: EvalMember[][]
  /** Names of `extraSeeds` for `compared`, in the same order (default `extra-1`, `extra-2`, …). */
  extraSeedLabels?: string[]
  /**
   * For each of `extraSeeds`, in the same order, whether it uses a targeting setting the model leaves out
   * (team-account PresetRead.otherTargeting): such a preset is still a starting point, but its yield is not
   * one the model can give, so it plays no simulation stage and is never the preset `compared` shows.
   */
  extraSeedOtherTargeting?: boolean[]
  /**
   * Teams an earlier answer found (the screen gives the shown team to the next search of the same goal and
   * map): starting points only, never compared. A team the context cannot read (as a preset would be
   * marked) is left out.
   */
  priorSeeds?: EvalMember[][]
  /**
   * The most formula evaluations of the search (a whole number from 1). With it the result depends on the
   * request and the context only, as long as the time budget does not run out first. The starting points
   * and the goal analysis are always evaluated, so a small value can be passed.
   */
  maxEvaluations?: number
}

/** What a caller may give besides the request; a worker gives none. */
export interface SearchOptions {
  /** The clock, in milliseconds (default performance.now). */
  now?: () => number
}

/** Where a starting point comes from. */
export type StartSource = 'oldEngine' | 'game' | 'extra' | 'prior' | 'goal'

export interface StartPoint {
  label: string
  source: StartSource
  /** The team the search starts from: the source's team on the search space (see `searchSpace`). */
  members: EvalMember[]
  /** Its closed-form yield, log10. */
  yieldLog10: number
}

/**
 * The mean of seeded simulation runs of one team (simulateMean) for the goal. A score with `runs` 0 was
 * not played: it is the closed form's value (the dps goal, whose simulated yield is the closed form's).
 */
export interface SimScore {
  /** log10 of the mean yield over the runs. */
  yieldLog10: number
  /** log10 yield of the lowest and of the highest run. */
  rangeLog10: [number, number]
  runs: number
  waves: number
}

/** A team of the re-rank set with its stage-1 score, and its stage-2 score when it reached stage 2. */
export interface Candidate extends TeamEvaluation {
  stage1: SimScore
  stage2?: SimScore
}

export interface BestTeam extends Candidate {
  stage2: SimScore
  /** The stage-2 mean, log10. */
  simYieldLog10: number
  /** Highest minus lowest stage-2 run, log10: how much one run of 40 waves moves. */
  simSpreadLog10: number
}

export interface ComparedTeam {
  label: string
  /** The closed form of the preset at the account's levels, as every team of the search. */
  evaluation: TeamEvaluation
  /** Its stage 1; the closed form's value (runs 0) for a preset with `otherTargeting`. */
  stage1: SimScore
  /**
   * Only on the best preset by stage 1 among those without `otherTargeting`, the one the comparison shows:
   * stage 2 on the best team's seeds.
   */
  stage2?: SimScore
  /** The preset uses a targeting setting the model leaves out (the request's extraSeedOtherTargeting). */
  otherTargeting?: true
  /** Mean and spread (highest minus lowest run) of its deepest stage: stage 2 when present, else stage 1. */
  simYieldLog10: number
  simSpreadLog10: number
}

/**
 * Why a preset cannot be read: not a team (not a list, or empty), a member without a hero, style and
 * slot (or with a setting out of range), a hero or a style the data lacks, a slot off the map, two
 * members on one slot, more copies of one hero than the game allows (aggregation.json
 * activation.copyCap; `member` is the first copy past it), or, with ownedOnly, more copies of one hero than
 * the account holds its cards (activation.copyCap.cards; `member` is the first copy past them).
 */
export type PresetProblem = 'notATeam' | 'memberShape' | 'unknownHero' | 'unknownStyle' | 'slotOffMap' | 'duplicateSlot' | 'tooManyCopies' | 'overCards'

export interface InvalidPreset {
  label: string
  /** The problem, and the index of the member it is in (null for the preset as a whole). */
  invalid: { reason: PresetProblem; member: number | null }
}

export type ComparedEntry = ComparedTeam | InvalidPreset

/** One stage of the re-rank: how many teams it takes and the runs it plays for each. */
export interface StagePlan {
  candidates: number
  seeds: number[]
  waves: number
  dt: number
  /**
   * False when the stage was not played: for dps (whose simulated yield is the closed form's), and stage 2
   * when every stage-1 run of its teams gave the closed form's value (their stage-2 scores are then the
   * stage-1 ones).
   */
  played: boolean
}

export type StopReason = 'evaluations' | 'time' | 'iterations'

/**
 * The share of the budget kept for the re-rank and the final evaluations: the time one stage-1 run, one
 * stage-2 run (timed by one of its seeds, reserve.ts STAGE2_TIMED_SEEDS) and one full evaluation took on
 * the team they were measured on, and what the rest of the re-rank of its size will take by those times
 * (see reserve.ts reserveMs).
 */
export interface ReserveTiming {
  stage1Ms: number
  stage2Ms: number
  fullMs: number
  ms: number
  /** How many teams the stage-1 times were measured on. */
  teams: number
  /** The best start before the local search, or the best three teams of the re-rank set three quarters of the way to the first deadline. */
  measuredOn: 'start' | 'best'
  /** The re-rank size `ms` is for (rerank.ts RERANK_TIERS), the one the search plays. */
  tier: { stage1: number; stage2: number }
}

export interface SearchStats {
  /** Formula evaluations: the starting points, the goal analysis and the local search. */
  evaluations: number
  /** Moves the local search tried. */
  iterations: number
  stoppedBy: StopReason
  /** The budget the search kept to: the request's, or MIN_TIME_BUDGET_MS when that was smaller. */
  timeBudgetMs: number
  budgetClamped: boolean
  /**
   * searchMs: the starts, the goal analysis, the timed runs and the local search; stage1Ms: stage 1 of the
   * re-rank and of the presets (with the presets' closed forms); stage2Ms: stage 2 of the finalists and
   * of the best preset; totalMs: the whole call, the final evaluations included; msPerEvaluation: the
   * mean time of one formula evaluation, read on the search's clock (performance.now unless a clock is
   * given in the options).
   */
  timings: { searchMs: number; stage1Ms: number; stage2Ms: number; totalMs: number; msPerEvaluation: number; reserve: ReserveTiming }
}

/**
 * Why there is no team to recommend: the account owns no hero (ownedOnly); every team the search scored
 * leaves the game's float range (overflow.ts); the best team's heroes are at level 0 or deal no damage;
 * or it yields nothing because it does not pass the farm wave.
 */
export type NoRecommendationReason = 'noHeroes' | 'overflow' | 'noYield' | 'noClear'

export interface SearchResult {
  /**
   * The stage-2 winner. For `noRecommendationReason` noHeroes it is an empty team (no member) that yields
   * nothing: there is no hero to search with.
   */
  best: BestTeam
  /** True when even the best team yields nothing at the reference wave (LOG10_ZERO): no team to recommend. */
  noRecommendation: boolean
  /** Why there is no team to recommend; null when there is one. */
  noRecommendationReason: NoRecommendationReason | null
  /**
   * No team the search scored passes the farm wave by the offline clear test: the best team does not
   * either (a clearing team ranks above every team that does not); it is the one that comes closest to
   * passing (the clear test's margin), not the one that earns most, and the screen says so.
   */
  noClear: boolean
  /** The rest of the re-rank set: the other stage-2 teams by their stage-2 mean, then the rest by stage 1. */
  runnersUp: Candidate[]
  /** Every extra seed, in order: by the closed form and the simulation, or marked when it cannot be read (none for noHeroes). */
  compared: ComparedEntry[]
  starts: StartPoint[]
  rerank: { stage1: StagePlan; stage2: StagePlan }
  stats: SearchStats
}

/** The context a worker receives: the evaluation context without the map, which the request names. */
export type SearchContextInput = Omit<EvalContext, 'mapIndex'>

export interface SearchMessage {
  req: SearchRequest
  ctxInput: SearchContextInput
}

export type SearchResponse = { ok: true; result: SearchResult } | { ok: false; error: string }
