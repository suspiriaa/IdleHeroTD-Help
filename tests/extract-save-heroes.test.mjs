import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildCombatStylePriors, main as priorsMain } from '../scripts/generate-combat-style-priors.mjs'
import { buildHeroesPayload, heroNamesOf, loadSaveReaders, main as heroesMain, styleNamesOf } from '../scripts/extract-save-heroes.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { FAKE_IDENTITY } from './helpers/save.mjs'
import { buildV17HeroSave, fixtureRank } from './fixtures/save-heroes-fixture.mjs'

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'))
const heroIds = heroNamesOf(readJson('src', 'data', 'game-data.json'))
const styles = styleNamesOf(readJson('pipeline', 'team-model', 'styles.json'))
const LOCAL_SAVE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')

const heroIndex = (name) => heroIds.indexOf(name)
const styleEnum = (name) => [...styles].find(([, styleName]) => styleName === name)[0]

async function payloadOf(save) {
  return buildHeroesPayload(save, { readers: await loadSaveReaders(), heroIds, styles })
}

// Two presets on map 0 and one on map 3: arbalest twice as kingSlayer (enum 9, after the unused 8).
const teamSave = () => buildV17HeroSave({
  heroCount: heroIds.length,
  active: [{ heroId: heroIndex('ninja'), combatStyle: styleEnum('attacker'), placementNum: 4 }],
  presets: {
    0: [
      [
        { heroId: heroIndex('arbalest'), combatStyle: styleEnum('kingSlayer'), placementNum: 0 },
        { heroId: heroIndex('druid'), combatStyle: styleEnum('balanced'), placementNum: 1 },
      ],
      [{ heroId: heroIndex('arbalest'), combatStyle: styleEnum('kingSlayer'), placementNum: 3 }],
    ],
    3: [[{ heroId: heroIndex('druid'), combatStyle: styleEnum('magus'), placementNum: 2 }]],
  },
})

test('save:heroes reads hero ranks from listHeroDataPrefabs by index', async () => {
  const payload = await payloadOf(teamSave())

  assert.equal(payload.heroPrefabs.length, heroIds.length)
  payload.heroPrefabs.forEach((hero, at) => {
    assert.equal(hero.heroIndex, at)
    assert.equal(hero.heroId, heroIds[at])
    assert.equal(hero.rank, fixtureRank(at))
  })
  const [arbalest, druid] = payload.presets.map0Preset1HeroData
  assert.deepEqual([arbalest.heroId, arbalest.rank], ['arbalest', fixtureRank(heroIndex('arbalest'))])
  assert.deepEqual([druid.heroId, druid.rank], ['druid', fixtureRank(heroIndex('druid'))])
  assert.equal(payload.activeHeroes[0].rank, fixtureRank(heroIndex('ninja')))
  assert.equal(payload.activeHeroes[0].level, 10)
  assert.deepEqual(payload.presets.map0Preset3HeroData, [])
  assert.equal(payload.meta.saveFormat, 'v17')
  assert.equal(payload.meta.onWaveNum, 4321)
})

test('save:heroes names combat styles by their enum value in the team model', async () => {
  const payload = await payloadOf(teamSave())
  const [arbalest] = payload.presets.map0Preset1HeroData
  assert.deepEqual([arbalest.combatStyle, arbalest.combatStyleIndex], ['kingSlayer', 9])

  const unused = teamSave()
  unused.map0Preset2HeroData = [JSON.stringify({ heroId: 1, placementNum: 0, level: 1, combatStyle: 8 })]
  await assert.rejects(payloadOf(unused), /map0Preset2HeroData\[0\]\.combatStyle.*8/)
})

test('save:heroes refuses an unknown HeroId and a hero list of another length', async () => {
  const unknownHero = teamSave()
  unknownHero.listHeroDataActive = [JSON.stringify({ heroId: heroIds.length, placementNum: 0, level: 1, combatStyle: 0 })]
  await assert.rejects(payloadOf(unknownHero), /listHeroDataActive\[0\]\.heroId/)

  const shortList = teamSave()
  shortList.listHeroDataPrefabs = shortList.listHeroDataPrefabs.slice(1)
  await assert.rejects(payloadOf(shortList), /listHeroDataPrefabs/)
})

test('save:heroes keeps no personal field of the save', async () => {
  const save = { ...teamSave(), playerName: FAKE_IDENTITY.playerName, lastDeviceIdentifier: FAKE_IDENTITY.playerId }
  const text = JSON.stringify(await payloadOf(save))

  assert.ok(!text.includes(FAKE_IDENTITY.playerName))
  assert.ok(!text.includes(FAKE_IDENTITY.playerId))
  assert.ok(!/playerName|lastDeviceIdentifier/.test(text))
})

test('combat style priors are built from the v17 hero list', async () => {
  const priors = buildCombatStylePriors(await payloadOf(teamSave()))

  assert.deepEqual(priors.styles, ['balanced', 'kingSlayer', 'magus'])
  assert.deepEqual(Object.keys(priors.heroPriors), ['arbalest', 'druid'])
  assert.deepEqual(priors.heroPriors.arbalest, {
    overall: { kingSlayer: 2 },
    rankSamples: [{ style: 'kingSlayer', rank: fixtureRank(heroIndex('arbalest')), count: 2 }],
  })
  assert.deepEqual(priors.heroPriors.druid.overall, { balanced: 1, magus: 1 })
})

test('combat style priors refuse a hero list that is not from a v17 save', async () => {
  const payload = await payloadOf(teamSave())
  const legacy = { ...payload, meta: { ...payload.meta, saveFormat: undefined } }
  assert.throws(() => buildCombatStylePriors(legacy), /v17/)
})

test('save:heroes and the priors read only from forensics/ and save:heroes writes only there', async () => {
  const outside = path.join(ROOT, 'package.json')
  assert.equal(await heroesMain(['--in', outside]), 2)
  assert.equal(await heroesMain(['--out', path.join(ROOT, 'src', 'data', 'heroes.json')]), 2)
  assert.equal(await priorsMain(['--in', outside]), 2)
})

test('save:heroes reads the local v17 save', { ...skipUnless(fs.existsSync(LOCAL_SAVE), 'requires forensics/NewUserData.v17.json') }, async () => {
  const save = JSON.parse(fs.readFileSync(LOCAL_SAVE, 'utf8'))
  const payload = await payloadOf(save)

  assert.equal(payload.heroPrefabs.length, heroIds.length)
  const members = Object.values(payload.presets).flat()
  assert.ok(members.length > 0)
  for (const member of members) assert.equal(member.rank, payload.heroPrefabs[member.heroIndex].rank)
})
