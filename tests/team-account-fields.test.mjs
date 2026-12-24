// The save fields the team account reads are derived from the model tables. These tests scan the
// tables on their own, with a pattern and an exclusion list of their own, and check the derived list
// against that scan, then change the tables and check that the list follows.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { loadTeamModels } from './fixtures/team-account-fixture.mjs'

const { deriveTeamFields, requiredTeamSaveFields } = await loadTsModule('src/lib/team-account/fields.ts')
const { planFields } = await loadTsModule('src/lib/save/model-fields.ts')
const { NOT_SAVE_FIELDS } = await loadTsModule('src/lib/team-account/scan.ts')

const models = loadTeamModels()
const copy = () => structuredClone(models)
const required = requiredTeamSaveFields(models)
const requiredNames = new Set(required.map((name) => name.replace(/\[\d+\]$/, '')))
const fields = deriveTeamFields(models)
const accountOf = (field, source = fields) => source.account.find((entry) => entry.field === field)

const SAVE_TOKEN = /\bbt(?:::|\.)([A-Za-z_]\w*)/g
const READ_KEYS = ['reads', 'loads', 'guard', 'source', 'save']
const HERO_LISTS = ['listHeroDataPrefabs', 'listHeroDataActive']
const MAP_COUNT = models.goalsMaps.mapPerks.maps.length

// Names that follow `bt` in the tables without being a save field the account reads. This is the
// test's own list; it must equal the one in the code.
const EXCLUDED = {
  yk: 'a method of the save class',
  yp: 'a method of the save class',
  yn: 'a method of the save class (the load clamp of the automation levels)',
  wavePerk: 'the prefix of a field family in running text',
  hoarderCd: 'a timer named only in evidence text',
  producerCd: 'a timer named only in evidence text',
  trainerCd: 'a timer named only in evidence text',
  resGold_big: 'written by a skill, never read',
}

// Every save field named in any string of a table, found with a pattern of our own; and the hero
// (cp::) fields a term reads.
function scan(value, key, found) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(SAVE_TOKEN)) found.save.add(match[1])
    if (READ_KEYS.includes(key) || key === 'hero') for (const match of value.matchAll(/\bcp::([A-Za-z_]\w*)/g)) found.hero.add(match[1])
  } else if (Array.isArray(value)) {
    value.forEach((inner) => scan(inner, key, found))
  } else if (value && typeof value === 'object') {
    Object.entries(value).forEach(([name, inner]) => scan(inner, name, found))
  }
  return found
}

function tableReads() {
  const found = { save: new Set(), hero: new Set() }
  const { upgradeModel, goalsAccount, ...tables } = models
  for (const table of [...Object.values(tables), ...Object.values(goalsAccount)]) scan(table, '', found)
  for (const table of Object.values(goalsAccount)) for (const entry of table.entries) found.save.add(entry.field)
  const upgrades = planFields(upgradeModel)
  upgrades.levels.forEach((field) => found.save.add(field))
  upgrades.flags.forEach((ref) => found.save.add(ref.field))
  for (const perk of models.goalsMaps.mapPerks.perks) found.save.add(perk.levelField)
  for (const bonus of models.goalsMaps.placementBonuses.bonuses) {
    for (const { prefix } of models.goalsMaps.mapPerks.maps) found.save.add(bonus.levelField.replace('{N}', prefix.replace('map', '')))
  }
  return found
}

test('every save field a model table reads is in the derived list', () => {
  const { save } = tableReads()
  assert.ok(save.size > 600, 'the scan found the reads of the tables')
  const lacking = [...save].filter((name) => !requiredNames.has(name) && !Object.hasOwn(EXCLUDED, name)).sort()
  assert.deepEqual(lacking, [], 'fields a model table names but the derived list lacks')
})

test('a gate named only in a note or a meaning text is in the derived list', () => {
  for (const name of ['settingsInstantSpellCdChance']) {
    assert.ok(requiredNames.has(name), name)
    const entry = accountOf(name)
    assert.equal(entry.kind, 'open', `${name} is named without a kind`)
  }
  const gate = JSON.stringify(models.aggregation.notes) + JSON.stringify(models.styles)
  assert.ok(gate.includes('settingsInstantSpellCdChance'), 'the tables still name the gate in free text')
})

test('the names left out of the scan are exactly those no table reads as a field, each with a reason', () => {
  const { save } = tableReads()
  const unread = [...save].filter((name) => !requiredNames.has(name)).sort()
  assert.deepEqual(unread, Object.keys(EXCLUDED).sort(), 'tokens the derived list lacks')
  assert.deepEqual(Object.keys(NOT_SAVE_FIELDS).sort(), Object.keys(EXCLUDED).sort(), 'the exclusion list of the code')
  for (const [name, reason] of Object.entries(NOT_SAVE_FIELDS)) assert.ok(reason.length > 10, `${name}: a reason`)
})

test('the derived list holds only fields a model table reads, the hero lists and the map lists', () => {
  const { save } = tableReads()
  const structural = new Set([...HERO_LISTS, 'statHighestWave'])
  for (const { prefix } of models.goalsMaps.mapPerks.maps) structural.add(`${prefix}Slots_equipped`)
  const extra = [...requiredNames].filter((name) => !save.has(name) && !structural.has(name)).sort()
  assert.deepEqual(extra, [], 'fields in the derived list that no model table reads')
})

test('the empty placement value comes from goals-maps.json and is not one of the bonuses', () => {
  const { bonuses, empty } = models.goalsMaps.placementBonuses
  assert.deepEqual([empty.bonus, empty.enumIndex], ['empty', 0])
  assert.ok(bonuses.every((bonus) => bonus.enumIndex !== empty.enumIndex && bonus.bonus !== empty.bonus))
  for (const map of fields.maps) assert.deepEqual(map.empty, { bonus: empty.bonus, enumIndex: empty.enumIndex })
  const changed = copy()
  changed.goalsMaps.placementBonuses.empty = { bonus: 'none', enumIndex: 77 }
  for (const map of deriveTeamFields(changed).maps) assert.deepEqual(map.empty, { bonus: 'none', enumIndex: 77 })
})

test('the map fields come from goals-maps.json: equipped lists the model reads, slot lists of every map', () => {
  assert.equal(fields.maps.length, MAP_COUNT)
  const { save } = tableReads()
  for (const map of fields.maps) {
    const equippedField = `${map.prefix}Perks_equipped`
    assert.equal(map.equipped, save.has(equippedField) ? equippedField : null, map.prefix)
    assert.equal(map.slotsEquipped, `${map.prefix}Slots_equipped`)
    assert.ok(requiredNames.has(map.slotsEquipped))
    assert.equal(map.slotLevels.length, models.goalsMaps.placementBonuses.bonuses.length)
    assert.equal(map.perks.length, models.goalsMaps.mapPerks.perks.filter((perk) => perk.onMapNum === map.mapIndex).length)
  }
  assert.ok(fields.maps.some((map) => map.equipped === null), 'the astral map has no equipped list')
  assert.ok(fields.maps.filter((map) => map.equipped !== null).length >= 5)
})

test('hero fields: the 32 rank attributes and 12 ascension upgrades come from hero-attributes.json', () => {
  assert.deepEqual(fields.hero.rankAttributes, Object.keys(models.heroAttributes.rankAttributes))
  assert.deepEqual(fields.hero.ascensionAttributes, Object.keys(models.heroAttributes.ascension))
  assert.equal(fields.hero.rankAttributes.length, 32)
  assert.equal(fields.hero.ascensionAttributes.length, 12)
})

test('every hero (cp) field a model table reads is a hero field, a team member field or a run counter', () => {
  const { hero } = tableReads()
  const handled = new Set([
    fields.hero.rank, fields.hero.mastery, fields.hero.ascension, fields.hero.cards, ...fields.hero.rankAttributes, ...fields.hero.ascensionAttributes,
  ])
  // Part of the team being evaluated (style, slot), or counters and targeting of one run.
  const notAccount = new Set([
    'combatStyle', 'placementNum', 'levelDps_big', 'skillsUsed', 'targetNoSkills', 'targetSkillBossesOnly', 'targetSkillSupport',
    'targetFocusBosses',
  ])
  const unknown = [...hero].filter((name) => !handled.has(name) && !notAccount.has(name)).sort()
  assert.deepEqual(unknown, [], 'hero fields a model table reads that the account does not carry')
})

test('goals-account entries get the kind their op says; a list entry makes the field a list', () => {
  const flagOps = new Set(['flagMul', 'flagAdd', 'flagPurchase', 'gate', 'automation'])
  for (const table of Object.values(models.goalsAccount)) {
    for (const entry of table.entries) {
      const { kind, indexes } = accountOf(entry.field)
      if (entry.index !== undefined) {
        assert.equal(kind, 'list', entry.id)
        assert.ok(indexes.includes(entry.index), `${entry.field}[${entry.index}]`)
      } else if (flagOps.has(entry.op)) {
        assert.equal(kind, 'flag', entry.id)
      } else {
        assert.equal(kind, 'level', entry.id)
      }
    }
  }
  const lists = fields.account.filter((entry) => entry.kind === 'list')
  assert.deepEqual(lists.map((entry) => entry.field).sort(), ['fontColorChallengeCompleted', 'fontStyleChallengeCompleted'])
  for (const list of lists) assert.ok(required.some((name) => name.startsWith(`${list.field}[`)), list.field)
})

test('model tables classify fields by their terms: perLevel is a level, a value on an account term a flag', () => {
  assert.equal(accountOf('researchSynergyBonus').kind, 'level')
  assert.equal(accountOf('masteryMilestoneBonus').kind, 'level')
  assert.equal(accountOf('chalWave35kAllMaps').kind, 'flag')
  assert.equal(accountOf('bgChal_noPerksSpellsSkills_wave50k').kind, 'flag')
  assert.equal(accountOf('prestigeRange').kind, 'level')
  assert.equal(accountOf('prestigeSkillPower').kind, 'level')
  assert.equal(accountOf('chalMageKills').kind, 'flag')
})

test('fields the model reads without a kind are listed as open, and none of them has a kind elsewhere', () => {
  const open = fields.account.filter((entry) => entry.kind === 'open').map((entry) => entry.field)
  assert.ok(open.length > 0 && open.length < 60, `${open.length} open fields`)
  const classified = new Set(fields.account.filter((entry) => entry.kind !== 'open').map((entry) => entry.field))
  assert.ok(open.every((field) => !classified.has(field)))
  assert.ok(!open.some((field) => /^map\dPerks_equipped$/.test(field)), 'the equipped lists are read as map fields')
})

test('goals-account upgrade ids resolve through upgrade-model.json to the field of the entry', () => {
  const upgrades = new Map(models.upgradeModel.upgrades.map((upgrade) => [upgrade.id, upgrade]))
  let resolved = 0
  for (const table of Object.values(models.goalsAccount)) {
    for (const entry of table.entries.filter((item) => item.upgrade)) {
      const upgrade = upgrades.get(entry.upgrade)
      assert.ok(upgrade, `${entry.id}: unknown upgrade ${entry.upgrade}`)
      const saveField = entry.upgradePart ? upgrade[entry.upgradePart].saveField : upgrade.saveField
      assert.equal(saveField, entry.field, entry.id)
      assert.ok(requiredNames.has(saveField), saveField)
      resolved += 1
    }
  }
  assert.ok(resolved >= 50)
  const upgradeFields = planFields(models.upgradeModel).levels
  for (const field of upgradeFields) assert.equal(accountOf(field).kind, 'level', field)
})

test('the derived list follows the model: a new account term, hero attribute, perk or map adds its fields', () => {
  const changed = copy()
  changed.goalsAccount.gold.entries.push(
    { id: 'x:level', goal: 'gold', method: 'm', field: 'levelExtraTest', op: 'mulLinear' },
    { id: 'x:flag', goal: 'gold', method: 'm', field: 'flagExtraTest', op: 'flagMul' },
    { id: 'x:list', goal: 'gold', method: 'm', field: 'listExtraTest', op: 'flagAdd', index: 3 },
  )
  changed.aggregation.extraTerms = [
    { id: 'a', level: 'account', perLevel: 0.1, reads: 'bt::aggLevelTest' },
    { id: 'b', level: 'account', value: 2, reads: 'bt::aggFlagTest' },
    { id: 'c', loads: 'bt::loadsOpenTest' },
  ]
  changed.aggregation.notes = [...changed.aggregation.notes, 'only while bt.noteGateTest is on']
  changed.goals.notModelled = [...changed.goals.notModelled, { id: 'x', reason: 'a write to bt::resGold_big is not a read' }]
  changed.heroAttributes.rankAttributes.rankExtraTest = { scope: 'personal' }
  changed.heroAttributes.ascension.ascExtraTest = { scope: 'personal' }
  changed.goalsMaps.mapPerks.perks.push({ perk: 'map1_extra', enumIndex: 99, onMapNum: 0, levelField: 'map1Perks_extraTest' })
  changed.goalsMaps.placementBonuses.bonuses.push({ bonus: 'extra', enumIndex: 99, levelField: 'map{N}Slots_extraTest' })
  const next = deriveTeamFields(changed)
  const names = new Set(requiredTeamSaveFields(changed).map((name) => name.replace(/\[\d+\]$/, '')))
  for (const name of [
    'levelExtraTest', 'flagExtraTest', 'listExtraTest', 'aggLevelTest', 'aggFlagTest', 'loadsOpenTest', 'map1Perks_extraTest',
    'map1Slots_extraTest', 'map7Slots_extraTest', 'noteGateTest',
  ]) assert.ok(names.has(name), name)
  assert.ok(!names.has('resGold_big'), 'an excluded name stays out')
  assert.deepEqual(['levelExtraTest', 'flagExtraTest', 'listExtraTest', 'aggLevelTest', 'aggFlagTest', 'loadsOpenTest'].map((name) => accountOf(name, next).kind),
    ['level', 'flag', 'list', 'level', 'flag', 'open'])
  assert.deepEqual(accountOf('listExtraTest', next).indexes, [3])
  assert.ok(requiredTeamSaveFields(changed).includes('listExtraTest[3]'))
  assert.ok(next.hero.rankAttributes.includes('rankExtraTest') && next.hero.ascensionAttributes.includes('ascExtraTest'))
  for (const name of ['levelExtraTest', 'aggLevelTest', 'map1Perks_extraTest']) assert.ok(!requiredNames.has(name), `${name} leaked into the shipped list`)
})

test('the derived list follows the model: a term that is removed takes its field with it', () => {
  const others = new Set()
  const { upgradeModel, goalsAccount, ...tables } = models
  const found = { save: new Set(), hero: new Set() }
  for (const table of Object.values(tables)) scan(table, '', found)
  planFields(upgradeModel).levels.forEach((field) => others.add(field))
  const onlyHere = Object.values(goalsAccount).flatMap((table) => table.entries).find((entry) => !found.save.has(entry.field) && !others.has(entry.field))
  assert.ok(onlyHere, 'a goals-account field no other table reads')
  const changed = copy()
  for (const table of Object.values(changed.goalsAccount)) table.entries = table.entries.filter((entry) => entry.field !== onlyHere.field)
  assert.ok(requiredNames.has(onlyHere.field))
  assert.ok(!requiredTeamSaveFields(changed).some((name) => name.replace(/\[\d+\]$/, '') === onlyHere.field))
})

test('an op the account layer does not know, an unknown upgrade id and a conflicting kind are errors', () => {
  const op = copy()
  op.goalsAccount.gold.entries.push({ id: 'x', field: 'opExtraTest', op: 'newOp' })
  assert.throws(() => deriveTeamFields(op), /newOp/)

  const missing = copy()
  missing.goalsAccount.gold.entries.push({ id: 'x', field: 'upgradeExtraTest', op: 'mulLinear', upgrade: 'no.such.upgrade' })
  assert.throws(() => deriveTeamFields(missing), /no\.such\.upgrade/)

  const mismatch = copy()
  mismatch.goalsAccount.gold.entries.push({ id: 'x', field: 'notTheField', op: 'mulLinear', upgrade: mismatch.upgradeModel.upgrades[0].id })
  assert.throws(() => deriveTeamFields(mismatch), /notTheField/)

  const conflict = copy()
  conflict.goalsAccount.gold.entries.push({ id: 'x', field: 'researchKillGold1', op: 'flagMul' })
  assert.throws(() => deriveTeamFields(conflict), /researchKillGold1/)
})

test('the derived list is sorted, without duplicates, and the same for the same model', () => {
  assert.deepEqual(required, [...new Set(required)].sort())
  assert.deepEqual(deriveTeamFields(models).account.map((entry) => entry.field), fields.account.map((entry) => entry.field))
  assert.deepEqual(fields.account.map((entry) => entry.field), [...new Set(fields.account.map((entry) => entry.field))].sort())
})
