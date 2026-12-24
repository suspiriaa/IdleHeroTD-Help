// The hero types of the account, from the two hero lists of the save: `listHeroDataPrefabs` (one
// entry per HeroId, persistent: rank, attributes, ascension, mastery) and `listHeroDataActive` (the
// heroes of the current run, with their levels).
import type { HeroLists } from '../save/heroes'
import { FIXED_FIELDS } from '../save/model-fields'
import { readBigLog10, readInteger } from '../save/obscured'
import { SaveFieldError } from '../save/types'
import type { HeroFields } from './fields'
import type { HeroState, TeamGameData } from './types'
import { badShape } from './validate'

const PREFAB_LIST = FIXED_FIELDS.heroPrefabs
const ACTIVE_LIST = FIXED_FIELDS.activeHeroes
/** The fields of an active entry the account reads: which hero, and its level. */
const ACTIVE_ID = 'heroId'
const ACTIVE_LEVEL = 'level'
/** The level damage of an active entry (BigDouble), read when the entry carries it. */
const ACTIVE_LEVEL_DPS = 'levelDps_big'
/** The attribute presets of a hero are `_p1` to `_p3`; an unset (0) preset is the first. */
const FIRST_PRESET = 1
const LAST_PRESET = 3

type Entry = Record<string, unknown>

const lacks = (entry: Entry, field: string): boolean => !Object.hasOwn(entry, field)

function presetNumber(stored: number): number | null {
  const preset = stored === 0 ? FIRST_PRESET : stored
  return Number.isInteger(preset) && preset >= FIRST_PRESET && preset <= LAST_PRESET ? preset : null
}

// The attribute preset of an entry, or null while the entry does not say (a missing field, a value
// of the wrong shape or an odd number): the missing field is reported by heroEntryGaps, the others by
// readPreset.
function presetOf(entry: Entry, field: string): number | null {
  try {
    return presetNumber(readInteger(entry[field], field))
  } catch (error) {
    if (error instanceof SaveFieldError) return null
    throw error
  }
}

function gapsOf(list: string, entries: Entry[], names: (entry: Entry) => string[]): string[] {
  const missing = new Set<string>()
  for (const entry of entries) {
    for (const name of names(entry)) if (lacks(entry, name)) missing.add(`${list}[].${name}`)
  }
  return [...missing]
}

/** Fields an entry of the hero lists lacks, as `list[].field`. A hero's attributes are those of its preset in use. */
export function heroEntryGaps(lists: HeroLists, hero: HeroFields): string[] {
  const fixed = [hero.rank, hero.mastery, hero.ascension, hero.preset, hero.cards, ...hero.ascensionAttributes]
  return [
    ...gapsOf(PREFAB_LIST, lists.prefabs, (entry) => {
      const preset = presetOf(entry, hero.preset)
      return [...fixed, ...(preset === null ? [] : hero.rankAttributes.map((name) => `${name}_p${preset}`))]
    }),
    ...gapsOf(ACTIVE_LIST, lists.active, () => [ACTIVE_ID, ACTIVE_LEVEL]),
  ]
}

function readPreset(entry: Entry, field: string, label: string): number {
  const preset = presetNumber(readInteger(entry[field], label))
  if (preset === null) throw badShape(label, `an attribute preset from ${FIRST_PRESET} to ${LAST_PRESET}, or 0 for none`)
  return preset
}

interface ActiveLevels {
  /** By HeroId: the highest level among the hero's active copies; undefined for a hero that is not active. */
  byHero: Array<number | undefined>
  /** By HeroId: log10 of the level damage of that copy (the first one with the highest level), when finite. */
  dpsByHero: Array<number | undefined>
  /** The highest level among the active heroes; 0 when none is active (no run yet). */
  runLevel: number
}

// The level damage of an active entry as a finite log10, or undefined when the entry has none.
function levelDpsOf(entry: Entry, label: string): number | undefined {
  if (lacks(entry, ACTIVE_LEVEL_DPS)) return undefined
  const log10 = readBigLog10(entry[ACTIVE_LEVEL_DPS], `${label}.${ACTIVE_LEVEL_DPS}`)
  return Number.isFinite(log10) ? log10 : undefined
}

function activeLevels(lists: HeroLists, gameData: TeamGameData): ActiveLevels {
  const byHero: Array<number | undefined> = gameData.heroes.map(() => undefined)
  const dpsByHero: Array<number | undefined> = gameData.heroes.map(() => undefined)
  lists.active.forEach((entry, at) => {
    const label = `${ACTIVE_LIST}[${at}]`
    const heroId = readInteger(entry[ACTIVE_ID], `${label}.${ACTIVE_ID}`)
    if (!Number.isInteger(heroId) || heroId < 0 || heroId >= gameData.heroes.length) {
      throw badShape(`${label}.${ACTIVE_ID}`, `a HeroId of the game data, 0 to ${gameData.heroes.length - 1} (got ${heroId})`)
    }
    const level = readInteger(entry[ACTIVE_LEVEL], `${label}.${ACTIVE_LEVEL}`)
    if (byHero[heroId] === undefined || level > (byHero[heroId] ?? 0)) dpsByHero[heroId] = levelDpsOf(entry, label)
    byHero[heroId] = Math.max(byHero[heroId] ?? level, level)
  })
  const levels = byHero.filter((level): level is number => level !== undefined)
  return { byHero, dpsByHero, runLevel: levels.length > 0 ? Math.max(...levels) : 0 }
}

/** The cards held of a hero type: a whole number from 0. */
function readCards(entry: Entry, field: string, label: string): number {
  const cards = readInteger(entry[field], `${label}.${field}`)
  if (!Number.isInteger(cards) || cards < 0) throw badShape(`${label}.${field}`, 'a card count, a whole number from 0')
  return cards
}

function readAttributes(entry: Entry, hero: HeroFields, preset: number, label: string): Record<string, number> {
  const attributes: Record<string, number> = {}
  for (const name of hero.rankAttributes) attributes[name] = readInteger(entry[`${name}_p${preset}`], `${label}.${name}_p${preset}`)
  for (const name of hero.ascensionAttributes) attributes[name] = readInteger(entry[name], `${label}.${name}`)
  return attributes
}

export interface HeroStates {
  heroes: Record<string, HeroState>
  /** The level of the run: the highest among the active heroes, 0 without any. */
  runLevel: number
}

/**
 * The state of every hero type, keyed by hero id, and the level of the run. The list index of a prefab
 * entry is the HeroId (the entries themselves all carry 0). A hero that is active has its own level
 * (even 0); one that is not has the level of the run.
 */
export function readHeroStates(lists: HeroLists, hero: HeroFields, gameData: TeamGameData): HeroStates {
  const { byHero, dpsByHero, runLevel } = activeLevels(lists, gameData)
  const states: Record<string, HeroState> = {}
  lists.prefabs.forEach((entry, at) => {
    const label = `${PREFAB_LIST}[${at}]`
    const rank = readInteger(entry[hero.rank], `${label}.${hero.rank}`)
    const preset = readPreset(entry, hero.preset, `${label}.${hero.preset}`)
    const heroId = gameData.heroes[at].id
    states[heroId] = {
      heroId,
      owned: rank > 0,
      rank,
      level: byHero[at] ?? runLevel,
      ...(dpsByHero[at] === undefined ? {} : { levelDpsLog10: dpsByHero[at] }),
      masteryLevel: readInteger(entry[hero.mastery], `${label}.${hero.mastery}`),
      ascensionLevel: readInteger(entry[hero.ascension], `${label}.${hero.ascension}`),
      cards: readCards(entry, hero.cards, label),
      attributes: readAttributes(entry, hero, preset, label),
    }
  })
  return { heroes: states, runLevel }
}
