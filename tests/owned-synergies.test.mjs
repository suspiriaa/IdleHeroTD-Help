// Owned synergies: every synergy belongs to the hero whose slot lists it (its owner), and each owner
// instance activates it on its own. game-data.json keeps one record per (owner, slot) in
// `ownedSynergies`, next to the merged `synergies` the current recommendation engine reads; the
// merged fields stay exactly as they were. The first tests build small payloads from the fixtures;
// the last ones check the shipped src/data/game-data.json and need no game files.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildGameData } from '../scripts/pipeline/build-game-data.mjs'
import { runPython } from '../scripts/pipeline/tools.mjs'
import { validateGameData } from '../scripts/pipeline/validate.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const fixture = (name) => readJson(path.join(import.meta.dirname, 'fixtures', name))

const SOURCE = { buildGuid: 'd'.repeat(32), steamBuildId: null, unityVersion: '6000.0.0f1', label: null }

const build = () => buildGameData({ master: fixture('mini-master.json'), amounts: fixture('mini-amounts.json'), source: SOURCE })

// ---- built from the fixtures ----

test('buildGameData keeps one owned synergy per owner and slot', () => {
  const payload = build()

  // Alpha and Beta both list the attack speed pair in slot 1: one merged record, two owned ones.
  assert.equal(payload.synergies.length, 2)
  assert.deepEqual(payload.ownedSynergies, [
    {
      id: 'alpha:1:attSpeed_global',
      ownerHeroId: 'alpha',
      memberHeroIds: ['beta', 'alpha'],
      slot: 1,
      requiredRank: 0,
      effectName: 'attSpeed_global',
      scope: 'global',
      amount: 3,
    },
    {
      id: 'alpha:3:skillPower_personal',
      ownerHeroId: 'alpha',
      memberHeroIds: ['alpha'],
      slot: 3,
      requiredRank: 15,
      effectName: 'skillPower_personal',
      scope: 'personal',
      amount: 12,
    },
    {
      id: 'beta:1:attSpeed_global',
      ownerHeroId: 'beta',
      memberHeroIds: ['alpha', 'beta'],
      slot: 1,
      requiredRank: 0,
      effectName: 'attSpeed_global',
      scope: 'global',
      amount: 3,
    },
  ])
})

test('ownedSynergies is the last field, after the merged ones', () => {
  assert.deepEqual(Object.keys(build()), [
    'source', 'rankOptions', 'milestoneLevels', 'combatStyleUnlockRanks', 'heroes', 'synergies', 'ownedSynergies',
  ])
})

test('the ownedSynergyCount expectation is checked', () => {
  assert.deepEqual(validateGameData(build(), { ownedSynergyCount: 3 }), [])
  assert.deepEqual(validateGameData(build(), { ownedSynergyCount: 672 }), ['ownedSynergyCount: expected 672, got 3'])
})

test('a payload without ownedSynergies is an error', () => {
  const { ownedSynergies, ...payload } = build()

  assert.deepEqual(validateGameData(payload), ['ownedSynergies is missing'])
})

test('an owned synergy whose owner is not a member, or with an unknown member, is an error', () => {
  const payload = build()
  payload.ownedSynergies[1].memberHeroIds = ['beta']
  payload.ownedSynergies[2].memberHeroIds = ['beta', 'gamma']

  assert.deepEqual(validateGameData(payload), [
    'owned synergy alpha:3:skillPower_personal: owner alpha is not a member',
    'owned synergy beta:1:attSpeed_global lists unknown hero gamma',
  ])
})

test('an owned synergy with an unknown owner, or without a finite amount or rank, is an error', () => {
  const payload = build()
  payload.ownedSynergies[0].ownerHeroId = 'gamma'
  payload.ownedSynergies[1].amount = null
  payload.ownedSynergies[1].requiredRank = undefined

  assert.deepEqual(validateGameData(payload), [
    'owned synergy alpha:1:attSpeed_global: owner gamma is not a known hero',
    'owned synergy alpha:1:attSpeed_global: owner gamma is not a member',
    'owned synergy alpha:3:skillPower_personal: amount is null, not a finite number',
    'owned synergy alpha:3:skillPower_personal: requiredRank is undefined, not a finite number',
  ])
})

test('owned synergy ids must be unique', () => {
  const payload = build()
  payload.ownedSynergies[2].id = payload.ownedSynergies[0].id

  assert.deepEqual(validateGameData(payload), ['owned synergy id alpha:1:attSpeed_global is used 2 times'])
})

// ---- the master data extractor ----

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-master-data.py')
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))

// Imports the extractor by path and reads one synthetic hero whose slot 2 has a null partner.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const PARTNER_CHECK_DRIVER = `
import importlib.util, json, sys, types

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('extractor', sys.argv[1])
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

NULL = {'m_FileID': 0, 'm_PathID': 0}
index = extractor.GameIndex('0' * 64, {}, {'heroUpgrade': {0: 'damage_global', 1: 'killGold_global'}})
data = {'synergyHero1': {'m_FileID': 0, 'm_PathID': 7}, 'synergyUpgrade1': 0,
        'synergyHero2_1': {'m_FileID': 0, 'm_PathID': 7}, 'synergyHero2_2': NULL, 'synergyUpgrade2': 1}
owner = types.SimpleNamespace(name='level0', externals=[])
hero = extractor.Instance(('level0', 5), owner, data)
partner = {'id': 'beta', 'name': 'Beta'}
try:
    extractor.hero_synergies(hero, {'id': 'alpha', 'name': 'Alpha'}, {1: 0, 2: 0}, {('level0', 7): partner}, index)
    print(json.dumps({'value': 'read'}))
except extractor.ExtractionError as error:
    print(json.dumps({'error': str(error)}))
`

test('a synergy slot with a null partner pointer stops the extractor', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-owned-'))
  try {
    const driver = path.join(dir, 'partner-check.py')
    fs.writeFileSync(driver, PARTNER_CHECK_DRIVER)
    const { stdout } = await runPython(driver, [EXTRACTOR])
    const outcome = JSON.parse(stdout)

    assert.ok(outcome.error, 'the null partner was skipped')
    assert.match(outcome.error, /hero 'Alpha' field synergyHero2_2/)
    assert.match(outcome.error, /partner pointer is null/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- the shipped data (no game files needed) ----

const SHIPPED = readJson(path.join(ROOT, 'src', 'data', 'game-data.json'))
const EXPECTATIONS = readJson(path.join(ROOT, 'pipeline', 'expectations.json'))
const AGGREGATION_FILE = path.join(ROOT, 'pipeline', 'team-model', 'aggregation.json')

// SHA-256 of every field except ownedSynergies, serialized as the pipeline writes the file, per build.
// The value is the hash of the shipped file as it was before ownedSynergies existed.
const MERGED_FIELDS_SHA256 = {
  '19a1cc8d410a425f8187e49b6ec86038': '091c7be7aab8aab60270afb1eb435cd8331374c3cb26e472b59acf49194a5ff4',
  c597294a228a43e8bbde7b33d029fb64: '1245f7b0251abf27429b0c3f6fee9cd40972dce910e7e79081b50a1cf07eff77',
}

const shippedOwned = () => SHIPPED.ownedSynergies ?? []

test('ownedSynergies has 672 entries matching expectations', () => {
  assert.equal(EXPECTATIONS.ownedSynergyCount, 672)
  assert.equal(shippedOwned().length, EXPECTATIONS.ownedSynergyCount)

  const ids = new Set(shippedOwned().map((synergy) => synergy.id))
  assert.equal(ids.size, shippedOwned().length, 'ids are unique')

  // One record per (owner, slot): every hero owns one synergy in each of its 16 slots.
  const slotsByOwner = Map.groupBy(shippedOwned(), (synergy) => synergy.ownerHeroId)
  assert.deepEqual([...slotsByOwner.keys()], SHIPPED.heroes.map((hero) => hero.id))
  for (const [owner, owned] of slotsByOwner) {
    assert.deepEqual(owned.map((synergy) => synergy.slot), Array.from({ length: 16 }, (_, index) => index + 1), owner)
  }
})

test('every owned synergy owner is a member and members are known heroes', () => {
  const knownHeroes = new Set(SHIPPED.heroes.map((hero) => hero.id))
  assert.ok(shippedOwned().length > 0)
  for (const synergy of shippedOwned()) {
    assert.ok(knownHeroes.has(synergy.ownerHeroId), `${synergy.id}: owner`)
    // The owner fills the first role of its slot; the partners follow in the slot's field order.
    assert.equal(synergy.memberHeroIds[0], synergy.ownerHeroId, `${synergy.id}: owner first`)
    for (const member of synergy.memberHeroIds) assert.ok(knownHeroes.has(member), `${synergy.id}: ${member}`)
    assert.ok(['global', 'personal'].includes(synergy.scope), `${synergy.id}: scope`)
    assert.ok(Number.isFinite(synergy.amount), `${synergy.id}: amount`)
    assert.equal(synergy.id, `${synergy.ownerHeroId}:${synergy.slot}:${synergy.effectName}`)
  }
  assert.deepEqual(validateGameData(SHIPPED, EXPECTATIONS), [])
})

test(
  'owned synergy ranks, sizes and scopes follow the activation tiers, the roles and the effect scopes',
  { ...skipUnless(fs.existsSync(AGGREGATION_FILE) ? true : null, 'requires pipeline/team-model/aggregation.json') },
  () => {
    const { activation, effects } = readJson(AGGREGATION_FILE)
    const rankBySlot = new Map(activation.memberRank.tiers.flatMap(({ slots, rank }) => slots.map((slot) => [slot, rank])))
    const twoHeroSlots = new Set(activation.roles.slotsSet.twoHero)
    const scopeByEffect = new Map(Object.entries(effects).map(([name, { scope }]) => [name, scope]))

    assert.ok(shippedOwned().length > 0)
    for (const synergy of shippedOwned()) {
      assert.equal(synergy.requiredRank, rankBySlot.get(synergy.slot), `${synergy.id}: requiredRank`)
      assert.equal(synergy.scope, scopeByEffect.get(synergy.effectName), `${synergy.id}: scope`)
      const size = synergy.memberHeroIds.length
      assert.ok(twoHeroSlots.has(synergy.slot) ? size === 2 : size >= 3, `${synergy.id}: ${size} members`)
    }
  },
)

test('every merged synergy is one or more owned synergies with the same amount', () => {
  const mergedId = (synergy) => `${synergy.effectName}::${[...synergy.memberHeroIds].sort().join('+')}`
  const ownedByMergedId = Map.groupBy(shippedOwned(), mergedId)

  assert.deepEqual([...ownedByMergedId.keys()].sort(), SHIPPED.synergies.map((synergy) => synergy.id).sort())
  for (const merged of SHIPPED.synergies) {
    for (const owned of ownedByMergedId.get(merged.id)) {
      assert.equal(owned.slot, merged.slot, `${owned.id}: slot`)
      assert.equal(owned.amount, merged.baseAmount, `${owned.id}: amount`)
    }
  }
  // 672 owned records collapse into 638 merged ones: 34 activations the merged list cannot show.
  assert.equal(shippedOwned().length - SHIPPED.synergies.length, 34)
})

test('merged synergies stay unchanged', { ...skipUnless(MERGED_FIELDS_SHA256[SHIPPED.source.buildGuid], `no pinned hash for build ${SHIPPED.source.buildGuid}`) }, () => {
  const { ownedSynergies, ...merged } = SHIPPED
  assert.ok(Array.isArray(ownedSynergies), 'the shipped data has ownedSynergies')
  assert.equal(Object.keys(SHIPPED).at(-1), 'ownedSynergies', 'ownedSynergies is the last field')

  const sha256 = crypto.createHash('sha256').update(`${JSON.stringify(merged, null, 2)}\n`).digest('hex')
  assert.equal(sha256, MERGED_FIELDS_SHA256[SHIPPED.source.buildGuid])
})
