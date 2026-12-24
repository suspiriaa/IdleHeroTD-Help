import { useMemo, useState } from 'react'
import { evalGameData, gameData, mapData, teamModels } from '../app-data'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import type { LoadState } from './advisor/useSaveLoader'
import { Board } from './Board'
import { SetupPanel } from './SetupPanel'
import type { TeamSettings } from './SetupPanel'
import { SynergyCards } from './SynergyCards'
import { teamSaveStatus } from './team/account-state'
import { CompareCard } from './team/CompareCard'
import { FactorCards } from './team/FactorCards'
import { buildResultView, teamNamesOf } from './team/result-view'
import { DeepButton, SearchAnnouncer, SearchStatus } from './team/SearchStatus'
import { contextAccount, patchSettings, presetSeeds } from './team/search-plan'
import { defaultFarmWave, saveWaveFor } from './team/team-text'
import type { TeamSave } from './team/team-save'
import { saveVersionNote } from './team/version-note'
import { YieldCard } from './team/YieldCard'
import { useSelection } from './useSelection'
import { useTeamSearch } from './useTeamSearch'
import type { SearchJob } from './useTeamSearch'

// The first screen opens on these; the search for them starts as soon as the screen is opened.
const INITIAL_SETTINGS: TeamSettings = { goal: 'energy', mapIndex: 0, rank: 250, level: 2500 }

const NAMES = teamNamesOf(evalGameData)
const HERO_NAMES: ReadonlyMap<string, string> = new Map(evalGameData.heroes.map((hero) => [hero.id, hero.name]))

// A number per loaded save, so a search key tells two saves apart without reading them.
const saveIds = new WeakMap<TeamSave, number>()
let lastSaveId = 0
function saveIdOf(save: TeamSave): number {
  const known = saveIds.get(save)
  if (known !== undefined) return known
  lastSaveId += 1
  saveIds.set(save, lastSaveId)
  return lastSaveId
}

interface JobInput {
  settings: TeamSettings
  teamSave: TeamSave | null
  withSave: boolean
  farmWave: number
}

/** The search the settings ask for: the account (the save's, or a new one), the map's presets when a save is loaded. */
function jobOf({ settings, teamSave, withSave, farmWave }: JobInput): SearchJob {
  const { goal, mapIndex, rank, level } = settings
  const account = contextAccount({ save: withSave && teamSave ? teamSave.account : null, rank, level, farmWave }, teamModels, evalGameData)
  const presets = teamSave ? presetSeeds(teamSave.presets[mapIndex] ?? null) : null
  const accountKey = withSave ? 'save' : `new:${rank}:${level}`
  return {
    key: [goal, mapIndex, accountKey, farmWave, teamSave ? `save#${saveIdOf(teamSave)}` : 'no-save'].join('|'),
    ask: { goal, mapIndex, ownedOnly: withSave, presets },
    withSave: teamSave !== null,
    ctxInput: { models: teamModels, gameData: evalGameData, mapData, account },
  }
}

interface TeamBuilderProps {
  lang: Lang
  /** The team part of the loaded save; null without a save or when it cannot be read. */
  teamSave: TeamSave | null
  /** The shared save's state: the account step shows the load hint, the guide's verdict on it, or the switch. */
  saveState: LoadState
  /** The game version of the loaded save as readVersion writes it ("17.04"); null without a save. */
  saveVersion: string | null
  /** The team screen is the open one: searches start only then. */
  active: boolean
}

/** Setup steps, the searched team on its map with its yield, the comparison with the player's presets and the reasons. */
export function TeamBuilder({ lang, teamSave, saveState, saveVersion, active }: TeamBuilderProps) {
  const [settings, setSettings] = useState<TeamSettings>(INITIAL_SETTINGS)
  const [useSave, setUseSave] = useState(true)
  const [typedWave, setTypedWave] = useState<number | null>(null)
  // A new save brings its own default wave: a wave typed for the previous one is dropped.
  const [waveSave, setWaveSave] = useState(teamSave)
  if (waveSave !== teamSave) {
    setWaveSave(teamSave)
    setTypedWave(null)
  }

  const withSave = useSave && teamSave !== null
  const savedWave = saveWaveFor(teamSave ? teamSave.account.currentWave : null, withSave)
  const defaultWave = defaultFarmWave(savedWave)
  const farmWave = typedWave ?? defaultWave
  const job = useMemo(() => jobOf({ settings, teamSave, withSave, farmWave }), [settings, teamSave, withSave, farmWave])
  const search = useTeamSearch(job, active)
  const { shown } = search
  const view = useMemo(
    () => (shown ? buildResultView({ team: shown.result.best, goal: shown.ask.goal, gameData: evalGameData, mapData, mapIndex: shown.ask.mapIndex }) : null),
    [shown],
  )
  const selection = useSelection(view)
  const isPending = search.running !== null && shown !== null
  const goal = shown?.ask.goal ?? settings.goal

  return (
    <main className="layout team-layout">
      <SetupPanel
        lang={lang}
        settings={settings}
        onChange={(patch) => setSettings((current) => patchSettings(current, patch))}
        account={{
          saveStatus: teamSaveStatus(saveState), teamReadable: teamSave !== null, withSave, useSave, onUseSave: setUseSave,
          versionNote: saveVersionNote(saveVersion, withSave, gameData.source?.label, lang),
        }}
        farmWave={{ wave: farmWave, savedWave, defaultWave, onCommit: setTypedWave }}
      />
      <div className="team-main">
        <Board
          lang={lang}
          goal={goal}
          mapIndex={shown?.ask.mapIndex ?? settings.mapIndex}
          view={view}
          selection={selection}
          isPending={isPending}
          isFaded={shown?.result.noRecommendation ?? false}
          // While a search runs (or after one failed) the status box over the map says so instead.
          emptyText={search.running || search.failed ? null : t(lang, 'search.first')}
          actions={<DeepButton lang={lang} search={search} />}
          status={<SearchStatus lang={lang} search={search} />}
        />
        <SearchAnnouncer lang={lang} search={search} />
        <div className={isPending ? 'team-cards is-pending' : 'team-cards'}>
          <YieldCard lang={lang} shown={shown} failed={search.failed && !search.running} currentKey={job.key} running={search.running} />
          {shown?.withSave && shown.result.noRecommendationReason !== 'noHeroes' ? <CompareCard lang={lang} shown={shown} /> : null}
        </div>
      </div>
      {shown && view ? (
        <div className={isPending ? 'panel side team-side is-pending' : 'panel side team-side'}>
          {shown.result.noRecommendation ? null : <FactorCards lang={lang} goal={shown.ask.goal} factors={shown.result.best.factors} names={NAMES} />}
          <SynergyCards
            lang={lang}
            goal={shown.ask.goal}
            synergies={view.synergies}
            nameById={HERO_NAMES}
            selectedId={selection.synergyId}
            onSelect={selection.pickSynergy}
            onHideSelected={selection.clearSynergy}
          />
        </div>
      ) : null}
    </main>
  )
}
