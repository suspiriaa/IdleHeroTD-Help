import { gameData, mapData } from '../app-data'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import type { GoalKey } from './format'
import { GoalPicker } from './GoalPicker'
import { MapPicker } from './MapPicker'
import { RankPicker } from './RankPicker'
import { StepTitle } from './StepTitle'
import type { TeamSaveStatus } from './team/account-state'
import { AccountStep } from './team/AccountStep'
import { FarmWaveField } from './team/FarmWaveField'

/** The choices of the team screen besides the account and the farm wave. */
export interface TeamSettings {
  goal: GoalKey
  mapIndex: number
  /** Rank of every hero of a new account (the search without a save). */
  rank: number
  /** Level of every hero of a new account. */
  level: number
}

export interface AccountSetup {
  /** The shared save's state for the account step (account-state.ts). */
  saveStatus: TeamSaveStatus
  teamReadable: boolean
  /** The search runs with the save's account. */
  withSave: boolean
  useSave: boolean
  onUseSave: (useSave: boolean) => void
  /** The line on a save of another game version than the data (version-note.ts); null for none. */
  versionNote: string | null
}

export interface WaveSetup {
  wave: number
  savedWave: number | null
  defaultWave: number
  onCommit: (wave: number) => void
}

interface SetupPanelProps {
  lang: Lang
  settings: TeamSettings
  onChange: (patch: Partial<TeamSettings>) => void
  account: AccountSetup
  farmWave: WaveSetup
}

/** With the save's account the ranks and levels are the save's: the rank step says so instead of asking. */
function RankFromSave({ lang, step }: { lang: Lang; step: number }) {
  return (
    <section className="step" aria-labelledby="step-rank">
      <StepTitle id="step-rank" number={step} text={t(lang, 'rank.title')} />
      <p className="account-box account-box__note">{t(lang, 'account.fromSave')}</p>
    </section>
  )
}

/** The setup steps: goal, map, account, hero rank (with hero level) for a new account, farm wave. */
export function SetupPanel({ lang, settings, onChange, account, farmWave }: SetupPanelProps) {
  return (
    <div className="panel setup">
      <GoalPicker lang={lang} goal={settings.goal} onChange={(goal) => onChange({ goal })} />
      <MapPicker lang={lang} maps={mapData.maps} mapIndex={settings.mapIndex} onChange={(mapIndex) => onChange({ mapIndex })} />
      <AccountStep
        lang={lang}
        step={3}
        saveStatus={account.saveStatus}
        teamReadable={account.teamReadable}
        useSave={account.useSave}
        onUseSave={account.onUseSave}
        versionNote={account.versionNote}
      />
      {account.withSave ? (
        <RankFromSave lang={lang} step={4} />
      ) : (
        <RankPicker
          lang={lang}
          step={4}
          rank={settings.rank}
          onRankChange={(rank) => onChange({ rank })}
          level={settings.level}
          levels={gameData.milestoneLevels}
          onLevelChange={(level) => onChange({ level })}
          rankOptions={gameData.rankOptions}
          styleUnlockRanks={gameData.combatStyleUnlockRanks}
        />
      )}
      <FarmWaveField lang={lang} step={5} {...farmWave} />
    </div>
  )
}
