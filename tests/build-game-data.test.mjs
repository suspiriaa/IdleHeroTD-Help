// buildGameData turns master.json + amounts.json into the app's game-data.json payload. Amounts
// are taken verbatim; a used cell without an amount is an error (no nearest-slot fill).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MissingAmountError, buildGameData } from '../scripts/pipeline/build-game-data.mjs'
import { runGameIl } from '../scripts/pipeline/tools.mjs'
import { ROOT, legacyAssemblyPath, legacyMasterPath, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const fixture = (name) => readJson(path.join(import.meta.dirname, 'fixtures', name))
const clone = (value) => structuredClone(value)

const SOURCE = { buildGuid: 'a'.repeat(32), steamBuildId: '123', unityVersion: '6000.0.0f1', label: 'v0.test' }

// Built at runtime so this file holds no literal user path (npm run check:public scans it).
const BS = String.fromCharCode(92)

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

const build = (master = fixture('mini-master.json'), amounts = fixture('mini-amounts.json')) =>
  buildGameData({ master, amounts, source: SOURCE })

test('builds payload with amounts taken verbatim', () => {
  const payload = build()

  const synergyOf = (effectName) => payload.synergies.find((synergy) => synergy.effectName === effectName)
  assert.equal(synergyOf('attSpeed_global').baseAmount, 3)
  assert.equal(synergyOf('skillPower_personal').baseAmount, 12)

  const [alpha, beta] = payload.heroes
  assert.deepEqual(alpha.milestones.map((milestone) => milestone.baseAmount), [10, 5])
  assert.deepEqual(beta.milestones.map((milestone) => milestone.baseAmount), [4, 2])
})

test('keeps the hero and synergy shape of the current data', () => {
  const payload = build()

  assert.deepEqual(Object.keys(payload), [
    'source', 'rankOptions', 'milestoneLevels', 'combatStyleUnlockRanks', 'heroes', 'synergies', 'ownedSynergies',
  ])
  assert.deepEqual(payload.rankOptions, [1, 15, 50])
  assert.deepEqual(payload.milestoneLevels, [25, 75])

  assert.deepEqual(payload.heroes[0], {
    id: 'alpha',
    name: 'Alpha',
    rarity: 1,
    heroClassIndex: 0,
    baseCost: 5,
    baseDpsRatio: 1,
    baseAttSpeed: 1,
    baseRangeRatio: 0.9,
    baseCritChance: 1,
    skillTitle: 'Alpha Strike',
    skillPowerBonusEffect: '+30%',
    skillDurationTimeEffect: 0,
    baseSkillCooldownTime: 24,
    baseSkillActiveTime: 1,
    milestones: [
      {
        level: 25,
        effectName: 'damage_personal',
        effectToken: 'damage',
        effectFamily: 'damage',
        effectLabel: 'Damage (personal)',
        tags: ['dps'],
        baseAmount: 10,
      },
      {
        level: 75,
        effectName: 'killExp_global',
        effectToken: 'killExp',
        effectFamily: 'exp-flat',
        effectLabel: 'Kill Exp (global)',
        tags: ['exp'],
        baseAmount: 5,
      },
    ],
  })

  // The two-hero synergy is listed by both heroes (member order differs) and kept once; requiredRank 0 becomes 1.
  assert.deepEqual(payload.synergies, [
    {
      id: 'attSpeed_global::alpha+beta',
      effectName: 'attSpeed_global',
      effectToken: 'attSpeed',
      effectFamily: 'attack-speed',
      effectLabel: 'Attack Speed (global)',
      tags: ['attack-speed'],
      scope: 'global',
      slot: 1,
      requiredRank: 1,
      baseAmount: 3,
      memberIds: ['alpha', 'beta'],
      memberNames: ['Alpha', 'Beta'],
      memberCount: 2,
    },
    {
      id: 'skillPower_personal::alpha',
      effectName: 'skillPower_personal',
      effectToken: 'skillPower',
      effectFamily: 'skill',
      effectLabel: 'Skill Power (personal)',
      tags: ['dps', 'skill'],
      scope: 'personal',
      slot: 3,
      requiredRank: 15,
      baseAmount: 12,
      memberIds: ['alpha'],
      memberNames: ['Alpha'],
      memberCount: 1,
    },
  ])
})

test('does not modify its inputs', () => {
  const master = deepFreeze(fixture('mini-master.json'))
  const amounts = deepFreeze(fixture('mini-amounts.json'))

  assert.doesNotThrow(() => buildGameData({ master, amounts, source: deepFreeze(clone(SOURCE)) }))
})

test('missing used cell throws MissingAmountError listing the cell', () => {
  const amounts = clone(fixture('mini-amounts.json'))
  delete amounts.synergy.attSpeed_global['1']

  assert.throws(
    () => build(undefined, amounts),
    (error) => {
      assert.ok(error instanceof MissingAmountError)
      assert.deepEqual(error.cells, ['synergy:attSpeed_global#1'])
      assert.match(error.message, /synergy:attSpeed_global#1/)
      return true
    },
  )
})

test('lists every missing used cell, sorted', () => {
  const amounts = clone(fixture('mini-amounts.json'))
  delete amounts.synergy.skillPower_personal['3']
  delete amounts.synergy.attSpeed_global['1']
  delete amounts.milestone.killExp_global['1']
  delete amounts.milestone.damage_personal

  assert.throws(
    () => build(undefined, amounts),
    (error) => {
      assert.ok(error instanceof MissingAmountError)
      assert.deepEqual(error.cells, [
        'milestone:damage_personal#0',
        'milestone:killExp_global#1',
        'synergy:attSpeed_global#1',
        'synergy:skillPower_personal#3',
      ])
      return true
    },
  )
})

test('a cell whose amount is not a finite number counts as missing', () => {
  const amounts = clone(fixture('mini-amounts.json'))
  amounts.milestone.attSpeed_global['1'] = null

  assert.throws(
    () => build(undefined, amounts),
    (error) => error instanceof MissingAmountError && error.cells.join() === 'milestone:attSpeed_global#1',
  )
})

test('no nearest-slot fill', () => {
  const amounts = clone(fixture('mini-amounts.json'))
  // The neighbours of the missing cells are filled; the old sync script copied from them.
  amounts.synergy.skillPower_personal = { 2: 11, 4: 13 }
  amounts.milestone.damage_personal = { 1: 20 }

  assert.throws(
    () => build(undefined, amounts),
    (error) => {
      assert.ok(error instanceof MissingAmountError)
      assert.deepEqual(error.cells, ['milestone:damage_personal#0', 'synergy:skillPower_personal#3'])
      return true
    },
  )
})

test('source carries build identity and no local path', () => {
  const asset = ['C:', 'Users', 'someone', 'game', 'data.unity3d'].join(BS)
  const polluted = { ...SOURCE, asset, path: '/home/someone/game' }

  const payload = buildGameData({ master: fixture('mini-master.json'), amounts: fixture('mini-amounts.json'), source: polluted })

  assert.deepEqual(payload.source, SOURCE)
  assert.doesNotMatch(JSON.stringify(payload.source), /[\\/]|[A-Za-z]:/)
})

test('source fills absent optional identity with null', () => {
  const payload = buildGameData({
    master: fixture('mini-master.json'),
    amounts: fixture('mini-amounts.json'),
    source: { buildGuid: SOURCE.buildGuid, unityVersion: SOURCE.unityVersion },
  })

  assert.deepEqual(payload.source, { buildGuid: SOURCE.buildGuid, steamBuildId: null, unityVersion: SOURCE.unityVersion, label: null })
})

test('a milestone without a level in milestoneRequiredLevels is an error naming the hero, not null', () => {
  const master = clone(fixture('mini-master.json'))
  master.heroes[1].milestoneUpgrades.push({ id: 1, name: 'damage_personal' })
  const amounts = clone(fixture('mini-amounts.json'))
  amounts.milestone.damage_personal['2'] = 10

  assert.throws(
    () => build(master, amounts),
    (error) => {
      assert.ok(error instanceof RangeError)
      assert.equal(error.message, 'hero beta: milestone #2 has no level (master.milestoneRequiredLevels has 2)')
      return true
    },
  )
})

test('combatStyleUnlockRanks built from master', () => {
  assert.deepEqual(build().combatStyleUnlockRanks, { balanced: 0, skiller: 5 })
})

test('master without combatStyleUnlocks is rejected', () => {
  const master = clone(fixture('mini-master.json'))
  delete master.combatStyleUnlocks

  assert.throws(() => build(master), /combatStyleUnlocks/)
})

// ---- parity with the data the app ships today ----

const BASELINE = path.join(ROOT, 'forensics', 'baselines', 'game-data.A.json')
const STYLE_UNLOCKS = path.join(ROOT, 'forensics', 'combat-style-unlocks.json')
const NEUTRAL = path.join(ROOT, 'pipeline', 'neutral-context.json')
const hasParityInputs = legacyAssemblyPath() && legacyMasterPath() && fs.existsSync(BASELINE) && fs.existsSync(STYLE_UNLOCKS)

// Everything except baseAmount: the extractor fixes (exact amounts instead of nearest-slot fill) are
// the only intended difference from the old payload.
function withoutAmounts(payload) {
  return {
    rankOptions: payload.rankOptions,
    milestoneLevels: payload.milestoneLevels,
    heroes: payload.heroes.map((hero) => ({
      ...hero,
      milestones: hero.milestones.map(({ baseAmount, ...rest }) => rest),
    })),
    synergies: payload.synergies.map(({ baseAmount, ...rest }) => rest),
  }
}

function amountDifferences(built, baseline) {
  const differences = []
  const baselineSynergies = new Map(baseline.synergies.map((synergy) => [synergy.id, synergy]))
  for (const synergy of built.synergies) {
    const before = baselineSynergies.get(synergy.id).baseAmount
    if (before !== synergy.baseAmount) differences.push(`synergy ${synergy.id} slot ${synergy.slot}: ${before} -> ${synergy.baseAmount}`)
  }
  built.heroes.forEach((hero, heroIndex) => {
    hero.milestones.forEach((milestone, index) => {
      const before = baseline.heroes[heroIndex].milestones[index].baseAmount
      if (before !== milestone.baseAmount) {
        differences.push(`milestone ${hero.id} #${index} ${milestone.effectName}: ${before} -> ${milestone.baseAmount}`)
      }
    })
  })
  return differences
}

test('parity with current data', { ...skipUnless(hasParityInputs ? true : null) }, async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-build-game-data-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dll = legacyAssemblyPath()
  const indexFile = path.join(tempDir, 'index.json')
  const amountsFile = path.join(tempDir, 'amounts.json')
  await runGameIl(['index', '--assembly', dll, '--out', indexFile])
  await runGameIl([
    'amounts', '--assembly', dll, '--index', indexFile, '--master', legacyMasterPath(), '--neutral', NEUTRAL, '--out', amountsFile,
  ])

  const master = { ...readJson(legacyMasterPath()), combatStyleUnlocks: readJson(STYLE_UNLOCKS).unlocks }
  const payload = buildGameData({ master, amounts: readJson(amountsFile), source: SOURCE })
  const baseline = readJson(BASELINE)

  assert.equal(payload.heroes.length, baseline.heroes.length)
  assert.equal(payload.synergies.length, baseline.synergies.length)
  const built = withoutAmounts(payload)
  const expected = withoutAmounts(baseline)
  assert.deepEqual(built.rankOptions, expected.rankOptions)
  assert.deepEqual(built.milestoneLevels, expected.milestoneLevels)
  assert.deepEqual(built.heroes, expected.heroes)
  assert.deepEqual(built.synergies, expected.synergies)
  assert.equal(Object.keys(payload.combatStyleUnlockRanks).length, 28)

  const differences = amountDifferences(payload, baseline)
  t.diagnostic(`${payload.heroes.length} heroes, ${payload.synergies.length} synergies compared; ${differences.length} baseAmounts differ from game-data.A.json`)
  differences.slice(0, 3).forEach((difference) => t.diagnostic(difference))
})
