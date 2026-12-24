// How the team screen asks for a search: how many workers, each with its own seed from one base seed,
// the budget of the fast and the deep search, the account the context carries (the save's at the chosen
// farm wave, or a new account at the chosen rank and level), and the saved presets as starting points.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { models, realGameData } from './fixtures/team-eval-fixture.mjs'

const plan = await loadTsModule('src/components/team/search-plan.ts')
const { BASE_SEED, MAX_WORKERS, MODE_BUDGET_MS, budgetOf, contextAccount, patchSettings, presetSeeds, priorTeams, searchRequests, workerCount, workerSeeds } = plan
const { MIN_TIME_BUDGET_MS } = await loadTsModule('src/lib/team-search/search.ts')
const { searchTimeText } = await loadTsModule('src/components/team/team-text.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')

test('one worker per spare core, at least one and at most four', () => {
  assert.equal(MAX_WORKERS, 4)
  assert.equal(workerCount(undefined), 1)
  assert.equal(workerCount(1), 1)
  assert.equal(workerCount(2), 1)
  assert.equal(workerCount(4), 3)
  assert.equal(workerCount(24), 4)
  assert.equal(workerCount(Number.NaN), 1)
})

test('each worker gets its own whole seed, the same ones every time', () => {
  const seeds = workerSeeds(BASE_SEED, 4)
  assert.equal(seeds.length, 4)
  assert.equal(new Set(seeds).size, 4)
  assert.ok(seeds.every((seed) => Number.isInteger(seed)))
  assert.deepEqual(workerSeeds(BASE_SEED, 4), seeds)
  assert.deepEqual(workerSeeds(BASE_SEED, 2), seeds.slice(0, 2))
})

test('the fast search takes 4 s, so its answer lands within 5 s of the change, and the deep one 30 s, both above the smallest budget', () => {
  assert.equal(MODE_BUDGET_MS.fast, 4000)
  assert.equal(MODE_BUDGET_MS.deep, 30000)
  assert.ok(budgetOf('fast') >= MIN_TIME_BUDGET_MS)
  assert.equal(budgetOf('fast'), 4000)
  assert.equal(budgetOf('deep'), 30000)
})

test('the requests differ only by seed and carry the presets with their labels', () => {
  const presets = { seeds: [[{ heroId: 'archer', slot: 0, style: 'balanced', skillSupport: true, rangeSlider: 0.5 }]], labels: ['Preset 2'], unreadable: [], otherTargeting: [] }
  const requests = searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets }, 3)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests.map((req) => req.seed), workerSeeds(BASE_SEED, 3))
  for (const req of requests) {
    assert.deepEqual({ ...req, seed: 0 }, {
      goal: 'exp', mapIndex: 2, seed: 0, timeBudgetMs: 4000, ownedOnly: true, extraSeeds: presets.seeds, extraSeedLabels: presets.labels, extraSeedOtherTargeting: [false],
    })
    assert.equal('now' in req, false)
  }
  const bare = searchRequests({ goal: 'dps', mapIndex: 0, mode: 'deep', ownedOnly: false, presets: null }, 1)[0]
  assert.equal(bare.timeBudgetMs, 30000)
  assert.equal('extraSeeds' in bare, false)
  assert.equal('extraSeedLabels' in bare, false)
  assert.equal('extraSeedOtherTargeting' in bare, false)
})

test('the requests flag each preset that uses a targeting setting the calculation leaves out', () => {
  const seed = [{ heroId: 'archer', slot: 0, style: 'balanced' }]
  const presets = { seeds: [seed, seed, seed], labels: ['Preset 1', 'Preset 3', 'Preset 8'], unreadable: [], otherTargeting: ['Preset 3'] }
  const [req] = searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets }, 1)
  assert.deepEqual(req.extraSeedOtherTargeting, [false, true, false])
})

test('the shown team of the same goal and map is handed to the next search as a start, with its settings', () => {
  const members = [
    { heroId: 'archer', slot: 3, style: 'tycoon', skillSupport: true, rangeSlider: 0.5, extra: 'not carried' },
    { heroId: 'druid', slot: 0, style: 'balanced', skillSupport: false, rangeSlider: 1 },
  ]
  const shown = { ask: { goal: 'exp', mapIndex: 2 }, result: { best: { members } } }
  const team = [{ heroId: 'archer', slot: 3, style: 'tycoon', skillSupport: true, rangeSlider: 0.5 }, { heroId: 'druid', slot: 0, style: 'balanced', skillSupport: false, rangeSlider: 1 }]
  assert.deepEqual(priorTeams(shown, { goal: 'exp', mapIndex: 2 }), [team], 'same goal and map: a new rank, level or farm wave')
  assert.deepEqual(priorTeams(shown, { goal: 'gold', mapIndex: 2 }), [], 'another goal')
  assert.deepEqual(priorTeams(shown, { goal: 'exp', mapIndex: 4 }), [], 'another map')
  assert.deepEqual(priorTeams(null, { goal: 'exp', mapIndex: 2 }), [], 'nothing shown yet')
  assert.deepEqual(priorTeams({ ...shown, result: { best: { members: [] } } }, { goal: 'exp', mapIndex: 2 }), [], 'an empty answer (no hero owned)')
  const [req] = searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets: null }, 1, [team])
  assert.deepEqual(req.priorSeeds, [team])
  const [bare] = searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets: null }, 1, [])
  assert.equal('priorSeeds' in bare, false)
})

test('the saved presets become starting points named by their number, with their settings and without their stored level', () => {
  const ss = (skillSupport, rangeSlider = 1) => ({ skillSupport, rangeSlider })
  const read = {
    presets: [
      { preset: 2, otherTargeting: false, members: [{ heroId: 'archer', style: 'tycoon', slot: 3, level: 4000, ...ss(true) }, { heroId: 'druid', style: 'balanced', slot: 0, level: 12, ...ss(false, 0.83) }] },
      { preset: 7, otherTargeting: true, members: [{ heroId: 'ballista', style: 'industrialist', slot: 1, level: 900, ...ss(false) }] },
    ],
    unreadable: [{ preset: 4, reason: 'unknownHero', member: 3, fields: ['map2Preset4HeroData[3].heroId'] }],
  }
  assert.deepEqual(presetSeeds(read), {
    seeds: [
      [{ heroId: 'archer', style: 'tycoon', slot: 3, ...ss(true) }, { heroId: 'druid', style: 'balanced', slot: 0, ...ss(false, 0.83) }],
      [{ heroId: 'ballista', style: 'industrialist', slot: 1, ...ss(false) }],
    ],
    labels: ['Preset 2', 'Preset 7'],
    unreadable: [{ label: 'Preset 4', invalid: { reason: 'unknownHero', member: 3 } }],
    otherTargeting: ['Preset 7'],
  })
  assert.deepEqual(presetSeeds({ presets: [], unreadable: [] }), { seeds: [], labels: [], unreadable: [], otherTargeting: [] }, 'no preset saved on the map')
  assert.equal(presetSeeds(null), null, "the map's presets could not be read")
})

test('a map whose presets are all unreadable, or that has none saved, asks for no extra seed', () => {
  const none = searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets: presetSeeds({ presets: [], unreadable: [] }) }, 1)[0]
  assert.equal('extraSeeds' in none, false)
  const unread = presetSeeds({ presets: [], unreadable: [{ preset: 1, reason: 'notATeam', member: null, fields: ['map2Preset1HeroData'] }] })
  assert.equal('extraSeeds' in searchRequests({ goal: 'exp', mapIndex: 2, mode: 'fast', ownedOnly: true, presets: unread }, 1)[0], false)
})

test('a new account takes the chosen rank, level and farm wave; the save account only the farm wave', () => {
  const neutral = contextAccount({ save: null, rank: 250, level: 2500, farmWave: 1000 }, models, realGameData)
  assert.deepEqual(neutral, neutralTeamAccount(250, 2500, realGameData, models, 1000))
  const saved = { ...neutralTeamAccount(77, 300, realGameData, models, 40), source: 'save', currentWave: 40, bestWave: 90 }
  const account = contextAccount({ save: saved, rank: 250, level: 2500, farmWave: 1234 }, models, realGameData)
  assert.equal(account.referenceWave, 1234)
  assert.deepEqual({ ...account, referenceWave: 40 }, saved)
  assert.equal(saved.referenceWave, 40, 'the save account is not changed')
})

test('a change that changes nothing keeps the settings object, so no new search is asked for', () => {
  const settings = { goal: 'exp', mapIndex: 2, rank: 250, level: 2500 }
  assert.equal(patchSettings(settings, { goal: 'exp' }), settings)
  assert.equal(patchSettings(settings, { mapIndex: 2, rank: 250 }), settings)
  assert.equal(patchSettings(settings, {}), settings)
  const changed = patchSettings(settings, { mapIndex: 3 })
  assert.notEqual(changed, settings)
  assert.deepEqual(changed, { ...settings, mapIndex: 3 })
  assert.equal(settings.mapIndex, 2, 'the settings given are not changed')
})

test('the search time reads elapsed out of the budget in seconds', () => {
  assert.equal(searchTimeText(2140, 5000, 'en'), '2.1 / 5 s')
  assert.equal(searchTimeText(2140, 5000, 'tr'), '2,1 / 5 sn')
  assert.equal(searchTimeText(31250, 30000, 'en'), '31.3 / 30 s')
  assert.equal(searchTimeText(0, 5000, 'en'), '0.0 / 5 s')
})
