// The share of the time budget kept for the re-rank and the final evaluations, measured on teams: the
// time a stage-1 run, a stage-2 run and a full evaluation took. Before the local search it is measured on
// the best start; three quarters of the way to that deadline, again on the best three teams of the re-rank
// set as it then stands (the likely finalists). The slowest of their stage-1 runs stands for every stage-1
// run, and the stage-2 run timed on the best of them is scaled by that slowest stage-1 run over its own
// (at most MAX_STAGE2_SCALE), since a team whose waves take longer plays its 40-wave runs longer as well.
// Every run's time is kept with the team (the presets record the runs they play too), and a run already in
// the cache with no time kept is played again, unstored, to be timed: a measure never times the cache.
import { evaluateTeam } from '../team-eval/evaluate'
import type { TeamEvaluation } from '../team-eval/evaluate'
import type { Goal } from '../team-eval/types'
import { cachedScore, simScore, STAGE_1, STAGE_2 } from './rerank'
import type { RerankInput } from './rerank'
import type { Scorer } from './scorer'
import { genomeKey, membersOf } from './space'
import type { Genome } from './space'
import type { ReserveTiming } from './types'

/** The time each run of a team took, by team key. */
export type RunTimes = Map<string, { stage1Ms?: number; stage2Ms?: number; fullMs?: number }>

/** What the reserve reads and keeps: the re-rank's input, the scorer, the full evaluations and the times taken. */
export interface ReserveRun extends Omit<RerankInput, 'top'> {
  scorer: Scorer
  evaluations: Map<string, TeamEvaluation>
  times: RunTimes
}

/**
 * The most the stage-2 time of the lead team is scaled by. The slowest likely finalist's stage-1 run took
 * about twice the lead's in the measured searches, and up to about 2.9 times under machine load; the bound
 * keeps one odd timing from swelling the reserve past the budget.
 */
export const MAX_STAGE2_SCALE = 3

/**
 * What the re-rank and the final evaluations still take, by the times measured: stage 1 of the other
 * seven of the set (a team measured is nearly always in it and keeps its runs), stage 2 of the three
 * finalists and the full evaluation of all eight (a team measured is often not a finalist in the end).
 * dps plays no stage. Stage 2 is kept even when the measured team's stage-1 runs gave the closed form
 * (the re-rank skips stage 2 only when its three finalists all do): near the wall the measured team may
 * earn nothing while the teams the walk finds after it earn. Measured on the page (Barren Desert exp at
 * rank 1500, waves 13300 to 13305, the 4 s fast search from the change to the answer), leaving stage 2 out
 * there takes 4.9 to 6.5 s (median 5.4), keeping it 2.7 to 3.1 s; the walk then gets almost no time
 * there, and the deep search finds the teams that pass.
 */
export function reserveMs(goal: Goal, pieces: Pick<ReserveTiming, 'stage1Ms' | 'stage2Ms' | 'fullMs'>): number {
  const stage1Runs = goal === 'dps' ? 0 : STAGE_1.candidates - 1
  const stage2Runs = goal === 'dps' ? 0 : STAGE_2.candidates
  return stage1Runs * pieces.stage1Ms + stage2Runs * pieces.stage2Ms + STAGE_1.candidates * pieces.fullMs
}

/** The full evaluation of a team of the space (yield with its info lines, active synergies, factors), kept by key. */
export function fullEvaluation(run: ReserveRun, genome: Genome): TeamEvaluation {
  const key = genomeKey(genome)
  let evaluation = run.evaluations.get(key)
  if (!evaluation) {
    evaluation = evaluateTeam(membersOf(genome, run.space), run.goal, run.ctx)
    run.evaluations.set(key, evaluation)
  }
  return evaluation
}

/** Plays a piece of a team: into the caches, or, when it is cached already, again without storing it. */
function play(run: ReserveRun, genome: Genome, piece: 'stage1Ms' | 'stage2Ms' | 'fullMs'): void {
  const key = genomeKey(genome)
  if (piece === 'fullMs') {
    if (run.evaluations.has(key)) evaluateTeam(membersOf(genome, run.space), run.goal, run.ctx)
    else fullEvaluation(run, genome)
    return
  }
  const stage = piece === 'stage1Ms' ? 'stage1' : 'stage2'
  if (run.cache[stage].has(key)) simScore(membersOf(genome, run.space), run.goal, run.ctx, run.plans[stage])
  else cachedScore({ key, genome }, stage, run)
}

/** The time a piece of a team took: the kept time, else timed now and kept. */
function timeOf(run: ReserveRun, genome: Genome, piece: 'stage1Ms' | 'stage2Ms' | 'fullMs'): number {
  const key = genomeKey(genome)
  const known = run.times.get(key)?.[piece]
  if (known !== undefined) return known
  const started = run.now()
  play(run, genome, piece)
  const ms = run.now() - started
  run.times.set(key, { ...run.times.get(key), [piece]: ms })
  return ms
}

/** The slowest stage-1 time over the lead's, from 1 to MAX_STAGE2_SCALE. */
const stage2Scale = (slowest: number, lead: number): number => (lead > 0 ? Math.min(MAX_STAGE2_SCALE, Math.max(1, slowest / lead)) : MAX_STAGE2_SCALE)

/** Plays and times on the teams (the best first) the stages the re-rank will play for the goal, and a full evaluation. */
export function measureReserve(run: ReserveRun, teams: ReadonlyArray<Genome>, measuredOn: ReserveTiming['measuredOn']): ReserveTiming {
  const [lead] = teams
  if (run.goal === 'dps') {
    const fullMs = timeOf(run, lead, 'fullMs')
    return { stage1Ms: 0, stage2Ms: 0, fullMs, ms: reserveMs(run.goal, { stage1Ms: 0, stage2Ms: 0, fullMs }), teams: teams.length, measuredOn }
  }
  const stage1Times = teams.map((genome) => timeOf(run, genome, 'stage1Ms'))
  const stage1Ms = Math.max(...stage1Times)
  const stage2Ms = timeOf(run, lead, 'stage2Ms') * stage2Scale(stage1Ms, stage1Times[0])
  const fullMs = timeOf(run, lead, 'fullMs')
  return { stage1Ms, stage2Ms, fullMs, ms: reserveMs(run.goal, { stage1Ms, stage2Ms, fullMs }), teams: teams.length, measuredOn }
}
