// The hero lists of the save. `listHeroDataActive` (the heroes of the current run) and
// `listHeroDataPrefabs` (one entry per hero, index = HeroId) hold JSON strings, one per hero.
import { FIXED_FIELDS } from './model-fields'
import { readBigLog10, readInteger } from './obscured'
import { SaveFieldError } from './types'
import type { ActiveHero, HeroClassSource, RawSave } from './types'

type HeroEntry = Record<string, unknown>

export interface HeroLists {
  active: HeroEntry[]
  prefabs: HeroEntry[]
}

export interface RankValues {
  heroRankSum: number
  maxRankBeforeAscension: number
}

const ACTIVE_LIST = FIXED_FIELDS.activeHeroes
const PREFAB_LIST = FIXED_FIELDS.heroPrefabs
const ACTIVE_ENTRY_FIELDS = ['heroId', 'level', 'currRunFreeLevels', 'levelDps_big', 'levelCost_big']
const PREFAB_ENTRY_FIELDS = ['rank', 'numCards', 'highestRankBeforeAscension']

function badEntry(label: string, expected: string): SaveFieldError {
  return new SaveFieldError('bad-shape', [label], `${label}: expected ${expected}`)
}

export function parseEntry(value: unknown, label: string): HeroEntry {
  if (typeof value !== 'string') throw badEntry(label, 'a JSON string')
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw badEntry(label, 'a JSON string holding one hero')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw badEntry(label, 'a JSON object for one hero')
  return parsed as HeroEntry
}

export function parseList(raw: RawSave, field: string): HeroEntry[] {
  const list = raw[field]
  if (!Array.isArray(list)) throw badEntry(field, 'a list of JSON strings')
  return list.map((value, at) => parseEntry(value, `${field}[${at}]`))
}

/** Both hero lists parsed, or null while either list is absent (the caller reports the absent field). */
export function parseHeroLists(raw: RawSave): HeroLists | null {
  if (!Object.hasOwn(raw, ACTIVE_LIST) || !Object.hasOwn(raw, PREFAB_LIST)) return null
  return { active: parseList(raw, ACTIVE_LIST), prefabs: parseList(raw, PREFAB_LIST) }
}

function entryGaps(list: string, entries: HeroEntry[], fields: string[]): string[] {
  return fields.filter((field) => entries.some((entry) => !Object.hasOwn(entry, field))).map((field) => `${list}[].${field}`)
}

/** Needed hero fields that some entry lacks, as `list[].field`. */
export function heroEntryGaps(lists: HeroLists): string[] {
  return [
    ...entryGaps(ACTIVE_LIST, lists.active, ACTIVE_ENTRY_FIELDS),
    ...entryGaps(PREFAB_LIST, lists.prefabs, PREFAB_ENTRY_FIELDS),
  ]
}

/**
 * The join between the save and the game data. The save numbers heroes by HeroId, and so does the
 * order of listHeroDataPrefabs (one entry per HeroId). The game data lists its heroes in HeroId order
 * too: scripts/extract-master-data.py sorts them by heroIdIndex and scripts/pipeline/build-game-data.mjs
 * keeps that order. So hero N of the game data is HeroId N and prefab entry N. The data carries no id
 * field of its own, so the one thing checkable here is that both lists have the same length; a save of
 * a build with more or fewer heroes than the shipped data is refused.
 */
export function checkHeroJoin(lists: HeroLists, gameData: HeroClassSource): void {
  const saved = lists.prefabs.length
  const known = gameData.heroes.length
  if (saved !== known) {
    throw new SaveFieldError(
      'bad-shape',
      [PREFAB_LIST],
      `${PREFAB_LIST} has ${saved} heroes but the game data lists ${known}; the data does not match this save's build`,
    )
  }
}

function readActiveHero(entry: HeroEntry, at: number, gameData: HeroClassSource): ActiveHero {
  const label = `${ACTIVE_LIST}[${at}]`
  const heroId = readInteger(entry.heroId, `${label}.heroId`)
  const hero = Number.isInteger(heroId) ? gameData.heroes[heroId] : undefined
  if (!hero) throw badEntry(`${label}.heroId`, `a HeroId of the game data, 0 to ${gameData.heroes.length - 1} (got ${heroId})`)
  return {
    heroId,
    heroClassIndex: hero.heroClassIndex,
    level: readInteger(entry.level, `${label}.level`),
    freeLevels: readInteger(entry.currRunFreeLevels, `${label}.currRunFreeLevels`),
    levelDpsLog10: readBigLog10(entry.levelDps_big, `${label}.levelDps_big`),
    levelCostLog10: readBigLog10(entry.levelCost_big, `${label}.levelCost_big`),
  }
}

export function readActiveHeroes(lists: HeroLists, gameData: HeroClassSource): ActiveHero[] {
  return lists.active.map((entry, at) => readActiveHero(entry, at, gameData))
}

/** Rank of every hero. The entry's own heroId is not used: the prefab entries all carry 0. */
export function readHeroRanks(lists: HeroLists): number[] {
  return lists.prefabs.map((entry, at) => readInteger(entry.rank, `${PREFAB_LIST}[${at}].rank`))
}

/**
 * Values the ban rules and the mastery gate compare: the rank sum over the heroes that have cards
 * (ci::bdt) and the largest rank reached before an ascension over all heroes (ci::bds).
 */
export function readRankValues(lists: HeroLists): RankValues {
  const ranks = readHeroRanks(lists)
  let heroRankSum = 0
  let maxRankBeforeAscension = 0
  lists.prefabs.forEach((entry, at) => {
    const label = `${PREFAB_LIST}[${at}]`
    if (readInteger(entry.numCards, `${label}.numCards`) > 0) heroRankSum += ranks[at]
    maxRankBeforeAscension = Math.max(maxRankBeforeAscension, readInteger(entry.highestRankBeforeAscension, `${label}.highestRankBeforeAscension`))
  })
  return { heroRankSum, maxRankBeforeAscension }
}
