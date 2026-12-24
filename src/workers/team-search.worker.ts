// The team search off the main thread: each message `{ req, ctxInput }` is answered with
// `{ ok: true, result }` or `{ ok: false, error }` (src/lib/team-search/worker-handler.ts).
import { respondToSearch } from '../lib/team-search/worker-handler'

self.onmessage = (event: MessageEvent<unknown>) => {
  respondToSearch(event.data, (response) => self.postMessage(response))
}
