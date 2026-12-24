// The offline clear test at 0 DPS (goals.json damage.clearTest zeroDps, a model choice): the game goes on through
// the waves when 0.1 × teamDps is not above 0 (cf::bbd IL_1005-IL_1011), the model counts the team as not passing.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { models } from './fixtures/team-eval-fixture.mjs'

const { clearTest } = await loadTsModule('src/lib/team-eval/goals.ts')
const { tablesOf } = await loadTsModule('src/lib/team-eval/tables.ts')

test('a team with 0 DPS does not pass the clear test, at any wave HP', () => {
  const tables = tablesOf(models)
  for (const baseHpLog10 of [-300, 0, 1, 300]) {
    const result = clearTest(-Infinity, baseHpLog10, tables)
    assert.equal(result.clears, false, `${baseHpLog10}`)
    assert.ok(Number.isFinite(result.ratioLog10))
  }
  assert.equal(clearTest(5, 3, tables).clears, true)
})
