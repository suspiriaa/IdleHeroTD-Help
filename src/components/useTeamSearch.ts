import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mergeResults } from '../lib/team-search/merge'
import type { SearchContextInput, SearchMessage, SearchRequest, SearchResult } from '../lib/team-search/types'
import { MAX_WORKERS, SETTINGS_DEBOUNCE_MS, budgetOf, priorTeams, searchRequests, workerCount } from './team/search-plan'
import type { SearchAsk, SearchMode } from './team/search-plan'
import { EMPTY_RUN_STATE, answeredCount, stepRun } from './team/search-run'
import type { FinishedRun, RunAnswer, RunEvent, RunRules, RunState } from './team/search-run'
import { IDLE_WORKER_MS, createWorkerPool } from './team/worker-pool'
import type { PoolReply, WorkerPool } from './team/worker-pool'

/** What to search: the settings (all but the mode) and the context the workers evaluate in. */
export interface SearchJob {
  /** The same key means the same search: a start for it is skipped while it runs or is shown. */
  key: string
  ask: Omit<SearchAsk, 'mode'>
  /** A save's team part was loaded: its presets (if the map has any) were the extra seeds. */
  withSave: boolean
  ctxInput: SearchContextInput
}

/** A finished search, with the settings it answers. */
export interface ShownResult {
  key: string
  ask: Omit<SearchAsk, 'mode'>
  withSave: boolean
  /** The wave the teams were evaluated at. */
  referenceWave: number
  mode: SearchMode
  result: SearchResult
  /** Workers that could not finish (the result is the merge of the others), out of all of them. */
  failedWorkers: number
  totalWorkers: number
}

export interface RunningSearch {
  key: string
  mode: SearchMode
  /** The budget asked for, or the one the first answer kept to. */
  budgetMs: number
  startedAt: number
  answered: number
  total: number
}

export interface TeamSearch {
  shown: ShownResult | null
  running: RunningSearch | null
  elapsedMs: number
  /** The last search ended without a result; the shown result (if any) is an older one. */
  failed: boolean
  /** Starts the deep search for the current settings. */
  runDeep: () => void
}

type State = RunState<SearchJob, SearchResult, SearchResult>
type Event = RunEvent<SearchJob, SearchResult>

const RULES: RunRules<SearchResult, SearchResult> = { merge: mergeResults, budgetOf: (result) => result.stats.timeBudgetMs }

/** How often the elapsed time of a running search is redrawn. */
const TICK_MS = 200

const now = (): number => performance.now()

// Only the shape is checked: a worker's error message is never read or shown.
function answerOf(reply: PoolReply): RunAnswer<SearchResult> {
  if (!reply.ok) return { ok: false }
  const response = reply.data as { ok?: unknown; result?: unknown } | null
  if (response !== null && typeof response === 'object' && response.ok === true && response.result && typeof response.result === 'object') {
    return { ok: true, result: response.result as SearchResult }
  }
  return { ok: false }
}

const makeSearchWorker = (): Worker => new Worker(new URL('../workers/team-search.worker.ts', import.meta.url), { type: 'module' })

/** The screen's search workers, kept between runs (worker-pool.ts): as many wait as run side by side. */
const searchPool = (): WorkerPool => createWorkerPool({
  make: makeSearchWorker,
  maxIdle: MAX_WORKERS,
  idleMs: IDLE_WORKER_MS,
  timers: { set: (callback, ms) => window.setTimeout(callback, ms), clear: (id) => window.clearTimeout(id) },
})

/**
 * One message per request on the pool's workers, each answering once through `onAnswer` (a failure to start,
 * a worker error or a message that cannot be read is a failed answer). Stops sending once `isLive` turns
 * false. Returns the cancel of each message: it ends the worker of a message not yet answered.
 */
function sendRequests(pool: WorkerPool, requests: SearchRequest[], ctxInput: SearchContextInput, onAnswer: (at: number, answer: RunAnswer<SearchResult>) => void, isLive: () => boolean): Array<() => void> {
  const cancels: Array<() => void> = []
  requests.forEach((req, at) => {
    if (!isLive()) return
    const message: SearchMessage = { req, ctxInput }
    cancels.push(pool.run(message, (reply) => onAnswer(at, answerOf(reply))))
  })
  return cancels
}

function shownOf(finished: FinishedRun<SearchJob, SearchResult> | null): ShownResult | null {
  if (!finished) return null
  const { job, mode, result, succeeded, total } = finished
  return {
    key: job.key, ask: job.ask, withSave: job.withSave, referenceWave: job.ctxInput.account.referenceWave, mode, result,
    failedWorkers: total - succeeded, totalWorkers: total,
  }
}

function runningOf(state: State): RunningSearch | null {
  const run = state.running
  if (!run) return null
  return { key: run.job.key, mode: run.mode, budgetMs: run.budgetMs, startedAt: run.startedAt, answered: answeredCount(run), total: run.answers.length }
}

/** The messages of the run in progress (their cancels) and its deadline timer. */
interface Live {
  id: number
  cancels: Array<() => void>
  deadline: number
}

/**
 * The team search off the main thread: a few workers side by side, each with the same request and its
 * own seed, merged when all have answered or at the run's deadline (search-run.ts keeps the books).
 * While `active`, a new job starts a fast search once the settings rest (SETTINGS_DEBOUNCE_MS); a job
 * that is already running or shown starts nothing, and the shown job while another runs cancels that run
 * (the shown result stays). The deep search starts on request. A new run ends the
 * workers of the one before that have not answered; the workers that answered wait for the next run
 * (worker-pool.ts). The last finished result stays until a new one arrives. A search of the shown result's
 * goal and map starts from its best team too (search-plan.ts priorTeams).
 */
export function useTeamSearch(job: SearchJob, active: boolean): TeamSearch {
  const [state, setState] = useState<State>(EMPTY_RUN_STATE)
  const [clock, setClock] = useState(now)
  const books = useRef<State>(EMPTY_RUN_STATE)
  const live = useRef<Live | null>(null)
  const pool = useRef<WorkerPool | null>(null)
  const debounce = useRef<number | undefined>(undefined)
  const lastId = useRef(0)
  const latestJob = useRef(job)

  const endLive = useCallback(() => {
    if (!live.current) return
    live.current.cancels.forEach((cancel) => cancel())
    window.clearTimeout(live.current.deadline)
    live.current = null
  }, [])

  const dispatch = useCallback((event: Event) => {
    const next = stepRun(books.current, event, RULES)
    if (next === books.current) return
    books.current = next
    // The workers of a run that has ended, or that a new run replaced, are ended with it.
    if (live.current && next.running?.id !== live.current.id) endLive()
    setState(next)
  }, [endLive])

  const start = useCallback((started: SearchJob, mode: SearchMode, force: boolean) => {
    const before = books.current.shown
    const prior = priorTeams(before ? { ask: before.job.ask, result: before.result } : null, started.ask)
    lastId.current += 1
    const id = lastId.current
    const count = workerCount(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency)
    const budgetMs = budgetOf(mode)
    const startedAt = now()
    dispatch({ type: 'start', id, job: started, mode, workers: count, budgetMs, now: startedAt, force })
    const run = books.current.running
    if (run?.id !== id) return
    setClock(startedAt)
    const entry: Live = { id, cancels: [], deadline: window.setTimeout(() => dispatch({ type: 'deadline', id }), run.deadlineAt - startedAt) }
    live.current = entry
    const onAnswer = (at: number, answer: RunAnswer<SearchResult>) =>
      dispatch(answer.ok ? { type: 'answer', id, at, result: answer.result } : { type: 'error', id, at })
    pool.current ??= searchPool()
    entry.cancels = sendRequests(pool.current, searchRequests({ ...started.ask, mode }, count, prior), started.ctxInput, onAnswer, () => books.current.running?.id === id)
    // Every worker may have failed to start, ending the run while they were being made.
    if (live.current !== entry) entry.cancels.forEach((cancel) => cancel())
  }, [dispatch])

  useLayoutEffect(() => {
    latestJob.current = job
  }, [job])

  // A change of the settings starts a fast search once they rest, while the screen is open; a change made
  // while it is hidden runs when it opens.
  useEffect(() => {
    if (!active) return undefined
    debounce.current = window.setTimeout(() => {
      debounce.current = undefined
      start(job, 'fast', false)
    }, SETTINGS_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(debounce.current)
      debounce.current = undefined
    }
  }, [job, active, start])

  useEffect(() => () => {
    window.clearTimeout(debounce.current)
    endLive()
    pool.current?.dispose()
  }, [endLive])

  const isRunning = state.running !== null
  useEffect(() => {
    if (!isRunning) return undefined
    const timer = window.setInterval(() => setClock(now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [isRunning])

  // The deep search replaces a fast one still waiting for the settings to rest.
  const runDeep = useCallback(() => {
    window.clearTimeout(debounce.current)
    debounce.current = undefined
    start(latestJob.current, 'deep', true)
  }, [start])

  const shown = useMemo(() => shownOf(state.shown), [state.shown])
  const running = useMemo(() => runningOf(state), [state])
  return { shown, running, elapsedMs: running ? Math.max(0, clock - running.startedAt) : 0, failed: state.failed, runDeep }
}
