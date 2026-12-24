// Synthetic saves for the team account tests: every field the account layer reads, with made-up
// values that differ from field to field, so a field read into the wrong place shows. The field
// names come from the derived field list (the thing under test); the values are never real.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../helpers/env.mjs'
import { bigDouble, hiddenBool, hiddenInt, obscuredBool, obscuredInt } from '../helpers/save.mjs'

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

const TEAM_MODEL_TABLES = {
  styles: 'styles',
  aggregation: 'aggregation',
  heroAttributes: 'hero-attributes',
  skills: 'skills',
  skillsDamage: 'skills-damage',
  skillsEconomy: 'skills-economy',
  skillsSupport: 'skills-support',
  skillMastery: 'skill-mastery',
  skillPower: 'skill-power',
  skillTiming: 'skill-timing',
  goals: 'goals',
  goalsInputs: 'goals-inputs',
  goalsMaps: 'goals-maps',
  goalsWaves: 'goals-waves',
  goalsPvpBoss: 'goals-pvp-boss',
}
const GOALS_ACCOUNT_IDS = ['gold', 'exp', 'energy', 'damage', 'other']

/** The model tables as the account layer takes them. */
export function loadTeamModels() {
  const models = Object.fromEntries(
    Object.entries(TEAM_MODEL_TABLES).map(([key, file]) => [key, readJson('pipeline', 'team-model', `${file}.json`)]),
  )
  models.goalsAccount = Object.fromEntries(
    GOALS_ACCOUNT_IDS.map((id) => [id, readJson('pipeline', 'team-model', `goals-account-${id}.json`)]),
  )
  models.upgradeModel = readJson('pipeline', 'upgrade-model.json')
  return models
}

export const loadGameData = () => readJson('src', 'data', 'game-data.json')

export const PREFAB_LIST = 'listHeroDataPrefabs'
export const ACTIVE_LIST = 'listHeroDataActive'
export const DECOY_PRESET_NAME = 'FAKE-PRESET-NAME-0006'
/** Rank given to every hero, except the unowned one. */
export const rankOf = (heroId) => 1000 + 10 * heroId
export const UNOWNED_HERO = 5
/** The attribute preset in use by hero id: 0 (unset, counts as 1), 1, 2, 3. */
export const presetOf = (heroId) => heroId % 4
export const effectivePreset = (heroId) => presetOf(heroId) || 1
export const attributeValue = (heroId, preset, at) => heroId * 1000 + preset * 100 + at
export const ascensionValue = (heroId, at) => heroId * 10 + at + 1
export const masteryOf = (heroId) => (heroId * 3) % 17
export const ascensionLevelOf = (heroId) => heroId % 5
/** The cards held of each hero (numCards): none for the unowned hero, else 1 to 3. */
export const cardsOf = (heroId) => (heroId === UNOWNED_HERO ? 0 : (heroId % 3) + 1)
/**
 * Active copies: hero 3 twice, the larger level first (so "the last copy wins" fails), 14 and 29
 * once, and hero 20 at level 0 (active at level 0 is not the same as not active).
 */
export const ACTIVE_COPIES = [
  { heroId: 3, level: 9000 },
  { heroId: 14, level: 200 },
  { heroId: 3, level: 7013 },
  { heroId: 29, level: 55 },
  { heroId: 20, level: 0 },
]
/** The level of the run: the highest among the active copies. */
export const RUN_LEVEL = 9000
export const BEST_WAVE = 4567
/** The wave of the synthetic run and its shield pair (strong, weak hero classes). */
export const CURRENT_WAVE = 3456
export const STRONG_CLASS = 2
export const WEAK_CLASS = 0
/** Fixed number fields of the save the reader takes as they are, by value. */
const FIXED_NUMBERS = { statHighestWave: BEST_WAVE, onWaveNum: CURRENT_WAVE, strongDmgType: STRONG_CLASS, weakDmgType: WEAK_CLASS }

const BIG_SUFFIX = '_big'
const STORED_BIG = { mantissa: 1.5, exponent: 10 }

// How a number is stored: plain, as an Obscured fake value, or hidden behind the key.
function encodeInt(value, at, mode) {
  if (mode === 'plain') return value
  if (at % 3 === 0) return hiddenInt(value)
  return at % 3 === 1 ? obscuredInt(value) : value
}

function encodeBool(value, at, mode) {
  if (mode === 'plain') return value
  if (at % 3 === 0) return hiddenBool(value)
  return at % 3 === 1 ? obscuredBool(value) : value
}

// An open field is stored as a boolean, a list of booleans or a number, so every branch of the reader
// for such a field runs.
function openEntry(field, at, mode, expected) {
  if (!Object.hasOwn(FIXED_NUMBERS, field) && at % 3 === 0) {
    const value = at % 2 === 0
    expected.flags[field] = value
    return encodeBool(value, at, mode)
  }
  if (!Object.hasOwn(FIXED_NUMBERS, field) && at % 7 === 0) {
    const values = [true, false, at % 2 === 0]
    values.forEach((value, index) => { expected.flags[`${field}[${index}]`] = value })
    return values
  }
  if (field.endsWith(BIG_SUFFIX)) return bigEntry(field, expected)
  expected.levels[field] = 100 + at
  return encodeInt(100 + at, at, mode)
}

function bigEntry(field, expected) {
  expected.levels[field] = Math.log10(STORED_BIG.mantissa) + STORED_BIG.exponent
  return bigDouble(STORED_BIG.mantissa, STORED_BIG.exponent)
}

function accountEntry(entry, at, mode, expected) {
  const { field, kind, indexes } = entry
  if (kind === 'open') return openEntry(field, at, mode, expected)
  if (kind === 'flag') {
    const value = at % 2 === 0
    expected.flags[field] = value
    return encodeBool(value, at, mode)
  }
  if (kind === 'list') {
    const length = Math.max(...indexes, 0) + 3
    const values = Array.from({ length }, (_, index) => (index + at) % 2 === 0)
    values.forEach((value, index) => { expected.flags[`${field}[${index}]`] = value })
    return values
  }
  if (field.endsWith(BIG_SUFFIX)) return bigEntry(field, expected)
  expected.levels[field] = 100 + at
  return encodeInt(100 + at, at, mode)
}

function heroEntries(fields, mode) {
  const { hero } = fields
  const prefabs = Array.from({ length: 42 }, (_, heroId) => {
    const entry = {
      // The prefab entries all carry heroId 0 in a real save: the list index is the id.
      heroId: 0,
      level: 1,
      numCards: encodeInt(cardsOf(heroId), heroId + 3, mode),
      highestRankBeforeAscension: 0,
      presetName_p1: DECOY_PRESET_NAME,
      [hero.rank]: encodeInt(heroId === UNOWNED_HERO ? 0 : rankOf(heroId), heroId, mode),
      [hero.mastery]: encodeInt(masteryOf(heroId), heroId + 1, mode),
      [hero.ascension]: encodeInt(ascensionLevelOf(heroId), heroId + 2, mode),
      [hero.preset]: presetOf(heroId),
    }
    hero.rankAttributes.forEach((name, at) => {
      entry[name] = 999999
      for (const preset of [1, 2, 3]) entry[`${name}_p${preset}`] = attributeValue(heroId, preset, at)
    })
    hero.ascensionAttributes.forEach((name, at) => { entry[name] = ascensionValue(heroId, at) })
    return JSON.stringify(entry)
  })
  const active = ACTIVE_COPIES.map(({ heroId, level }, at) => JSON.stringify({
    heroId, level: encodeInt(level, at, mode), currRunFreeLevels: 0,
  }))
  return { prefabs, active }
}

// A perk level field that an account term reads too (the astral groups) keeps the account value.
function mapFields(map, mode, expected, taken) {
  const raw = {}
  const perkEnums = map.perks.slice(0, 2).map((perk) => perk.enumIndex)
  if (map.equipped) raw[map.equipped] = perkEnums
  expected.mapPerksEquipped[map.mapIndex] = map.equipped ? map.perks.slice(0, 2).map((perk) => perk.perk) : []
  const bonuses = map.slotLevels
  const slots = Array.from({ length: 10 }, (_, slot) => (slot % 3 === 0 ? map.empty.enumIndex : bonuses[slot % bonuses.length].enumIndex))
  raw[map.slotsEquipped] = slots
  const levelOf = (bonus) => 10 * (map.mapIndex + 1) + bonus.enumIndex
  bonuses.forEach((bonus, at) => { raw[bonus.levelField] = encodeInt(levelOf(bonus), at, mode) })
  expected.placementSlots[map.mapIndex] = slots.map((value) => {
    const bonus = bonuses.find((entry) => entry.enumIndex === value)
    return bonus ? { bonus: bonus.bonus, level: levelOf(bonus) } : { bonus: map.empty.bonus, level: 0 }
  })
  map.perks.forEach((perk, at) => {
    if (taken.has(perk.levelField)) {
      expected.mapPerkLevels[perk.perk] = expected.levels[perk.levelField]
      return
    }
    const level = (perk.enumIndex % 4) - 1
    raw[perk.levelField] = encodeInt(level, at, mode)
    expected.mapPerkLevels[perk.perk] = level
  })
  return raw
}

/**
 * A save with every field the account layer reads, and the account it must give.
 * @param fields the derived field list (deriveTeamFields)
 * @param mode 'mixed' stores some numbers as Obscured values, 'plain' stores them plainly
 */
export function buildSyntheticSave(fields, { mode = 'mixed' } = {}) {
  const expected = { levels: {}, flags: {}, mapPerksEquipped: {}, mapPerkLevels: {}, placementSlots: {} }
  const raw = {}
  fields.account.forEach((entry, at) => { raw[entry.field] = accountEntry(entry, at, mode, expected) })
  // The waves and the shield pair are fixed fields too; a model table may name them as well.
  for (const [field, value] of Object.entries(FIXED_NUMBERS)) {
    raw[field] = encodeInt(value, 1, mode)
    if (Object.hasOwn(expected.levels, field)) expected.levels[field] = value
  }
  const taken = new Set(Object.keys(raw))
  for (const map of fields.maps) Object.assign(raw, mapFields(map, mode, expected, taken))
  const { prefabs, active } = heroEntries(fields, mode)
  raw[PREFAB_LIST] = prefabs
  raw[ACTIVE_LIST] = active
  return { raw, expected }
}

/** The level a preset stores for a hero: it differs from hero to hero. */
export const presetLevelOf = (heroId) => 100 + 7 * heroId

/** The targeting settings a preset entry stores (cp::bmf): attacking at the full range, no other setting. */
export const PRESET_SETTINGS = Object.freeze({
  targetSkillSupport: false, rangeSlider: 1, targetNoSkills: false, targetSkillBossesOnly: false, targetFocusBosses: false,
})

/** A preset entry the way the game stores it; `settings` replaces some of PRESET_SETTINGS. */
export const presetEntry = (heroId, placementNum, combatStyle, mode = 'plain', level = presetLevelOf(heroId), settings = {}) => JSON.stringify({
  heroId,
  placementNum: encodeInt(placementNum, 0, mode),
  level: mode === 'plain' ? obscuredInt(level) : hiddenInt(level),
  combatStyle: encodeInt(combatStyle, 0, mode),
  ...PRESET_SETTINGS,
  ...settings,
  presetName_p1: DECOY_PRESET_NAME,
})
