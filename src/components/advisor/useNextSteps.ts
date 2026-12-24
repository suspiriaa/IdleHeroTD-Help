// Runs the "what to do now" measurement in its own worker (src/workers/next-steps.worker.ts), one goal at a
// time, and keeps each goal's answer for the input it was measured on: switching back to a goal measured before
// shows it at once, and a goal whose measurement failed is measured again. A worker that cannot start, sends a
// message that cannot be read or answers nothing within ANSWER_TIMEOUT_MS counts as failed.
import { useEffect, useRef, useState } from 'react'
import { evalGameData, mapData, teamModels } from '../../app-data'
import type { NextStepsMessage, NextStepsResponse, NextStepsResult } from '../../lib/next-steps/worker-handler'
import type { Goal } from '../../lib/team-eval/types'
import type { NextStepsInput } from './next-steps-input'

export type NextStepsState =
  | { kind: 'running' }
  | { kind: 'done'; result: NextStepsResult | null }
  | { kind: 'failed' }

/** The measurement takes a fraction of a second; a worker silent this long is stuck or gone. */
const ANSWER_TIMEOUT_MS = 30_000

function messageOf(input: NextStepsInput, goal: Goal): NextStepsMessage {
  return {
    ctxInput: { models: teamModels, gameData: evalGameData, mapData, account: input.account },
    mapIndex: input.mapIndex,
    goal,
    presets: input.presets,
    defaultPreset: input.defaultPreset,
    activeCopies: input.activeCopies,
    bhy: input.bhy,
  }
}

/** The state of the measurement of `goal` on `input` (null: nothing to measure). */
export function useNextSteps(input: NextStepsInput | null, goal: Goal): NextStepsState | null {
  const answers = useRef(new Map<Goal, NextStepsState>())
  const measured = useRef<NextStepsInput | null>(null)
  const [, setVersion] = useState(0)

  if (measured.current !== input) {
    measured.current = input
    answers.current = new Map()
  }

  useEffect(() => {
    // A goal measured before keeps its answer; a failed one is measured again when its goal is shown again.
    const known = answers.current.get(goal)
    if (!input || (known && known.kind !== 'failed')) return undefined
    const book = answers.current
    const settle = (state: NextStepsState) => {
      book.set(goal, state)
      setVersion((version) => version + 1)
    }
    let worker: Worker
    try {
      worker = new Worker(new URL('../../workers/next-steps.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      settle({ kind: 'failed' })
      return undefined
    }
    settle({ kind: 'running' })
    const finish = (state: NextStepsState) => {
      window.clearTimeout(timer)
      worker.terminate()
      settle(state)
    }
    const timer = window.setTimeout(() => finish({ kind: 'failed' }), ANSWER_TIMEOUT_MS)
    worker.onmessage = (event: MessageEvent<NextStepsResponse>) => finish(event.data.ok ? { kind: 'done', result: event.data.result } : { kind: 'failed' })
    worker.onerror = () => finish({ kind: 'failed' })
    worker.onmessageerror = () => finish({ kind: 'failed' })
    worker.postMessage(messageOf(input, goal))
    return () => {
      // A cancelled measurement is measured again when its goal is shown again.
      window.clearTimeout(timer)
      worker.terminate()
      if (book.get(goal)?.kind === 'running') book.delete(goal)
    }
  }, [input, goal])

  return input ? answers.current.get(goal) ?? { kind: 'running' } : null
}
