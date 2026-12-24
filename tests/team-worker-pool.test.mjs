// The pool of search workers the team screen keeps between runs: a worker that replied is used again (its
// compiled code stays warm), one that failed or was cancelled is ended, at most `maxIdle` wait, each for
// `idleMs`, and ending the pool ends every worker. Fake workers and timers, so every step is driven here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { createWorkerPool, IDLE_WORKER_MS } = await loadTsModule('src/components/team/worker-pool.ts')
const { MAX_WORKERS } = await loadTsModule('src/components/team/search-plan.ts')

/** A worker that records its messages and is answered by the test. */
class FakeWorker {
  constructor(id, { failPost = false } = {}) {
    this.id = id
    this.sent = []
    this.ended = false
    this.failPost = failPost
    this.onmessage = null
    this.onerror = null
    this.onmessageerror = null
  }

  postMessage(message) {
    if (this.failPost) throw new Error('DataCloneError')
    this.sent.push(message)
  }

  terminate() {
    this.ended = true
  }

  reply(data) {
    this.onmessage?.({ data })
  }
}

/** Timers the test fires by hand. */
function fakeTimers() {
  const pending = new Map()
  let next = 1
  return {
    set: (fn, ms) => {
      pending.set(next, { fn, ms })
      return next++
    },
    clear: (id) => pending.delete(id),
    fireAll: () => {
      const due = [...pending.values()]
      pending.clear()
      for (const { fn } of due) fn()
    },
    pending: () => [...pending.values()].map((entry) => entry.ms),
  }
}

function setup(options = {}) {
  const made = []
  const timers = fakeTimers()
  const pool = createWorkerPool({
    make: () => {
      if (options.makeFails) throw new Error('no worker')
      const worker = new FakeWorker(made.length, options.workerOptions?.(made.length))
      made.push(worker)
      return worker
    },
    maxIdle: options.maxIdle ?? 2,
    idleMs: 1000,
    timers,
  })
  const replies = []
  const run = (message) => pool.run(message, (reply) => replies.push({ message, reply }))
  return { pool, made, timers, replies, run }
}

test('a worker that replied is used again for the next message', () => {
  const { pool, made, replies, run } = setup()
  run('a')
  assert.equal(made.length, 1)
  made[0].reply('answer a')
  assert.deepEqual(replies, [{ message: 'a', reply: { ok: true, data: 'answer a' } }])
  assert.equal(made[0].ended, false)
  assert.equal(pool.idleCount(), 1)
  run('b')
  assert.equal(made.length, 1, 'no new worker: the idle one takes the message')
  assert.deepEqual(made[0].sent, ['a', 'b'])
  assert.equal(pool.busyCount(), 1)
})

test('messages side by side each get their own worker, and each replies once', () => {
  const { pool, made, replies, run } = setup({ maxIdle: 4 })
  run('a')
  run('b')
  run('c')
  assert.equal(made.length, 3)
  made[1].reply('B')
  made[1].reply('B again')
  assert.deepEqual(replies.map((entry) => entry.message), ['b'], 'a second message of a released worker is not an answer')
  made[0].reply('A')
  made[2].reply('C')
  assert.deepEqual(replies.map((entry) => entry.reply.data), ['B', 'A', 'C'])
  assert.equal(pool.idleCount(), 3)
})

test('no more than maxIdle workers wait; the others are ended', () => {
  const { pool, made, run } = setup({ maxIdle: 2 })
  for (const message of ['a', 'b', 'c']) run(message)
  for (const worker of made) worker.reply('done')
  assert.equal(pool.idleCount(), 2)
  assert.deepEqual(made.map((worker) => worker.ended), [false, false, true])
})

test('a worker that errs, or whose reply cannot be read, fails its message and is ended', () => {
  const { pool, made, replies, run } = setup()
  run('a')
  run('b')
  made[0].onerror?.({})
  made[1].onmessageerror?.({})
  assert.deepEqual(replies.map((entry) => entry.reply), [{ ok: false }, { ok: false }])
  assert.deepEqual(made.map((worker) => worker.ended), [true, true])
  assert.equal(pool.idleCount(), 0)
  run('c')
  assert.equal(made.length, 3, 'a failed worker is not used again')
})

test('a worker that cannot be made, or that the message cannot be sent to, fails at once', () => {
  const broken = setup({ makeFails: true })
  broken.run('a')
  assert.deepEqual(broken.replies, [{ message: 'a', reply: { ok: false } }])
  assert.equal(broken.pool.busyCount(), 0)
  const unsendable = setup({ workerOptions: (at) => ({ failPost: at === 0 }) })
  unsendable.run('a')
  assert.deepEqual(unsendable.replies, [{ message: 'a', reply: { ok: false } }])
  assert.equal(unsendable.made[0].ended, true)
  assert.equal(unsendable.pool.idleCount() + unsendable.pool.busyCount(), 0)
})

test('cancelling a message before its reply ends its worker and answers nothing; after it, it changes nothing', () => {
  const { pool, made, replies, run } = setup()
  const cancelA = run('a')
  const cancelB = run('b')
  made[1].reply('B')
  cancelA()
  cancelB()
  assert.equal(made[0].ended, true, 'a search cannot be stopped midway: its worker is ended')
  assert.equal(made[1].ended, false, 'a worker that replied stays')
  made[0].reply('late A')
  assert.deepEqual(replies.map((entry) => entry.message), ['b'])
  assert.equal(pool.idleCount(), 1)
  assert.equal(pool.busyCount(), 0)
})

test('an idle worker is ended after idleMs, unless a message takes it first', () => {
  const { pool, made, timers, run } = setup()
  run('a')
  made[0].reply('A')
  assert.deepEqual(timers.pending(), [1000])
  run('b')
  assert.deepEqual(timers.pending(), [], 'taking an idle worker stops its timer')
  made[0].reply('B')
  timers.fireAll()
  assert.equal(made[0].ended, true)
  assert.equal(pool.idleCount(), 0)
  run('c')
  assert.equal(made.length, 2, 'the next message makes a new worker')
})

test('ending the pool ends every worker, waiting or busy, and the pool can be used again', () => {
  const { pool, made, replies, timers, run } = setup()
  run('a')
  run('b')
  made[0].reply('A')
  pool.dispose()
  assert.deepEqual(made.map((worker) => worker.ended), [true, true])
  assert.deepEqual(timers.pending(), [])
  made[1].reply('late B')
  assert.deepEqual(replies.map((entry) => entry.message), ['a'])
  assert.equal(pool.idleCount() + pool.busyCount(), 0)
  run('c')
  assert.equal(made.length, 3)
})

test('the screen keeps as many idle workers as it runs side by side, for a minute', () => {
  assert.equal(IDLE_WORKER_MS, 60000)
  assert.ok(MAX_WORKERS >= 1)
})
