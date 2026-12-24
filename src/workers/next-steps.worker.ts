// The "what to do now" steps off the main thread: each message (src/lib/next-steps/worker-handler.ts) is
// answered with `{ ok: true, result }` (the team, its steps and their gains for one goal) or `{ ok: false, error }`.
import { respondToNextSteps } from '../lib/next-steps/worker-handler'

self.onmessage = (event: MessageEvent<unknown>) => {
  respondToNextSteps(event.data, (response) => self.postMessage(response))
}
