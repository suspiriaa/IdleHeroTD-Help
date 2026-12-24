// buildUpgradeData / validateUpgradeData (scripts/pipeline/build-upgrade-data.mjs) on a small synthetic
// raw extraction (tests/fixtures/mini-raw-upgrades.json: research, tech and ultimus cells plus one
// role no tree uses) and a small model in the shape of pipeline/upgrade-model.json. No game files are
// needed.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  UpgradeDataError,
  buildUpgradeData,
  referencedUpgradeAssets,
  validateUpgradeData,
} from '../scripts/pipeline/build-upgrade-data.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const rawCells = () => readJson(path.join(import.meta.dirname, 'fixtures', 'mini-raw-upgrades.json'))

const GUID = 'b'.repeat(32)
const SOURCE = { buildGuid: GUID, steamBuildId: '123', unityVersion: '6000.0.0f1', label: 'v1.0' }
const COUNTS = { research: 3, tech: 2, supremeTech: 3, ultimus: 2 }

const evidence = 'x::y IL_0000'
const minWave = (wave) => ({ extra: { kind: 'minWave', wave, il: evidence, evidence } })

// The model keys this module reads, plus keys it has no use for (they must not get in the way).
function model() {
  return {
    buildGuid: GUID,
    units: 'perLevel is a fraction, percent where unit says so',
    banRules: [{ id: 'Wave_', condition: { field: 'statHighestWave', gt: 118999, il: evidence }, evidence }],
    banValues: { gameSpeed: { evidence } },
    currencies: {
      energy: { saveField: 'resEnergy_double', kind: 'double', icon: 'energy', evidence },
      tech: { saveField: 'resTechPts', kind: 'int', icon: 'tech', evidence },
      techSupreme: { saveField: 'resTechSupremePts', kind: 'int', icon: 'techSupreme', evidence },
      tokensBlue: { saveField: 'resTokensBlue', kind: 'int', icon: 'tokenBlue', evidence },
      tokensSupreme: { saveField: 'resTokensSupreme', kind: 'int', icon: 'tokenSupreme', evidence },
      energyAgain: { saveField: 'resEnergyCopy', kind: 'double', icon: 'energy', evidence },
    },
    trees: {
      research: { cellRole: 'researchCell', currency: 'energy', costRule: 'research', costParams: { evidence }, evidence },
      tech: { cellRole: 'techCell', currency: 'tech', costRule: 'tech', costParams: { evidence }, evidence },
      supremeTech: { cellRole: 'techCell', currency: 'techSupreme', costRule: 'supremeTech', costParams: { evidence }, evidence },
      ultimus: {
        cellRole: 'ultimusCell',
        currency: 'tokenColor',
        costRule: 'ultimus',
        tokenColorCurrencies: { 0: 'tokensBlue', 3: 'tokensSupreme' },
        costParams: { evidence },
        evidence,
      },
    },
    upgrades: [
      { id: 'research.damage1', tree: 'research', cell: 'damage 1', saveField: 'researchDmg1', effect: 'damage', perLevel: 0.05, gate: { extra: null }, evidence },
      { id: 'research.gold1', tree: 'research', cell: 'gold 1', saveField: 'researchGold1', effect: 'gold', perLevel: 0.05, gate: { extra: null }, evidence },
      {
        id: 'tech.damage1',
        tree: 'tech',
        cell: 'damage 1',
        saveField: 'techDmg1',
        effect: 'damage',
        perLevel: 0.1,
        perLevelBonus: { saveField: 'supTechDmg1Bonus', perLevel: 0.1, evidence },
        gate: minWave(400),
        evidence,
      },
      {
        id: 'supremeTech.damage3',
        tree: 'supremeTech',
        cell: 'dmg 3',
        saveField: 'supTechDamage3',
        effect: 'damage',
        perLevel: 1,
        gate: {
          extra: {
            kind: 'all',
            conditions: [
              { kind: 'minWave', wave: 10000, il: evidence, evidence },
              { kind: 'prereq', slot: 1, cell: 'boss exp max level', saveField: 'supTechBossExpMaxLevel', minLevel: 3, il: evidence, evidence },
            ],
          },
        },
        evidence,
      },
      { id: 'ultimus.damage1', tree: 'ultimus', cell: 'damage 1', saveField: 'ultimusDmg', effect: 'damage', perLevel: 0.1, gate: minWave(5000), evidence },
      {
        id: 'ultimus.enemyHpSkip',
        tree: 'ultimus',
        cell: 'enemy hp skip chance',
        saveField: 'ultimusSkip',
        effect: 'hpSkip',
        perLevel: 0.5,
        unit: 'percent',
        statAmtException: 'cell statAmt 1 would give 0.01; the code uses 0.5 percent',
        gate: minWave(35000),
        evidence,
      },
    ],
  }
}

const build = (raw = rawCells(), upgradeModel = model()) => buildUpgradeData(raw, upgradeModel, SOURCE)
const names = (tree) => tree.cells.map((cell) => cell.cell)

// The fixture with one change applied to a copy of it.
function rawWith(change) {
  const raw = rawCells()
  change(raw)
  return raw
}

function modelWith(change) {
  const upgradeModel = model()
  change(upgradeModel)
  return upgradeModel
}

const cellOf = (data, tree, name) => data.trees[tree].cells.find((cell) => cell.cell === name)

// ---- buildUpgradeData ----

test('keeps only modelled trees and cells, sorted by cell name', () => {
  const data = build()

  assert.deepEqual(Object.keys(data.trees), ['research', 'tech', 'supremeTech', 'ultimus'])
  assert.deepEqual(names(data.trees.research), ['att speed', 'damage 1', 'gold 1'])
  assert.deepEqual(names(data.trees.tech), ['damage 1', 'energy income'])
  assert.deepEqual(names(data.trees.supremeTech), ['boss exp max level', 'dmg 3', 'energy income'])
  assert.deepEqual(names(data.trees.ultimus), ['damage 1', 'enemy hp skip chance'])
  assert.equal(JSON.stringify(data).includes('mapPerkCell'), false, 'a role no tree uses is left out')
})

test('copies source from game data', () => {
  const source = { ...SOURCE }
  const data = buildUpgradeData(rawCells(), model(), source)

  assert.deepEqual(data.source, SOURCE)
  assert.notEqual(data.source, source, 'a copy, not the same object')
})

test('splits the shared tech cells by isSupremeCell, as the tech panel does', () => {
  const data = build()

  assert.equal(cellOf(data, 'tech', 'energy income').upgradeNum, 1)
  assert.equal(cellOf(data, 'supremeTech', 'energy income').upgradeNum, 2)
  assert.equal(cellOf(data, 'tech', 'damage 1').extra.isSupremeCell, 0)
  assert.equal(cellOf(data, 'supremeTech', 'dmg 3').extra.isSupremeCell, 1)
})

test('common fields are top-level and the other cell fields go to extra', () => {
  const data = build()

  assert.deepEqual(cellOf(data, 'research', 'damage 1'), {
    cell: 'damage 1',
    upgrade: 'damage',
    upgradeNum: 1,
    statAmt: 5,
    maxLevel: 999999,
    baseCost: 5,
    multCost: 1,
    waveReq: 0,
    extra: {},
  })
  assert.deepEqual(cellOf(data, 'ultimus', 'enemy hp skip chance').extra, { tokenColor: 3 })
  const techCell = cellOf(data, 'tech', 'energy income')
  assert.equal(techCell.waveReq, 8000, 'the tech cells call it waveRequired')
  assert.equal(Object.hasOwn(techCell.extra, 'waveRequired'), false)
})

test('a missing common field is null', () => {
  const data = build(rawWith((raw) => {
    delete raw.roles.researchCell[0].fields.multCost
    delete raw.roles.researchCell[0].fields.upgradeNum
  }))

  const cell = cellOf(data, 'research', 'gold 1')
  assert.equal(cell.multCost, null)
  assert.equal(cell.upgradeNum, null)
})

test('a prerequisite pointer becomes the name of the cell it points to', () => {
  const data = build()

  assert.deepEqual(cellOf(data, 'supremeTech', 'dmg 3').extra, {
    prevReqCell1: 'boss exp max level',
    prevReqLevel1: 3,
    prevReqCell2: null,
    prevReqLevel2: 0,
    prevReqCell3: null,
    prevReqLevel3: 0,
    isSupremeCell: 1,
  })
  // Two cells are named "energy income"; the pointer says which one.
  assert.equal(cellOf(data, 'supremeTech', 'boss exp max level').extra.prevReqCell1, 'energy income')
  assert.equal(cellOf(data, 'tech', 'energy income').extra.prevReqCell1, 'damage 1')
})

test('a pointer to a cell of another tree or to no cell is an error', () => {
  assert.throws(
    () => build(rawWith((raw) => { raw.roles.techCell[2].fields.prevReqCell1 = { ref: 'level0#21' } })),
    (error) => error instanceof UpgradeDataError && /dmg 3.*prevReqCell1.*tree tech/.test(error.message),
  )
  assert.throws(
    () => build(rawWith((raw) => { raw.roles.techCell[2].fields.prevReqCell1 = { ref: 'level0#999' } })),
    (error) => error instanceof UpgradeDataError && /prevReqCell1.*level0#999/.test(error.message),
  )
})

test('a tech cell without a readable isSupremeCell flag is an error, not a tech cell', () => {
  const withoutFlag = rawWith((raw) => { delete raw.roles.techCell.find((cell) => cell.cell === 'dmg 3').fields.isSupremeCell })
  assert.throws(
    () => build(withoutFlag),
    (error) => error instanceof UpgradeDataError && /"dmg 3".*isSupremeCell is undefined/.test(error.message),
  )

  const oddFlag = rawWith((raw) => { raw.roles.techCell.find((cell) => cell.cell === 'damage 1').fields.isSupremeCell = 2 })
  assert.throws(
    () => build(oddFlag),
    (error) => error instanceof UpgradeDataError && /"damage 1".*isSupremeCell is 2/.test(error.message),
  )
})

test('trees that share a cell role without a known split are an error', () => {
  const upgradeModel = modelWith((m) => { m.trees.research2 = { ...m.trees.research, costRule: 'research2' } })

  assert.throws(() => build(rawCells(), upgradeModel), (error) => error instanceof UpgradeDataError && /researchCell/.test(error.message))
})

test('lists one icon per currency icon key of the model', () => {
  const data = build()

  assert.deepEqual(data.icons, {
    energy: 'icons/energy.webp',
    tech: 'icons/tech.webp',
    techSupreme: 'icons/techSupreme.webp',
    tokenBlue: 'icons/tokenBlue.webp',
    tokenSupreme: 'icons/tokenSupreme.webp',
  })
  assert.deepEqual(referencedUpgradeAssets(data), Object.values(data.icons))
})

test('the same inputs give the same output', () => {
  assert.equal(JSON.stringify(build()), JSON.stringify(build()))
})

// ---- validateUpgradeData ----

test('a valid extraction gives no errors, with or without expectations', () => {
  const data = build()

  assert.deepEqual(validateUpgradeData(data, model()), [])
  assert.deepEqual(validateUpgradeData(data, model(), { upgradeCellCounts: COUNTS }), [])
})

test('fails when a model upgrade has no cell', () => {
  const data = build(rawWith((raw) => { raw.roles.researchCell = raw.roles.researchCell.filter((cell) => cell.cell !== 'gold 1') }))

  assert.deepEqual(validateUpgradeData(data, model()), ['research.gold1: tree research has no cell "gold 1"'])
})

test('fails when a damage/gold perLevel differs from statAmt/100 without a listed exception', () => {
  const data = build(rawWith((raw) => {
    raw.roles.researchCell.find((cell) => cell.cell === 'damage 1').fields.statAmt = 10
    raw.roles.researchCell.find((cell) => cell.cell === 'gold 1').fields.statAmt = 6
  }))

  assert.deepEqual(validateUpgradeData(data, model()), [
    'research.damage1: perLevel 0.05 differs from statAmt 10 / 100 of cell "damage 1" and there is no statAmtException',
    'research.gold1: perLevel 0.05 differs from statAmt 6 / 100 of cell "gold 1" and there is no statAmtException',
  ])
})

test('a listed statAmtException is accepted, and only damage and gold are compared with statAmt', () => {
  const withException = modelWith((m) => {
    const upgrade = m.upgrades.find((entry) => entry.id === 'research.damage1')
    upgrade.perLevel = 0.5
    upgrade.statAmtException = 'the code uses 0.5 per level'
  })
  assert.deepEqual(validateUpgradeData(build(rawCells(), withException), withException), [])

  // ultimus.enemyHpSkip: perLevel 0.5 percent, statAmt 1, exception listed; hpSkip is not compared either way.
  const withoutException = modelWith((m) => { delete m.upgrades.find((entry) => entry.id === 'ultimus.enemyHpSkip').statAmtException })
  assert.deepEqual(validateUpgradeData(build(rawCells(), withoutException), withoutException), [])
})

test('fails when tree cell counts differ from expectations', () => {
  const data = build()

  assert.deepEqual(validateUpgradeData(data, model(), { upgradeCellCounts: { ...COUNTS, research: 4, ultimus: 1 } }), [
    'upgradeCellCounts.research: expected 4, got 3',
    'upgradeCellCounts.ultimus: expected 1, got 2',
  ])
  const { tech: _tech, ...withoutTech } = COUNTS
  assert.deepEqual(validateUpgradeData(data, model(), { upgradeCellCounts: { ...withoutTech, gems: 23 } }), [
    'upgradeCellCounts has no entry for tree tech',
    'upgradeCellCounts.gems: no such tree in the upgrade model',
  ])
})

test('expectations without upgradeCellCounts check no counts', () => {
  assert.deepEqual(validateUpgradeData(build(), model(), { buildGuid: GUID, heroCount: 42 }), [])
})

test('fails when the upgrade model was made for another build', () => {
  const data = buildUpgradeData(rawCells(), model(), { ...SOURCE, buildGuid: 'c'.repeat(32) })

  assert.deepEqual(validateUpgradeData(data, model()), [
    `the upgrade model is for build ${GUID}, the data is from build ${'c'.repeat(32)}: re-check pipeline/upgrade-model.json against the new build`,
  ])
})

test('fails when a prerequisite gate of the model disagrees with the cell', () => {
  const data = build(rawWith((raw) => { raw.roles.techCell.find((cell) => cell.cell === 'dmg 3').fields.prevReqLevel1 = 4 }))

  assert.deepEqual(validateUpgradeData(data, model()), [
    'supremeTech.damage3: the model gate needs "boss exp max level" at level 3 (slot 1), the cell says "boss exp max level" at level 4',
  ])
})

test('fails when an ultimus cell has a token colour the model has no currency for', () => {
  const data = build(rawWith((raw) => { raw.roles.ultimusCell[0].fields.tokenColor = 2 }))

  assert.deepEqual(validateUpgradeData(data, model()), ['ultimus cell "damage 1": tokenColor 2 has no currency in tokenColorCurrencies'])
})

test('fails when a cost field the model names is missing from a cell', () => {
  const upgradeModel = modelWith((m) => { m.trees.research.costParams.capField = 'stopCostIncreaseAtLevel' })

  const errors = validateUpgradeData(build(rawCells(), upgradeModel), upgradeModel)

  assert.deepEqual(errors, ['att speed', 'damage 1', 'gold 1'].map((name) => `research cell "${name}": no field stopCostIncreaseAtLevel (costParams.capField)`))
})

test('fails when a cost rule names an upgrade no cell of its tree raises', () => {
  const upgradeModel = modelWith((m) => {
    m.trees.research.costParams.rankExpMultCost = { cellUpgrade: 'rank exp', base: 1.5 }
    m.trees.research.costParams.speedMultCost = { cellUpgrade: 'att speed', base: 2 }
  })

  assert.deepEqual(validateUpgradeData(build(rawCells(), upgradeModel), upgradeModel), [
    'research: no cell raises upgrade "rank exp" (costParams.rankExpMultCost.cellUpgrade)',
  ])
})

test('two cells of one tree with the same name are an error', () => {
  const data = build(rawWith((raw) => { raw.roles.researchCell[2].cell = 'damage 1' }))

  assert.ok(validateUpgradeData(data, model()).includes('research: 2 cells are named "damage 1"'))
})

test('cell values that are not usable numbers or names are errors', () => {
  const data = build(rawWith((raw) => {
    raw.roles.researchCell[0].fields.baseCost = 'ten'
    raw.roles.researchCell[1].upgrade = ''
    raw.roles.researchCell[2].fields.maxLevel = null
  }))

  assert.deepEqual(validateUpgradeData(data, model()), [
    'research cell "att speed": maxLevel is null, not a finite number',
    'research cell "damage 1": upgrade is "", not a name',
    'research cell "gold 1": baseCost is "ten", not a finite number',
  ])
})

test('a path in source and a missing tree are errors', () => {
  const data = build()
  data.source = { ...data.source, label: `C:${String.fromCharCode(92)}Games` }
  delete data.trees.ultimus

  const errors = validateUpgradeData(data, model())

  assert.ok(errors.includes('source.label contains a filesystem path'), errors.join('\n'))
  assert.ok(errors.includes('trees.ultimus is missing'), errors.join('\n'))
})

test('an icon path outside the assets folder is an error', () => {
  const data = build()
  data.icons = { ...data.icons, tech: '../tech.webp' }
  delete data.icons.energy

  assert.deepEqual(validateUpgradeData(data, model()), [
    'icons.energy is missing',
    'icons.tech "../tech.webp" is not a relative path inside the assets folder',
  ])
})
