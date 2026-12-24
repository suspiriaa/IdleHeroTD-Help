// What the "what to do now" section measures, from the loaded save: the map in play and its saved presets (with
// their settings), the map's default preset, the placed copies of the run with the cost of their next level, and
// the level cost helper ci.bhy (economy accountParams). Pure; the hook (useNextSteps.ts) sends it to the worker.
import type { MapPresets, TeamAccount } from '../../lib/team-account/types'
import { accountParams } from '../../lib/economy/value'
import type { EconomyModel } from '../../lib/economy/types'
import type { PresetTeam } from '../../lib/next-steps/gains'
import type { ActiveCopy } from '../../lib/next-steps/steps'
import type { ProgressSave } from '../../lib/next-steps/types'
import type { AccountState } from '../../lib/save/types'
import type { TeamSave } from '../team/team-save'

export interface NextStepsInput {
  mapIndex: number
  account: TeamAccount
  presets: PresetTeam[]
  /** The map's default preset (1 to 9), 0 for none or when the save's progress part could not be read. */
  defaultPreset: number
  activeCopies: ActiveCopy[]
  bhy: number
}

/** Why there is nothing to measure: no team part in the save, or the map's presets could not be read. */
export type NextStepsGap = 'noTeam' | 'presetsUnread'

const presetTeams = (read: MapPresets): PresetTeam[] =>
  read.presets.map((preset) => ({
    preset: preset.preset,
    members: preset.members.map(({ heroId, style, slot, skillSupport, rangeSlider }) => ({ heroId, style, slot, skillSupport, rangeSlider })),
  }))

/** The input of the map in play, or the gap that keeps the section from measuring. */
export function nextStepsInput(
  account: AccountState, team: TeamSave | null, progress: ProgressSave | null, model: EconomyModel, heroIds: ReadonlyArray<{ id: string }>,
): NextStepsInput | NextStepsGap {
  if (!team) return 'noTeam'
  const mapIndex = progress?.mapIndex ?? account.progress.mapIndex
  const read = team.presets[mapIndex]
  if (!read) return 'presetsUnread'
  return {
    mapIndex,
    account: team.account,
    presets: presetTeams(read),
    defaultPreset: progress?.defaultPresets[mapIndex] ?? 0,
    activeCopies: account.activeHeroes.map((hero) => {
      const id = heroIds[hero.heroId]?.id
      if (id === undefined) throw new RangeError(`no hero with HeroId ${hero.heroId}`)
      return { heroId: id, level: hero.level, levelCostLog10: hero.levelCostLog10 }
    }),
    bhy: accountParams(account, model).bhd,
  }
}
