import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { withLoadFallback } = await loadTsModule('src/components/guide-loader.ts')

const Screen = () => null
const Fallback = () => null

test('a chunk that loads gives the screen', async () => {
  const load = withLoadFallback(() => Promise.resolve(Screen), Fallback)
  assert.equal((await load()).default, Screen)
})

test('a chunk that cannot be fetched gives the fallback instead of an error React would cache', async () => {
  const load = withLoadFallback(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), Fallback)
  assert.equal((await load()).default, Fallback)
})

test('each call loads again, so a later attempt can still get the screen', async () => {
  let calls = 0
  const load = withLoadFallback(() => {
    calls += 1
    return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(Screen)
  }, Fallback)
  assert.equal((await load()).default, Fallback)
  assert.equal((await load()).default, Screen)
})
