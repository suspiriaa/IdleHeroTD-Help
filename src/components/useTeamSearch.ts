import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mergeResults } from '../lib/team-search/merge'
import type { SearchContextInput, SearchMessage, SearchRequest, SearchResult } from '../lib/team-search/types'
import { SETTINGS_DEBOUNCE_MS, budgetOf, searchRequests, workerCount } from './team/search-plan'
import type { SearchAsk, SearchMode } from './team/search-plan'
import { EMPTY_RUN_STATE, answeredCount, stepRun } from './team/search-run'
import type { FinishedRun, RunAnswer, RunEvent, RunRules, RunState } from './team/search-run'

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
function answerOf(data: unknown): RunAnswer<SearchResult> {
  const response = data as { ok?: unknown; result?: unknown } | null
  if (response !== null && typeof response === 'object' && response.ok === true && response.result && typeof response.result === 'object') {
    return { ok: true, result: response.result as SearchResult }
  }
  return { ok: false }
}

/**
 * One worker per request, each answering once through `onAnswer` (a failure to start, a worker error or a
 * message that cannot be read is a failed answer); a worker that answered is ended. Stops starting
 * workers once `isLive` turns false.
 */
function spawnWorkers(requests: SearchRequest[], ctxInput: SearchContextInput, onAnswer: (at: number, answer: RunAnswer<SearchResult>) => void, isLive: () => boolean): Worker[] {
  const workers: Worker[] = []
  requests.forEach((req, at) => {
    if (!isLive()) return
    try {
      const worker = new Worker(new URL('../workers/team-search.worker.ts', import.meta.url), { type: 'module' })
      workers[at] = worker
      const done = (answer: RunAnswer<SearchResult>) => {
        worker.terminate()
        onAnswer(at, answer)
      }
      worker.onmessage = (event: MessageEvent<unknown>) => done(answerOf(event.data))
      worker.onerror = () => done({ ok: false })
      worker.onmessageerror = () => done({ ok: false })
      const message: SearchMessage = { req, ctxInput }
      worker.postMessage(message)
    } catch {
      // The message could not be sent (or the worker not made): end it here, its answer is a failure.
      workers[at]?.terminate()
      onAnswer(at, { ok: false })
    }
  })
  return workers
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

/** The workers of the run in progress and its deadline timer. */
interface Live {
  id: number
  workers: Worker[]
  deadline: number
}

/**
 * The team search off the main thread: a few workers side by side, each with the same request and its
 * own seed, merged when all have answered or at the run's deadline (search-run.ts keeps the books).
 * While `active`, a new job starts a fast search once the settings rest (SETTINGS_DEBOUNCE_MS); a job
 * that is already running or shown starts nothing, and the shown job while another runs cancels that run
 * (the shown result stays). The deep search starts on request. A new run ends the
 * workers of the one before; the last finished result stays until a new one arrives.
 */
export function useTeamSearch(job: SearchJob, active: boolean): TeamSearch {
  const [state, setState] = useState<State>(EMPTY_RUN_STATE)
  const [clock, setClock] = useState(now)
  const books = useRef<State>(EMPTY_RUN_STATE)
  const live = useRef<Live | null>(null)
  const debounce = useRef<number | undefined>(undefined)
  const lastId = useRef(0)
  const latestJob = useRef(job)

  const endLive = useCallback(() => {
    if (!live.current) return
    live.current.workers.forEach((worker) => worker.terminate())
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
    lastId.current += 1
    const id = lastId.current
    const count = workerCount(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency)
    const budgetMs = budgetOf(mode)
    const startedAt = now()
    dispatch({ type: 'start', id, job: started, mode, workers: count, budgetMs, now: startedAt, force })
    const run = books.current.running
    if (run?.id !== id) return
    setClock(startedAt)
    const entry: Live = { id, workers: [], deadline: window.setTimeout(() => dispatch({ type: 'deadline', id }), run.deadlineAt - startedAt) }
    live.current = entry
    const onAnswer = (at: number, answer: RunAnswer<SearchResult>) =>
      dispatch(answer.ok ? { type: 'answer', id, at, result: answer.result } : { type: 'error', id, at })
    entry.workers = spawnWorkers(searchRequests({ ...started.ask, mode }, count), started.ctxInput, onAnswer, () => books.current.running?.id === id)
    // Every worker may have failed to start, ending the run while they were being made.
    if (live.current !== entry) entry.workers.forEach((worker) => worker.terminate())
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
