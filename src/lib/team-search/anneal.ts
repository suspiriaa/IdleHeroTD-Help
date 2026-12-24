// The local search: simulated annealing over the moves, in cycles. Each cycle starts from a team and
// cools from START_TEMPERATURE to END_TEMPERATURE over its evaluations (or four moves per evaluation,
// when most moves land on teams already scored). The first cycles walk out of each starting point in
// turn, SHORT_CYCLE_EVALUATIONS each, so every start is tried. The cycles after them, CYCLE_EVALUATIONS
// each, come in threes: two from the best team so far, which deepen it, and one from the next starting
// point in turn, which keeps other basins in play; a cycle from the best that follows one from the best
// that found nothing better starts from the best kicked by KICK_MOVES moves taken whatever they cost. The
// plant move's share falls to nothing over the first PLANT_CYCLES of these cycles: it brings in whole
// synergies early, and costs depth later. A worse team is taken with probability exp(Δ / temperature), Δ
// the change of the objective. The schedule counts evaluations, not time, so the walk depends only on
// the seed; the limits are checked between whole moves, against the clock the limits give, and the
// deadline may be set again once, when the clock first reaches `revise.at`. The walk follows the scorer's
// objective (scorer.ts): the yield of a team that clears the farm wave; below every such team, the clear
// test's margin of one that does not, so among those the walk climbs toward clearing; a team with no valid
// yield below both. A move out of the clearing teams is therefore never taken while a cycle walks among them.
import type { Rng } from '../team-sim/rng'
import { PLANT_SHARE, propose } from './moves'
import type { MoveTables } from './moves'
import type { Scorer } from './scorer'
import type { Genome } from './space'
import type { StopReason } from './types'

/** log10 units: a move that loses 0.03 log10 (7 %) is taken one time in e at the start of a cycle. */
const START_TEMPERATURE = 0.03
const END_TEMPERATURE = 0.0005
/**
 * The short first cycles: at 700 evaluations on the three reference cases (seeds 11-14), 25 gave exp 6.75,
 * gold 23.26 and dps 145.04 (log10 means), against 5.78, 23.25 and 145.05 for 50, and 6.45, 18.06 and
 * 143.14 for alternating the best with the starts throughout.
 */
export const SHORT_CYCLE_EVALUATIONS = 25
export const CYCLE_EVALUATIONS = 250
/** Of every LONG_PERIOD long cycles, the last starts from the next starting point, the others from the best. */
export const LONG_PERIOD = 3
/**
 * Long cycles over which the plant share falls from PLANT_SHARE to nothing. With the period of three, the
 * kick and this fall, the formula best over the reference cases (neutral account, seeds 11-18 at 6800 /
 * 7000 / 15000 evaluations, 11-22 at 1000 / 600 / 2000) was exp 7.331 and 6.781, gold 26.275 and 22.305,
 * dps 149.967 and 148.303. Keeping the plant share throughout gave gold 24.984 at depth; alternating the
 * best with the starts every other cycle, exp 7.154 at depth; restarting only from the best (kicked when
 * stalled), gold 25.677 at depth, one seed held in a basin for 5000 evaluations.
 */
export const PLANT_CYCLES = 8
/**
 * Moves of a kick. At 3000 evaluations on the three reference cases (seeds 11-14), a cycle from the best
 * kicked by two moves after a stalled one gave exp 7.20, gold 24.94 and dps 149.27 (log10 means), against
 * 7.11, 24.76 and 149.14 for a cycle from the next start, and 7.16, 25.19 and 149.44 from the best team of
 * another hero line-up.
 */
export const KICK_MOVES = 2
/** A cycle also ends after this many moves per evaluation it may make. */
const MOVES_PER_EVALUATION = 4

export interface AnnealLimits {
  /** Stop once the scorer has made this many evaluations (Infinity for no limit). */
  maxEvaluations: number
  /** Stop after this many moves (Infinity for no limit). */
  maxIterations: number
  /** Stop once the clock reaches it. */
  deadline: number
  now: () => number
  /** Asked once, at the first check at or past `at`: the new deadline. */
  revise?: { at: number; deadline: () => number }
}

export interface AnnealOutcome {
  iterations: number
  stoppedBy: StopReason
}

interface Clock {
  deadline: number
  revised: boolean
}

function stopReason(scorer: Scorer, iterations: number, limits: AnnealLimits, clock: Clock): StopReason | null {
  if (scorer.evaluations() >= limits.maxEvaluations) return 'evaluations'
  if (iterations >= limits.maxIterations) return 'iterations'
  let time = limits.now()
  if (!clock.revised && limits.revise && time >= limits.revise.at) {
    clock.revised = true
    clock.deadline = limits.revise.deadline()
    time = limits.now()
  }
  return time < clock.deadline ? null : 'time'
}

const temperatureAt = (progress: number): number => START_TEMPERATURE * (END_TEMPERATURE / START_TEMPERATURE) ** Math.min(1, progress)

/** Whether a move that changes the objective by `delta` (log10) is taken, at a cycle's progress (0 to 1); a draw only for a worse team. */
export const accepts = (delta: number, progress: number, rng: Rng): boolean => delta >= 0 || rng() < Math.exp(delta / temperatureAt(progress))

/** Where the cycles stand: the cycle number, and whether the last cycle from the best found nothing better since. */
export interface Restarts {
  cycle: number
  bestStalled: boolean
}

/**
 * The team a cycle starts from, the evaluations it may make and whether it starts from the best so far.
 * @param kick a team some moves away from the best, for a cycle from the best after one that stalled
 */
export function cyclePlan(state: Restarts, starts: ReadonlyArray<Genome>, scorer: Scorer, kick: (best: Genome) => Genome): { from: Genome; evaluations: number; fromBest: boolean } {
  if (state.cycle < starts.length) return { from: starts[state.cycle], evaluations: SHORT_CYCLE_EVALUATIONS, fromBest: false }
  const long = state.cycle - starts.length
  if (long % LONG_PERIOD === LONG_PERIOD - 1 && starts.length > 1) {
    return { from: starts[Math.floor(long / LONG_PERIOD) % starts.length], evaluations: CYCLE_EVALUATIONS, fromBest: false }
  }
  const best = scorer.top(1)[0]?.genome ?? starts[0]
  if (state.bestStalled) return { from: kick(best), evaluations: CYCLE_EVALUATIONS, fromBest: false }
  return { from: best, evaluations: CYCLE_EVALUATIONS, fromBest: true }
}

/** The plant share of a cycle: PLANT_SHARE in the short cycles, then falling to nothing over PLANT_CYCLES long ones. */
export const plantShareOf = (cycle: number, starts: number): number =>
  (cycle < starts ? PLANT_SHARE : PLANT_SHARE * Math.max(0, 1 - (cycle - starts) / PLANT_CYCLES))

/** The team after KICK_MOVES moves, each taken whatever it costs. */
export function kicked(genome: Genome, scorer: Scorer, tables: MoveTables, rng: Rng): Genome {
  let current = genome
  for (let move = 0; move < KICK_MOVES; move += 1) current = propose(current, tables, rng, scorer.use(current)) ?? current
  return current
}

const bestValue = (scorer: Scorer): number => scorer.top(1)[0]?.objective ?? -Infinity

/**
 * Anneals from the starts (best first, at least one) until a limit is reached.
 * @returns the moves tried and the limit that stopped the search
 */
export function anneal(starts: ReadonlyArray<Genome>, scorer: Scorer, tables: MoveTables, rng: Rng, limits: AnnealLimits): AnnealOutcome {
  if (starts.length === 0) throw new RangeError('the search has no starting point')
  const clock: Clock = { deadline: limits.deadline, revised: false }
  const restarts: Restarts = { cycle: 0, bestStalled: false }
  let iterations = 0
  for (; ; restarts.cycle += 1) {
    const plan = cyclePlan(restarts, starts, scorer, (best) => kicked(best, scorer, tables, rng))
    const plantShare = plantShareOf(restarts.cycle, starts.length)
    const bestBefore = bestValue(scorer)
    let current = plan.from
    let currentValue = scorer.objective(current)
    const firstEvaluation = scorer.evaluations()
    for (let moves = 0; ; moves += 1) {
      const stop = stopReason(scorer, iterations, limits, clock)
      if (stop) return { iterations, stoppedBy: stop }
      const progress = Math.max((scorer.evaluations() - firstEvaluation) / plan.evaluations, moves / (MOVES_PER_EVALUATION * plan.evaluations))
      if (progress >= 1) break
      iterations += 1
      const next = propose(current, tables, rng, scorer.use(current), plantShare)
      if (!next) continue
      const value = scorer.objective(next)
      if (accepts(value - currentValue, progress, rng)) {
        current = next
        currentValue = value
      }
    }
    const improved = bestValue(scorer) > bestBefore
    if (plan.fromBest) restarts.bestStalled = !improved
    else if (improved) restarts.bestStalled = false
  }
}
