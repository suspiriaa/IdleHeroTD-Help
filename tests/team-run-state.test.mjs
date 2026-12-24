// The bookkeeping of the team screen's search runs: a run starts with a deadline, takes one answer per
// worker, ends when all have answered or at the deadline (silent workers count as failed), ignores answers
// of an older run, and does not restart for the settings it already runs or shows. Synthetic results:
// a result is a number, the merge sums them.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { DEADLINE_GRACE_MS, EMPTY_RUN_STATE, answeredCount, deadlineAfter, isRepeat, stepRun } = await loadTsModule('src/components/team/search-run.ts')

const RULES = { merge: (results) => results.reduce((sum, value) => sum + value, 0), budgetOf: (result) => 1000 + result }
const job = (key) => ({ key })
const start = (id, key, { mode = 'fast', workers = 4, budgetMs = 5000, now = 100, force = false } = {}) =>
  ({ type: 'start', id, job: job(key), mode, workers, budgetMs, now, force })
const run = (state, ...events) => events.reduce((current, event) => stepRun(current, event, RULES), state)

test('a run starts with every answer pending and a deadline of twice the budget plus a grace', () => {
  assert.equal(deadlineAfter(5000), 2 * 5000 + DEADLINE_GRACE_MS)
  assert.equal(DEADLINE_GRACE_MS, 5000)
  const state = run(EMPTY_RUN_STATE, start(1, 'a', { now: 250 }))
  assert.equal(state.running.id, 1)
  assert.equal(state.running.deadlineAt, 250 + deadlineAfter(5000))
  assert.equal(state.running.budgetMs, 5000)
  assert.deepEqual(state.running.answers, [undefined, undefined, undefined, undefined])
  assert.equal(answeredCount(state.running), 0)
  assert.equal(state.shown, null)
})

test('the run ends when every worker has answered, merging the results', () => {
  const state = run(EMPTY_RUN_STATE, start(1, 'a'), ...[0, 1, 2, 3].map((at) => ({ type: 'answer', id: 1, at, result: at + 1 })))
  assert.equal(state.running, null)
  assert.equal(state.failed, false)
  assert.deepEqual(state.shown, { job: job('a'), mode: 'fast', result: 10, succeeded: 4, total: 4 })
})

test('the budget shown follows the first answer with a result', () => {
  const state = run(EMPTY_RUN_STATE, start(1, 'a'), { type: 'answer', id: 1, at: 2, result: 7 })
  assert.equal(state.running.budgetMs, 1007)
  assert.equal(answeredCount(state.running), 1)
  assert.equal(run(state, { type: 'answer', id: 1, at: 0, result: 50 }).running.budgetMs, 1007, 'later answers keep it')
  const afterError = run(EMPTY_RUN_STATE, start(1, 'a'), { type: 'error', id: 1, at: 0 }, { type: 'answer', id: 1, at: 1, result: 9 })
  assert.equal(afterError.running.budgetMs, 1009, 'a failed answer first does not hold it back')
})

test('an answer of an older run is ignored after a new run started', () => {
  const second = run(EMPTY_RUN_STATE, start(1, 'a'), start(2, 'b'))
  const after = run(second, { type: 'answer', id: 1, at: 0, result: 5 }, { type: 'error', id: 1, at: 1 }, { type: 'deadline', id: 1 })
  assert.equal(after, second, 'nothing of the older run changes the state')
  assert.equal(after.running.id, 2)
  assert.equal(answeredCount(after.running), 0)
})

test('a second answer of one worker, or an answer after the run ended, is ignored', () => {
  const once = run(EMPTY_RUN_STATE, start(1, 'a', { workers: 2 }), { type: 'answer', id: 1, at: 0, result: 5 })
  assert.equal(run(once, { type: 'answer', id: 1, at: 0, result: 9 }), once)
  assert.equal(run(once, { type: 'answer', id: 1, at: 7, result: 9 }), once, 'a worker the run does not have')
  const done = run(once, { type: 'answer', id: 1, at: 1, result: 1 })
  assert.equal(run(done, { type: 'answer', id: 1, at: 1, result: 3 }), done)
})

test('1 of 4 answering, then the deadline: the run ends with that answer, the silent ones failed', () => {
  const state = run(EMPTY_RUN_STATE, start(1, 'a'), { type: 'answer', id: 1, at: 0, result: 6 }, { type: 'deadline', id: 1 })
  assert.equal(state.running, null)
  assert.equal(state.failed, false)
  assert.deepEqual(state.shown, { job: job('a'), mode: 'fast', result: 6, succeeded: 1, total: 4 })
})

test('the deadline with no answer at all: failed, and the older result stays', () => {
  const first = run(EMPTY_RUN_STATE, start(1, 'a', { workers: 1 }), { type: 'answer', id: 1, at: 0, result: 2 })
  const state = run(first, start(2, 'b'), { type: 'deadline', id: 2 })
  assert.equal(state.running, null)
  assert.equal(state.failed, true)
  assert.equal(state.shown, first.shown)
})

test('all 4 failing: failed, and the older result stays', () => {
  const first = run(EMPTY_RUN_STATE, start(1, 'a', { workers: 1 }), { type: 'answer', id: 1, at: 0, result: 2 })
  const state = run(first, start(2, 'b'), ...[0, 1, 2, 3].map((at) => ({ type: 'error', id: 2, at })))
  assert.equal(state.running, null)
  assert.equal(state.failed, true)
  assert.equal(state.shown, first.shown)
  const again = run(state, start(3, 'b', { workers: 1 }), { type: 'answer', id: 3, at: 0, result: 4 })
  assert.equal(again.failed, false, 'a later run that answers clears the failure')
})

test('3 of 4 failing: the result of the one that answered, with the count of the others', () => {
  const state = run(EMPTY_RUN_STATE, start(1, 'a'), { type: 'error', id: 1, at: 0 }, { type: 'error', id: 1, at: 1 },
    { type: 'answer', id: 1, at: 2, result: 3 }, { type: 'error', id: 1, at: 3 })
  assert.deepEqual(state.shown, { job: job('a'), mode: 'fast', result: 3, succeeded: 1, total: 4 })
})

test('a merge that fails is a failed run', () => {
  const rules = { ...RULES, merge: () => { throw new RangeError('no') } }
  const state = stepRun(stepRun(EMPTY_RUN_STATE, start(1, 'a', { workers: 1 }), rules), { type: 'answer', id: 1, at: 0, result: 1 }, rules)
  assert.equal(state.failed, true)
  assert.equal(state.shown, null)
})

test('an equal key does not restart: neither the running search nor the shown one', () => {
  const running = run(EMPTY_RUN_STATE, start(1, 'a'))
  assert.equal(run(running, start(2, 'a')), running, 'the same settings while they run')
  assert.equal(isRepeat(running, 'a'), true)
  const shown = run(running, ...[0, 1, 2, 3].map((at) => ({ type: 'answer', id: 1, at, result: 1 })))
  assert.equal(run(shown, start(3, 'a')), shown, 'the same settings as the shown result')
  assert.equal(run(shown, start(3, 'b')).running.id, 3, 'other settings start')
  const deepRunning = run(shown, start(4, 'a', { mode: 'deep', force: true }))
  assert.equal(deepRunning.running.mode, 'deep', 'the deep search runs for the shown settings when asked')
  assert.equal(run(deepRunning, start(5, 'a')), deepRunning, 'a fast start for the same settings leaves the deep one running')
})

test('a failed run does not count as shown: the same settings start again', () => {
  const failed = run(EMPTY_RUN_STATE, start(1, 'a'), { type: 'deadline', id: 1 })
  assert.equal(isRepeat(failed, 'a'), false)
  assert.equal(run(failed, start(2, 'a')).running.id, 2)
})

test('a cancel ends the running run and keeps the shown result', () => {
  const shown = run(EMPTY_RUN_STATE, start(1, 'a', { workers: 1 }), { type: 'answer', id: 1, at: 0, result: 1 })
  const state = run(shown, start(2, 'b'), { type: 'cancel' })
  assert.equal(state.running, null)
  assert.equal(state.shown, shown.shown)
  assert.equal(state.failed, false)
  assert.equal(run(state, { type: 'answer', id: 2, at: 0, result: 1 }), state)
})

test('back to the shown settings while a run for others goes: the run is cancelled and the shown result kept', () => {
  // A deep result for a, then a fast run for b, then back to a before b answers.
  const deep = run(EMPTY_RUN_STATE, start(1, 'a', { mode: 'deep', workers: 1 }), { type: 'answer', id: 1, at: 0, result: 30 })
  const going = run(deep, start(2, 'b'))
  assert.equal(going.running.job.key, 'b')
  const back = run(going, start(3, 'a'))
  assert.equal(back.running, null, 'the run for b is cancelled')
  assert.equal(back.shown, deep.shown, 'the deep result for a stays, no fast run replaces it')
  assert.equal(back.failed, false)
  assert.equal(isRepeat(back, 'a'), true)
  // The deep button still starts a deep run for the shown settings.
  assert.equal(run(going, start(3, 'a', { mode: 'deep', force: true })).running.id, 3)
  // After a failed run the shown result is an older one: the settings start again.
  const failed = run(going, { type: 'deadline', id: 2 })
  assert.equal(run(run(failed, start(4, 'c')), start(5, 'a')).running.id, 5)
})

test('the state given is never changed', () => {
  const state = run(EMPTY_RUN_STATE, start(1, 'a'))
  const before = JSON.stringify(state)
  run(state, { type: 'answer', id: 1, at: 0, result: 1 }, { type: 'deadline', id: 1 })
  assert.equal(JSON.stringify(state), before)
})
