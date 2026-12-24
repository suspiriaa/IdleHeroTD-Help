// readAccount: the typed account state read from a decoded save, with the table of fields taken
// from pipeline/upgrade-model.json. The synthetic save in tests/fixtures/mini-save.json holds only
// the fields that table (and the fixed progress, hero and settings fields) read, with made-up values.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { bigDouble, deepFreeze, hiddenInt, obscuredDouble, obscuredInt } from './helpers/save.mjs'

const { readAccount, readVersion, requiredSaveFields } = await loadTsModule('src/lib/save/account.ts')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))
const model = readJson('pipeline', 'upgrade-model.json')
const gameData = readJson('src', 'data', 'game-data.json')
const fixture = readJson('tests', 'fixtures', 'mini-save.json')

const copy = () => structuredClone(fixture)
const HERO_COUNT = gameData.heroes.length

// No NaN anywhere in a state: not as a number, not inside a list or a record.
function assertNoNaN(value, where = 'state') {
  if (typeof value === 'number') assert.ok(!Number.isNaN(value), `NaN at ${where}`)
  else if (value && typeof value === 'object') Object.entries(value).forEach(([key, inner]) => assertNoNaN(inner, `${where}.${key}`))
}
const account = (raw = fixture) => readAccount(raw, model, gameData)
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)

const missingFieldsOf = (raw) => {
  try {
    account(raw)
  } catch (error) {
    assert.equal(error.name, 'SaveFieldError')
    assert.equal(error.code, 'missing-fields')
    return error
  }
  return assert.fail('expected a SaveFieldError')
}

test('readAccount maps progress, enemy, settings and time fields', () => {
  const state = account()
  assert.equal(state.version, '17.1')
  assert.equal(state.isOldVersion, false)
  assert.deepEqual(state.progress, {
    mapIndex: 2, wave: 1234, bestWave: 4567, bestWaveByMap: [100, 200, 300, 400, 500, 600, 700], lastPrestigeWave: 900,
  })
  close(state.enemy.baseHpLog10, 40 + Math.log10(2.5))
  assert.equal(state.enemy.strongClass, 1)
  assert.equal(state.enemy.weakClass, 2)
  assert.deepEqual(state.settings, { gameSpeed: 6, automation: true })
  assert.deepEqual(state.times, { lastPlayed: '2/3/2026 4:05:06 PM' })
})

test('readAccount maps every model saveField', () => {
  const state = account()
  for (const upgrade of model.upgrades) {
    assert.ok(Number.isFinite(state.levels[upgrade.saveField]), `${upgrade.id}: ${upgrade.saveField} has no level`)
    assert.equal(state.levels[upgrade.saveField], fixture[upgrade.saveField], upgrade.saveField)
  }
  for (const input of model.paramInputs.filter((entry) => entry.kind === 'level')) {
    assert.equal(state.levels[input.saveField], fixture[input.saveField], `${input.saveField} is a level input`)
  }
  assert.equal(state.levels.researchDmg1, 10)
  assert.equal(state.levels.techRunesRarity, fixture.techRunesRarity, 'a prerequisite cell level is read too')
  assert.equal(state.levels.supTechDmg1Bonus, fixture.supTechDmg1Bonus, 'a bonus level of an upgrade is read too')
  assert.equal(state.levels.supTechEnemyHpMaxLevel, fixture.supTechEnemyHpMaxLevel)
})

test('currencies carry log10 of the balance, -Infinity for zero', () => {
  const { currencies } = account()
  assert.deepEqual(Object.keys(currencies).sort(), Object.keys(model.currencies).sort())
  close(currencies.gold.log10, 155 + Math.log10(2.5))
  close(currencies.prestigePoints.log10, 63)
  close(currencies.energy.log10, Math.log10(1.5e6))
  close(currencies.gems.log10, Math.log10(1234))
  assert.equal(currencies.tech.log10, -Infinity)
  for (const [id, { log10 }] of Object.entries(currencies)) assert.ok(log10 === -Infinity || Number.isFinite(log10), id)
})

test('currencies read a hidden-only obscured balance with the xor rule', () => {
  const raw = copy()
  raw.resGems = hiddenInt(777)
  close(account(raw).currencies.gems.log10, Math.log10(777))
})

test('rates carry log10 of the stored per-hour values, null when nothing is stored', () => {
  const { rates } = account()
  assert.deepEqual(Object.keys(rates).sort(), ['energy', 'exp', 'gold', 'waves'])
  close(rates.gold.currentLog10, 150 + Math.log10(4))
  close(rates.gold.bestLog10, 152 + Math.log10(6))
  close(rates.energy.currentLog10, 3)
  close(rates.energy.bestLog10, Math.log10(2000))
  assert.equal(rates.exp.currentLog10, null, 'a stored rate of 0 is no rate')
  close(rates.exp.bestLog10, Math.log10(500))
  close(rates.waves.currentLog10, Math.log10(60))
  assert.equal(rates.waves.bestLog10, null, 'waves have no stored best rate')
})

test('active heroes carry class, level and cost; hero ranks are indexed by list position', () => {
  const state = account()
  assert.equal(state.activeHeroes.length, 3)
  const [first, second, third] = state.activeHeroes
  assert.equal(first.heroId, 3)
  assert.equal(first.heroClassIndex, gameData.heroes[3].heroClassIndex)
  assert.equal(second.heroClassIndex, gameData.heroes[14].heroClassIndex)
  assert.equal(third.heroClassIndex, gameData.heroes[29].heroClassIndex)
  assert.equal(first.level, 7013)
  assert.equal(first.freeLevels, 424)
  close(first.levelDpsLog10, 120 + Math.log10(3.5))
  close(first.levelCostLog10, 130 + Math.log10(1.5))
  assert.deepEqual(state.heroRanks, Array.from({ length: HERO_COUNT }, (_, at) => 1000 + 10 * at))
})

test('an active hero that is not in the game data is an explicit error', () => {
  const raw = copy()
  raw.listHeroDataActive = [JSON.stringify({ ...JSON.parse(raw.listHeroDataActive[0]), heroId: 9999 })]
  assert.throws(() => account(raw), (error) => error.code === 'bad-shape' && /9999/.test(error.message))
})

test('a hero entry that is not JSON is an explicit error naming the list', () => {
  const raw = copy()
  raw.listHeroDataActive = ['{broken']
  assert.throws(() => account(raw), (error) => error.code === 'bad-shape' && error.fields[0] === 'listHeroDataActive[0]' && !error.message.includes('broken'))
})

test('flags: every flag input, indexed ones as field[index]', () => {
  const { flags } = account()
  const flagInputs = model.paramInputs.filter((entry) => entry.kind === 'flag')
  assert.ok(flagInputs.length >= 2)
  for (const input of flagInputs) {
    const key = input.index === undefined ? input.saveField : `${input.saveField}[${input.index}]`
    assert.equal(typeof flags[key], 'boolean', key)
  }
  assert.equal(flags['fontColorChallengeCompleted[18]'], true)
  assert.equal(flags.lbIconGems3, false)
  assert.equal(flags.supTechUnlocked, false, 'a gate flag is read too')
})

test('banInputs: rule fields as numbers or booleans, BigDouble as log10, derived rank values', () => {
  const { banInputs } = account()
  for (const [key, value] of Object.entries(banInputs)) assert.ok(['number', 'boolean'].includes(typeof value), key)
  close(banInputs.resGold_big, 155 + Math.log10(2.5))
  assert.equal(banInputs['resGold_big.exponent'], 155)
  close(banInputs.baseEnemyHp_big, 40 + Math.log10(2.5))
  assert.equal(banInputs.statMoneySpent, 0)
  assert.equal(banInputs.statDailyGiftsClaimed, 1)
  assert.equal(banInputs.statMostEnergyHeld, 5e6)
  assert.equal(banInputs.resGems, 1234, 'obscured ints are plain numbers here')
  assert.equal(banInputs.playerLevel, 12)
  assert.equal(banInputs.iapDamage, false)
  assert.equal(banInputs.heroRankSum, 49200, 'rank sum over the prefabs that have cards (the last one has none)')
  assert.equal(banInputs.maxRankBeforeAscension, 1415, 'largest highest rank over all prefabs, the last one included')
  assert.ok(!('killExpFlat' in banInputs) && !('timeScale' in banInputs), 'runtime-only values are not made up')
  assert.ok(!('cellLevel' in banInputs))
})

test('every field of every ban rule is in banInputs', () => {
  const { banInputs } = account()
  const fields = []
  const walk = (condition) => {
    for (const inner of condition.all ?? condition.any ?? []) walk(inner)
    if (condition.and) walk(condition.and)
    if (condition.field) fields.push(condition.field)
  }
  model.banRules.forEach((rule) => walk(rule.condition))
  assert.ok(fields.length > 40)
  for (const field of fields) assert.ok(Object.hasOwn(banInputs, field), field)
})

test('old version flag below 17.1', () => {
  const versionOf = (value) => readVersion({ lastVersionPlayed: value })
  assert.deepEqual(versionOf(17.100000381469727), { version: '17.1', isOldVersion: false })
  assert.deepEqual(versionOf('17.1'), { version: '17.1', isOldVersion: false })
  assert.deepEqual(versionOf(18), { version: '18', isOldVersion: false })
  assert.deepEqual(versionOf(17.020000457763672), { version: '17.02', isOldVersion: true })
  assert.deepEqual(versionOf(17), { version: '17', isOldVersion: true })
  assert.deepEqual(versionOf('17.02'), { version: '17.02', isOldVersion: true })
  assert.deepEqual(versionOf(16.989999771118164), { version: '16.99', isOldVersion: true })
  assert.deepEqual(versionOf(15.04), { version: '15.04', isOldVersion: true })
  assert.deepEqual(versionOf('16.5'), { version: '16.5', isOldVersion: true })
  for (const bad of [undefined, null, 'x', Number.NaN]) assert.throws(() => versionOf(bad))

  const raw = copy()
  raw.lastVersionPlayed = 16.5
  assert.equal(account(raw).isOldVersion, true, 'an old version is a flag, not an error')
})

test('readAccount maps every model saveField; missing field -> explicit error listing the field', () => {
  const raw = copy()
  delete raw.researchDmg1
  delete raw.currGoldPerHour_big
  delete raw.runeEnemyHp
  raw.fontColorChallengeCompleted = raw.fontColorChallengeCompleted.slice(0, 5)
  const error = missingFieldsOf(raw)
  for (const name of ['researchDmg1', 'currGoldPerHour_big', 'runeEnemyHp', 'fontColorChallengeCompleted[18]']) {
    assert.ok(error.fields.includes(name), `${name} not listed`)
    assert.ok(error.message.includes(name), `${name} not in the message`)
  }
  assert.equal(error.fields.length, 4)
  assert.deepEqual(error.fields, [...error.fields].sort())
})

test('a hero entry without a needed field is listed as list[].field', () => {
  const raw = copy()
  const entry = JSON.parse(raw.listHeroDataActive[1])
  delete entry.level
  raw.listHeroDataActive[1] = JSON.stringify(entry)
  const prefab = JSON.parse(raw.listHeroDataPrefabs[2])
  delete prefab.numCards
  raw.listHeroDataPrefabs[2] = JSON.stringify(prefab)
  const error = missingFieldsOf(raw)
  assert.deepEqual(error.fields, ['listHeroDataActive[].level', 'listHeroDataPrefabs[].numCards'])
})

test('fixture contains every field readAccount needs, and only those', () => {
  const required = requiredSaveFields(model)
  assert.ok(required.length > 100)
  assert.deepEqual(required, [...new Set(required)].sort(), 'the list is sorted and has no duplicates')
  const baseName = (name) => name.replace(/\[\d+\]$/, '')
  for (const name of required) {
    const indexed = /^(\w+)\[(\d+)\]$/.exec(name)
    if (indexed) {
      assert.ok(Array.isArray(fixture[indexed[1]]) && fixture[indexed[1]].length > Number(indexed[2]), name)
    } else {
      assert.ok(Object.hasOwn(fixture, name), `fixture lacks ${name}`)
    }
  }
  const allowed = new Set(required.map(baseName))
  const extra = Object.keys(fixture).filter((key) => !allowed.has(key))
  assert.deepEqual(extra, [], 'fixture fields no reader uses')
})

test('removing any single required field is reported by name', () => {
  for (const name of requiredSaveFields(model)) {
    const raw = copy()
    const indexed = /^(\w+)\[(\d+)\]$/.exec(name)
    if (indexed) raw[indexed[1]] = raw[indexed[1]].slice(0, Number(indexed[2]))
    else delete raw[name]
    assert.ok(missingFieldsOf(raw).fields.includes(name), name)
  }
})

test('the required list follows the model: a new upgrade, input or rule adds its field', () => {
  const changed = structuredClone(model)
  changed.upgrades.push({ ...changed.upgrades[0], id: 'research.extra', saveField: 'researchExtraTest', gate: { extra: null } })
  changed.paramInputs.push({ saveField: 'runeExtraTest', kind: 'level', param: 'bhc', perLevel: 0.1 })
  changed.paramInputs.push({ saveField: 'flagListTest', kind: 'flag', index: 3, param: 'bhd', perLevel: 1 })
  changed.banRules.push({ id: 'Extra', condition: { field: 'statExtraTest', gt: 1, il: 'x::y IL_0000' } })
  const required = requiredSaveFields(changed)
  for (const name of ['researchExtraTest', 'runeExtraTest', 'flagListTest[3]', 'statExtraTest']) assert.ok(required.includes(name), name)
  assert.ok(!requiredSaveFields(model).includes('researchExtraTest'))
})

test('the output holds no personal field even when the input still has them', () => {
  const raw = copy()
  raw.playerName = 'FAKE-NAME-VALUE-0003'
  raw.lastDeviceIdentifier = 'FAKE-DEVICE-VALUE-0004'
  raw.banReason = { fakeValue: 'FAKE-REASON-VALUE-0005', fakeValueActive: true, inited: true }
  raw.accCreationDate = { fakeValue: '1/1/2020 1:00:00 AM', fakeValueActive: true, inited: true }
  const text = JSON.stringify(account(raw))
  assert.ok(!text.includes('FAKE-') && !text.includes('2020'))
  for (const field of ['playerName', 'lastDeviceIdentifier', 'banTriggers', 'banReason', 'successfulServerBan', 'accCreationDate']) {
    assert.ok(!text.includes(field), field)
  }
})

test('readAccount does not change its input', () => {
  const frozen = deepFreeze(copy())
  assert.doesNotThrow(() => readAccount(frozen, deepFreeze(structuredClone(model)), deepFreeze(structuredClone(gameData))))
})

test('a field with the wrong shape is an explicit error naming the field', () => {
  const raw = copy()
  raw.resGold_big = 5
  assert.throws(() => account(raw), (error) => error.code === 'bad-shape' && error.fields[0] === 'resGold_big')
  const text = copy()
  text.researchDmg1 = 'FAKE-LEVEL-TEXT'
  assert.throws(() => account(text), (error) => {
    assert.ok(error.code === 'bad-shape' && error.fields[0] === 'researchDmg1')
    assert.ok(!error.message.includes('FAKE-LEVEL-TEXT'), 'the stored text is not echoed')
    return true
  })
})

test('a save with obscured fields in every encoding reads the same state', () => {
  const raw = copy()
  raw.onWaveNum = hiddenInt(1234)
  raw.statHighestWave = obscuredInt(4567)
  raw.resGold_big = bigDouble(2.5, 155)
  assert.deepEqual(account(raw), account())
})

test('every field of the state is free of NaN', () => {
  assertNoNaN(account())
})

test('a negative or non-finite stored value is an explicit error, never NaN', () => {
  const failsOn = (change, field) => {
    const raw = copy()
    change(raw)
    assert.throws(() => account(raw), (error) => {
      assert.equal(error.code, 'bad-shape')
      assert.equal(error.fields[0], field)
      return true
    })
  }
  failsOn((raw) => { raw.resGems = obscuredInt(-5) }, 'resGems')
  failsOn((raw) => { raw.resGold_big = bigDouble(-3, 2) }, 'resGold_big')
  failsOn((raw) => { raw.resGold_big = JSON.parse('{"mantissa":1e999,"exponent":2}') }, 'resGold_big')
  failsOn((raw) => { raw.resGold_big = JSON.parse('{"mantissa":2,"exponent":1e999}') }, 'resGold_big')
  failsOn((raw) => { raw.resEnergy_double = obscuredDouble(-1) }, 'resEnergy_double')
  failsOn((raw) => { raw.resEnergy_double = obscuredDouble(JSON.parse('1e999')) }, 'resEnergy_double')
  failsOn((raw) => { raw.currEnergyPerHour = 'fast' }, 'currEnergyPerHour')
  failsOn((raw) => { raw.currGoldPerHour_big = { mantissa: 'x', exponent: 2 } }, 'currGoldPerHour_big')
  failsOn((raw) => { raw.baseEnemyHp_big = bigDouble(-1, 10) }, 'baseEnemyHp_big')
  failsOn((raw) => { raw.statMostEnergyHeld = JSON.parse('1e999') }, 'statMostEnergyHeld')
  failsOn((raw) => {
    raw.listHeroDataActive = [JSON.stringify({ ...JSON.parse(raw.listHeroDataActive[0]), levelDps_big: bigDouble(-2, 5) })]
  }, 'listHeroDataActive[0].levelDps_big')
})

test('a negative or non-finite stored rate is no rate; the rest of the account still reads', () => {
  const changes = [
    [(raw) => { raw.currEnergyPerHour = -5 }, 'energy', 'currentLog10'],
    [(raw) => { raw.currEnergyPerHour = JSON.parse('1e999') }, 'energy', 'currentLog10'],
    [(raw) => { raw.currEnergyPerHour = obscuredDouble(JSON.parse('-1e999')) }, 'energy', 'currentLog10'],
    [(raw) => { raw.bestEnergyPerHour = obscuredDouble(-2) }, 'energy', 'bestLog10'],
    [(raw) => { raw.currGoldPerHour_big = bigDouble(-4, 150) }, 'gold', 'currentLog10'],
    [(raw) => { raw.currGoldPerHour_big = JSON.parse('{"mantissa":4,"exponent":1e999}') }, 'gold', 'currentLog10'],
    [(raw) => { raw.currWavesPerHour = hiddenInt(-60) }, 'waves', 'currentLog10'],
    [(raw) => { raw.currWavesPerHour = obscuredInt(-60) }, 'waves', 'currentLog10'],
  ]
  for (const [change, rate, key] of changes) {
    const raw = copy()
    change(raw)
    const state = account(raw)
    assert.equal(state.rates[rate][key], null, `${rate}.${key}`)
    assert.deepEqual({ ...state, rates: null }, { ...account(), rates: null })
    assertNoNaN(state)
  }
})

test('zero amounts map to -Infinity and stay out of NaN', () => {
  const raw = copy()
  raw.resGold_big = bigDouble(0, 0)
  raw.resGems = obscuredInt(0)
  raw.baseEnemyHp_big = bigDouble(0, 0)
  const state = account(raw)
  assert.equal(state.currencies.gold.log10, -Infinity)
  assert.equal(state.currencies.gems.log10, -Infinity)
  assert.equal(state.enemy.baseHpLog10, -Infinity)
  assertNoNaN(state)
})

test('the hero join is checked: the prefab list must be as long as the game data', () => {
  for (const count of [HERO_COUNT - 1, HERO_COUNT + 1, 0]) {
    const raw = copy()
    raw.listHeroDataPrefabs = Array.from({ length: count }, (_, at) => fixture.listHeroDataPrefabs[at % HERO_COUNT])
    assert.throws(() => account(raw), (error) => {
      assert.equal(error.code, 'bad-shape')
      assert.deepEqual(error.fields, ['listHeroDataPrefabs'])
      assert.match(error.message, new RegExp(`${count} heroes but the game data lists ${HERO_COUNT}`))
      return true
    })
  }
  assert.equal(account().heroRanks.length, HERO_COUNT)
})

test('an active HeroId outside the game data is an error', () => {
  for (const heroId of [-1, HERO_COUNT, 1.5]) {
    const raw = copy()
    raw.listHeroDataActive = [JSON.stringify({ ...JSON.parse(raw.listHeroDataActive[0]), heroId })]
    assert.throws(() => account(raw), (error) => error.code === 'bad-shape' && error.fields[0] === 'listHeroDataActive[0].heroId')
  }
  const raw = copy()
  raw.listHeroDataActive = [JSON.stringify({ ...JSON.parse(raw.listHeroDataActive[0]), heroId: HERO_COUNT - 1 })]
  assert.equal(account(raw).activeHeroes[0].heroClassIndex, gameData.heroes[HERO_COUNT - 1].heroClassIndex)
})

// The join relies on the game data listing heroes in HeroId order. Source: the extracted master data
// carries each hero's heroIdIndex, and build-game-data keeps the order of that list.
const masterFile = path.join(ROOT, 'forensics', 'work', gameData.source.buildGuid, 'master.json')
const LOCAL_MASTER = skipUnless(fs.existsSync(masterFile), 'requires the extracted master data in forensics/work')

test('the game data lists heroes in HeroId order, as the extracted master data numbers them', LOCAL_MASTER, () => {
  const master = JSON.parse(fs.readFileSync(masterFile, 'utf8'))
  assert.equal(master.heroes.length, HERO_COUNT)
  master.heroes.forEach((hero, at) => {
    assert.equal(hero.heroIdIndex, at, `hero #${at} has HeroId ${hero.heroIdIndex}`)
    assert.equal(gameData.heroes[at].id, hero.id, `hero #${at}`)
  })
})
