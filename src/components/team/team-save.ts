// The team part of a loaded save, read once when the save is decoded (personal fields are already
// dropped there): the team account and, map by map, the saved presets (those that can be read, with their
// settings, and those that cannot, with the reason). Only these derived values are kept, not the save. A
// map whose presets cannot be read at all has null, so the search runs without them; a save whose team
// account cannot be read has no team part, which leaves the upgrade guide untouched.
import { readMapPresets } from '../../lib/team-account/presets'
import { readTeamAccount } from '../../lib/team-account/read'
import type { MapPresets, TeamAccount, TeamGameData, TeamModels } from '../../lib/team-account/types'
import type { RawSave } from '../../lib/save/types'

export interface TeamSave {
  account: TeamAccount
  /**
   * By map index: the non-empty presets, read and unreadable (both lists empty: no preset saved), or null
   * when the map's presets cannot be read at all.
   */
  presets: Readonly<Record<number, MapPresets | null>>
}

function presetsOf(raw: RawSave, mapIndex: number, models: TeamModels, gameData: TeamGameData): MapPresets | null {
  try {
    return readMapPresets(raw, mapIndex, gameData, models)
  } catch {
    // The map's preset lists or its list of slots are missing: the comparison says so with a fixed line.
    return null
  }
}

/** The team account and the presets of each map; null when the team account cannot be read. */
export function readTeamSave(raw: RawSave, models: TeamModels, gameData: TeamGameData, mapIndexes: ReadonlyArray<number>): TeamSave | null {
  let account: TeamAccount
  try {
    account = readTeamAccount(raw, models, gameData)
  } catch {
    // The error may name fields of the save; the screen shows a fixed line and searches with a new account.
    return null
  }
  return { account, presets: Object.fromEntries(mapIndexes.map((mapIndex) => [mapIndex, presetsOf(raw, mapIndex, models, gameData)])) }
}
