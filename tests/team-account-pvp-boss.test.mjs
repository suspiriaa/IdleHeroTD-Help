// The Immortal Boss part of a decoded save: the league, the event's modifier, the attempts made and the
// statistics of the last and of the best attempt, read with the field names of goals-pvp-boss.json. A field
// the table names that the save lacks is an error naming it; a value out of shape is an error naming its field.
// Synthetic saves only; the real one is read on machines that keep it, without pinning any of its values.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { loadTeamModels } from './fixtures/team-account-fixture.mjs'

const { readPvpBoss, pvpBossSaveFields } = await loadTsModule('src/lib/team-account/pvp-boss.ts')
const models = loadTeamModels()
const table = models.goalsPvpBoss

const STATS = ['score', 'hits', 'seconds', 'normalCrits', 'superCrits', 'ultraCrits', 'divineCrits']
const obscuredInt = (value, key = 12345) => ({ currentCryptoKey: key, hiddenValue: value ^ key, fakeValue: 0, fakeValueActive: false, inited: true })

/** A save holding the boss fields: league 3, modifier immuneMage, 2 attempts, and statistics that differ field by field. */
function bossSave() {
  const raw = {
    [table.save.league.field]: 3,
    [table.save.modifier.field]: table.enums.modifier.immuneMage,
    [table.save.attempts.field]: 2,
  }
  STATS.forEach((stat, at) => {
    raw[table.save.last.fields[stat]] = stat === 'seconds' ? 41.5 : 1000 + at
    raw[table.save.best.fields[stat]] = stat === 'seconds' ? 87.25 : 2000 + at
  })
  return raw
}

test('the boss part of a save: league, modifier, attempts and both attempts\' statistics', () => {
  const state = readPvpBoss(bossSave(), models)
  assert.equal(state.league, 3)
  assert.equal(state.modifier, table.enums.modifier.immuneMage)
  assert.equal(state.attempts, 2)
  assert.deepEqual(state.last, { score: 1000, hits: 1001, seconds: 41.5, normalCrits: 1003, superCrits: 1004, ultraCrits: 1005, divineCrits: 1006 })
  assert.deepEqual(state.best, { score: 2000, hits: 2001, seconds: 87.25, normalCrits: 2003, superCrits: 2004, ultraCrits: 2005, divineCrits: 2006 })
})

test('a value stored as an Obscured int is read the same', () => {
  const raw = { ...bossSave(), [table.save.league.field]: obscuredInt(4), [table.save.last.fields.hits]: obscuredInt(1001, 777) }
  const state = readPvpBoss(raw, models)
  assert.equal(state.league, 4)
  assert.equal(state.last.hits, 1001)
})

test('the fields read are the ones the table names, and a save that lacks some names them all', () => {
  const names = pvpBossSaveFields(models)
  assert.deepEqual([...names].sort(), Object.keys(bossSave()).sort())
  const raw = bossSave()
  delete raw[table.save.modifier.field]
  delete raw[table.save.best.fields.divineCrits]
  assert.throws(() => readPvpBoss(raw, models), (error) => {
    assert.equal(error.code, 'missing-fields')
    assert.deepEqual(error.fields, [table.save.best.fields.divineCrits, table.save.modifier.field].sort())
    return true
  })
})

test('a league, modifier or count out of shape is an error that names its field and quotes no value', () => {
  const cases = [
    [table.save.league.field, -1],
    [table.save.league.field, 2.5],
    [table.save.modifier.field, 5],
    [table.save.modifier.field, -1],
    [table.save.attempts.field, -3],
    [table.save.last.fields.hits, 1.5],
    [table.save.best.fields.score, -10],
    [table.save.last.fields.seconds, Number.NaN],
    [table.save.league.field, 'Gold'],
  ]
  for (const [field, value] of cases) {
    assert.throws(() => readPvpBoss({ ...bossSave(), [field]: value }, models), (error) => {
      assert.ok(['bad-shape', 'bad-type'].includes(error.code) || error.name === 'SaveFieldError', `${field} = ${value}: ${error.code}`)
      assert.deepEqual(error.fields, [field])
      assert.ok(!String(error.message).includes(String(value)) || typeof value === 'number', 'no save text in the message')
      return true
    })
  }
})

test('an account that never joined an event reads as league 0 with the empty modifier', () => {
  const raw = { ...bossSave(), [table.save.league.field]: 0, [table.save.modifier.field]: table.enums.modifier.empty, [table.save.attempts.field]: 0 }
  const state = readPvpBoss(raw, models)
  assert.deepEqual([state.league, state.modifier, state.attempts], [0, 0, 0])
})

const SAVE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
test('the real save reads, every value in its range', skipUnless(fs.existsSync(SAVE), 'requires the decoded save in forensics/'), () => {
  const state = readPvpBoss(JSON.parse(fs.readFileSync(SAVE, 'utf8')), models)
  assert.ok(Number.isInteger(state.league) && state.league >= 0)
  assert.ok(Object.values(table.enums.modifier).includes(state.modifier))
  for (const attempt of [state.last, state.best]) {
    for (const stat of STATS) assert.ok(Number.isFinite(attempt[stat]) && attempt[stat] >= 0, stat)
    assert.ok(attempt.score <= table.score.cap.value)
  }
})
