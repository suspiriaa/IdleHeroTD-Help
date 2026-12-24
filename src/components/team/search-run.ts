// The bookkeeping of the team screen's search runs, apart from the workers: a run starts with a deadline,
// takes one answer per worker, and ends when every worker has answered or at the deadline, where a silent
// worker counts as failed. Answers of an older run change nothing. A start for the settings that already
// run, or that the shown result answers, changes nothing unless forced (the deep search); a start for the
// shown settings while a run for others goes cancels that run, so the shown result (a deep one, say) is
// not replaced by a new run of the same settings. Pure: each event gives the next state, the state given
// is not changed.
import type { SearchMode } from './search-plan'

/** Time a run gets past twice its budget before its silent workers count as failed. */
export const DEADLINE_GRACE_MS = 5000

/** How long a run may take before it ends with the answers it has: twice the budget plus the grace. */
export const deadlineAfter = (budgetMs: number): number => 2 * budgetMs + DEADLINE_GRACE_MS

export type RunAnswer<R> = { ok: true; result: R } | { ok: false }

/** What a run searches for; the same key means the same search. */
export interface RunJob {
  key: string
}

export interface ActiveRun<J extends RunJob, R> {
  id: number
  job: J
  mode: SearchMode
  startedAt: number
  /** The budget asked for, or the one the first answer with a result kept to. */
  budgetMs: number
  deadlineAt: number
  /** One entry per worker, undefined until it answers. */
  answers: ReadonlyArray<RunAnswer<R> | undefined>
}

export interface FinishedRun<J extends RunJob, M> {
  job: J
  mode: SearchMode
  result: M
  /** Workers that answered with a result, out of all the run had. */
  succeeded: number
  total: number
}

export interface RunState<J extends RunJob, R, M> {
  running: ActiveRun<J, R> | null
  shown: FinishedRun<J, M> | null
  /** The last run ended without a result; `shown` (if any) is an older one. */
  failed: boolean
}

export type RunEvent<J extends RunJob, R> =
  | { type: 'start'; id: number; job: J; mode: SearchMode; workers: number; budgetMs: number; now: number; force?: boolean }
  | { type: 'answer'; id: number; at: number; result: R }
  | { type: 'error'; id: number; at: number }
  | { type: 'deadline'; id: number }
  | { type: 'cancel' }

/** How results become one, and the budget an answer kept to. */
export interface RunRules<R, M> {
  merge: (results: R[]) => M
  budgetOf: (result: R) => number
}

export const EMPTY_RUN_STATE: RunState<never, never, never> = { running: null, shown: null, failed: false }

export const answeredCount = (run: Pick<ActiveRun<RunJob, unknown>, 'answers'>): number =>
  run.answers.filter((answer) => answer !== undefined).length

/** The settings already run, or are what the shown result answers (a failed run shows nothing new). */
export function isRepeat(state: RunState<RunJob, unknown, unknown>, key: string): boolean {
  if (state.running) return state.running.job.key === key
  return !state.failed && state.shown?.job.key === key
}

function finish<J extends RunJob, R, M>(state: RunState<J, R, M>, run: ActiveRun<J, R>, rules: RunRules<R, M>): RunState<J, R, M> {
  const results = run.answers.flatMap((answer) => (answer?.ok ? [answer.result] : []))
  const failed: RunState<J, R, M> = { running: null, shown: state.shown, failed: true }
  if (results.length === 0) return failed
  try {
    const result = rules.merge(results)
    return { running: null, shown: { job: run.job, mode: run.mode, result, succeeded: results.length, total: run.answers.length }, failed: false }
  } catch {
    return failed
  }
}

function answer<J extends RunJob, R, M>(state: RunState<J, R, M>, id: number, at: number, given: RunAnswer<R>, rules: RunRules<R, M>): RunState<J, R, M> {
  const run = state.running
  if (!run || run.id !== id || at < 0 || at >= run.answers.length || run.answers[at] !== undefined) return state
  const answers = run.answers.map((entry, index) => (index === at ? given : entry))
  const firstResult = given.ok && !run.answers.some((entry) => entry?.ok)
  const budgetMs = firstResult && given.ok ? rules.budgetOf(given.result) : run.budgetMs
  const next = { ...run, answers, budgetMs }
  if (answeredCount(next) === answers.length) return finish(state, next, rules)
  return { ...state, running: next }
}

/** The settings the shown result answers, while a run for other settings goes. */
const backToShown = (state: RunState<RunJob, unknown, unknown>, key: string): boolean =>
  state.running !== null && state.running.job.key !== key && !state.failed && state.shown?.job.key === key

/** The running run ends without a result; the shown result stays. */
const cancel = <J extends RunJob, R, M>(state: RunState<J, R, M>): RunState<J, R, M> => (state.running ? { ...state, running: null } : state)

function start<J extends RunJob, R, M>(state: RunState<J, R, M>, event: Extract<RunEvent<J, R>, { type: 'start' }>): RunState<J, R, M> {
  if (!event.force && backToShown(state, event.job.key)) return cancel(state)
  if (!event.force && isRepeat(state, event.job.key)) return state
  const running: ActiveRun<J, R> = {
    id: event.id, job: event.job, mode: event.mode, startedAt: event.now, budgetMs: event.budgetMs,
    deadlineAt: event.now + deadlineAfter(event.budgetMs), answers: new Array<RunAnswer<R> | undefined>(Math.max(1, event.workers)).fill(undefined),
  }
  return { ...state, running }
}

/** The state after one event. */
export function stepRun<J extends RunJob, R, M>(state: RunState<J, R, M>, event: RunEvent<J, R>, rules: RunRules<R, M>): RunState<J, R, M> {
  switch (event.type) {
    case 'start':
      return start(state, event)
    case 'answer':
      return answer(state, event.id, event.at, { ok: true, result: event.result }, rules)
    case 'error':
      return answer(state, event.id, event.at, { ok: false }, rules)
    case 'deadline':
      return state.running && state.running.id === event.id ? finish(state, state.running, rules) : state
    case 'cancel':
      return cancel(state)
  }
}
