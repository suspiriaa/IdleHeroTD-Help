// The search workers the team screen keeps between runs. A new worker compiles the search's code as it runs:
// in Node, the first search of a process did the same work in 2.8 to 2.9 s that later ones did in 2.4 to
// 2.6 s (600 evaluations, a fresh copy of the context each time, as a worker message brings), so a run on
// workers kept from the last one walks further in the same budget, and skips their start. Each message goes
// to an idle worker (a new one when none waits) and is answered once: the worker's reply, or a failure when
// the worker errs, its reply cannot be read, or it could not be made or sent to. A worker that replied waits
// for the next message (at most `maxIdle` wait, each for `idleMs`, then it is ended, so an idle page holds
// no search memory); one that failed is ended. Cancelling a message before its reply ends its worker: a
// search cannot be stopped midway. Ending the pool ends every worker, and the pool stays usable. Pure but
// for the workers and timers it is given.

/** The parts of a Worker the pool uses. */
export type PoolWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>

export interface PoolTimers {
  set: (callback: () => void, ms: number) => number
  clear: (id: number) => void
}

export interface PoolOptions {
  make: () => PoolWorker
  /** Idle workers kept at most; one more that replies is ended. */
  maxIdle: number
  /** How long a worker waits idle before it is ended. */
  idleMs: number
  timers: PoolTimers
}

export type PoolReply = { ok: true; data: unknown } | { ok: false }

export interface WorkerPool {
  /**
   * Posts the message to a worker; `onReply` is called once, possibly at once (a worker that cannot be made
   * or sent to), unless the returned cancel is called first.
   */
  run: (message: unknown, onReply: (reply: PoolReply) => void) => () => void
  idleCount: () => number
  busyCount: () => number
  /** Ends every worker, idle or busy; their replies are not given. */
  dispose: () => void
}

/**
 * How long an idle search worker is kept: a player who changes the settings again within a minute gets
 * warm workers, and a page left open frees them. A setting of this page, not a value of the game.
 */
export const IDLE_WORKER_MS = 60000

interface Idle {
  worker: PoolWorker
  timer: number
}

const detach = (worker: PoolWorker): void => {
  worker.onmessage = null
  worker.onerror = null
  worker.onmessageerror = null
}

export function createWorkerPool(options: PoolOptions): WorkerPool {
  const idle: Idle[] = []
  const busy = new Set<PoolWorker>()

  const end = (worker: PoolWorker): void => {
    detach(worker)
    busy.delete(worker)
    worker.terminate()
  }

  const release = (worker: PoolWorker): void => {
    detach(worker)
    busy.delete(worker)
    if (idle.length >= options.maxIdle) {
      worker.terminate()
      return
    }
    const entry: Idle = { worker, timer: 0 }
    entry.timer = options.timers.set(() => {
      const at = idle.indexOf(entry)
      if (at >= 0) idle.splice(at, 1)
      worker.terminate()
    }, options.idleMs)
    idle.push(entry)
  }

  // The worker that waited least long first: its code is the warmest.
  const take = (): PoolWorker => {
    const entry = idle.pop()
    if (!entry) return options.make()
    options.timers.clear(entry.timer)
    return entry.worker
  }

  const run = (message: unknown, onReply: (reply: PoolReply) => void): (() => void) => {
    let worker: PoolWorker
    try {
      worker = take()
    } catch {
      onReply({ ok: false })
      return () => {}
    }
    let settled = false
    const settle = (reply: PoolReply, keep: boolean): void => {
      if (settled) return
      settled = true
      if (keep) release(worker)
      else end(worker)
      onReply(reply)
    }
    busy.add(worker)
    worker.onmessage = (event: MessageEvent<unknown>) => settle({ ok: true, data: event.data }, true)
    worker.onerror = () => settle({ ok: false }, false)
    worker.onmessageerror = () => settle({ ok: false }, false)
    try {
      worker.postMessage(message)
    } catch {
      settle({ ok: false }, false)
    }
    return () => {
      if (settled) return
      settled = true
      end(worker)
    }
  }

  const dispose = (): void => {
    for (const entry of idle.splice(0)) {
      options.timers.clear(entry.timer)
      entry.worker.terminate()
    }
    for (const worker of [...busy]) end(worker)
  }

  return { run, idleCount: () => idle.length, busyCount: () => busy.size, dispose }
}
