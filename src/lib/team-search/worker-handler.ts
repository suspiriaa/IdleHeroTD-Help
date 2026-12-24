// What the search worker does with a message, kept apart from the worker so it can be tested in Node:
// `{ req, ctxInput }` in, `{ ok: true, result }` or `{ ok: false, error }` out, never a throw.
import { searchTeam } from './search'
import type { SearchContextInput, SearchRequest, SearchResponse } from './types'

const CONTEXT_PARTS = ['models', 'gameData', 'mapData', 'account'] as const

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'

function readMessage(data: unknown): { req: SearchRequest; ctxInput: SearchContextInput } {
  if (!isObject(data) || !isObject(data.req) || !isObject(data.ctxInput)) throw new TypeError('the search message needs a req and a ctxInput object')
  const missing = CONTEXT_PARTS.filter((part) => !isObject((data.ctxInput as Record<string, unknown>)[part]))
  if (missing.length > 0) throw new TypeError(`ctxInput lacks ${missing.join(', ')}`)
  return { req: data.req as unknown as SearchRequest, ctxInput: data.ctxInput as unknown as SearchContextInput }
}

/** Runs the search a message asks for; any failure is the response's error. */
export function handleSearchMessage(data: unknown): SearchResponse {
  try {
    const { req, ctxInput } = readMessage(data)
    return { ok: true, result: searchTeam(req, { ...ctxInput, mapIndex: req.mapIndex }) }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

/**
 * Answers a message through `post` (the worker's postMessage). A response the channel cannot carry is
 * answered with an error instead; should even that fail, the channel is gone and nothing can be sent.
 */
export function respondToSearch(data: unknown, post: (response: SearchResponse) => void): void {
  const response = handleSearchMessage(data)
  try {
    post(response)
  } catch (error) {
    try {
      post({ ok: false, error: `the result could not be sent: ${messageOf(error)}` })
    } catch {
      // A plain error object always clones, so this is a closed port: there is no one left to tell.
    }
  }
}
