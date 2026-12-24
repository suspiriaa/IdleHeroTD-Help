// A made-up v17 save for the save:heroes tests: one prefab entry per hero (index = HeroId, the
// entries' own heroId is 0 as in the game's save), an active list, a removed list and a few map
// presets whose entries carry no rank. Every value is synthetic.
import { hiddenInt, obscuredInt } from '../helpers/save.mjs'

const PRESET_COUNT = 9

/** Rank of hero `heroIndex` in the fixture: distinct per hero, so a wrong index shows. */
export const fixtureRank = (heroIndex) => 100 + heroIndex * 7

function prefabEntry(heroIndex) {
  return JSON.stringify({
    heroId: 0,
    combatStyle: 0,
    numCards: heroIndex % 4,
    rank: hiddenInt(fixtureRank(heroIndex)),
    ascensionLevel: obscuredInt(heroIndex % 3),
    highestRankBeforeAscension: fixtureRank(heroIndex) + 1,
  })
}

/** One hero of a team (active list, removed list or preset), as the game stores it. */
export function memberEntry({ heroId, combatStyle, placementNum, level = 10 }) {
  return JSON.stringify({ heroId, placementNum, level: obscuredInt(level), combatStyle, rangeSlider: 1 })
}

/**
 * The save: `heroCount` prefab entries, the given active members, and for each map in `presets`
 * the members of its presets (preset n at index n - 1; the presets not given are empty).
 */
export function buildV17HeroSave({ heroCount, active = [], removed = [], presets = {} }) {
  const save = {
    lastVersionPlayed: 17.03,
    onMapNum: 2,
    onWaveNum: hiddenInt(4321),
    playerLevel: obscuredInt(55),
    listHeroDataPrefabs: Array.from({ length: heroCount }, (_, heroIndex) => prefabEntry(heroIndex)),
    listHeroDataActive: active.map(memberEntry),
    listHeroDataRemoved: removed.map(memberEntry),
  }
  for (const [mapIndex, mapPresets] of Object.entries(presets)) {
    for (let preset = 1; preset <= PRESET_COUNT; preset += 1) {
      save[`map${mapIndex}Preset${preset}HeroData`] = (mapPresets[preset - 1] ?? []).map(memberEntry)
    }
  }
  return save
}
