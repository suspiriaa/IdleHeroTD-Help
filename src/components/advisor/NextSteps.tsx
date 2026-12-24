import { useMemo, useState } from 'react'
import { gameData, mapData, progressModel, timeModel, upgradeModel } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { ascensionGates, ascensionPanelOpen } from '../../lib/next-steps/steps'
import { ratesSettled, stepTime } from '../../lib/next-steps/times'
import type { StepTime, StepTimeInputs } from '../../lib/next-steps/times'
import type { AscensionGate, ProgressSave, Step, StepGain, WeeklyTask } from '../../lib/next-steps/types'
import type { NextStepsResult } from '../../lib/next-steps/worker-handler'
import type { AccountState } from '../../lib/save/types'
import type { TeamAccount } from '../../lib/team-account/types'
import type { Goal } from '../../lib/team-eval/types'
import type { TeamSave } from '../team/team-save'
import { formatCount } from './advisor-text'
import { nextStepsInput } from './next-steps-input'
import type { NextStepsGap, NextStepsInput } from './next-steps-input'
import { costText, gainText, gateText, isBlocked, isNoGain, stepDetail, stepTimeText, stepTitle, weeklyText } from './next-steps-text'
import { useNextSteps } from './useNextSteps'
import type { NextStepsState } from './useNextSteps'

const GOALS: ReadonlyArray<Goal> = ['dps', 'gold', 'energy', 'exp']
/** From this share of the kills taking many hits, the section notes the known gaps of the calculation. */
const MANY_HITS_NOTE_SHARE = 0.5

const heroName = (heroId: string): string => gameData.heroes.find((hero) => hero.id === heroId)?.name ?? heroId
const mapName = (mapIndex: number): string => mapData.maps.find((map) => map.index === mapIndex)?.nameEn ?? String(mapIndex)
/** By hero id, its HeroId: the index of the game data's hero list, which is the index of the save's hero list. */
const HERO_INDEX: Readonly<Record<string, number>> = Object.fromEntries(gameData.heroes.map((hero, at) => [hero.id, at]))
const SECONDS_PER_MINUTE = 60

interface RowProps {
  lang: Lang
  step: Step
  gain: StepGain
  rank: number
  goldLog10: number
  wave: number
  time: StepTime | null
}

function StepRow({ lang, step, gain, rank, goldLog10, wave, time }: RowProps) {
  const opens = gain.clearsBefore === false && gain.clearsAfter === true
  return (
    <li className={isBlocked(step, rank, goldLog10) ? 'next-row is-blocked' : 'next-row'}>
      <span className="next-row__hero">{heroName(step.heroId)}</span>
      <span className="next-row__what">
        <span className="next-row__title">{stepTitle(step, lang)}</span>
        <span className="next-row__detail">{stepDetail(step, rank, lang)}</span>
      </span>
      <span className="next-row__cost">
        {costText(step, goldLog10, lang)}
        {time ? <span className="next-row__time">{stepTimeText(time, lang)}</span> : null}
      </span>
      <span className={isNoGain(gain) ? 'next-row__gain is-none' : 'next-row__gain'}>
        {gainText(gain, lang)}
        {opens ? <span className="next-row__clears">{t(lang, 'next.clearsAfter', { wave: formatCount(wave, lang) })}</span> : null}
      </span>
    </li>
  )
}

interface StepListProps {
  lang: Lang
  result: NextStepsResult
  account: TeamAccount
  goldLog10: number
  /** The inputs of the step times; null without the save's time part. */
  times: StepTimeInputs | null
}

function StepList({ lang, result, account, goldLog10, times }: StepListProps) {
  // The steps the player can take now first, then those still blocked; within each the largest gain first, ties
  // in step order.
  const rankOf = (heroId: string): number => account.heroes[heroId]?.rank ?? 0
  const rows = result.steps
    .map((step, at) => ({ step, gain: result.gains[at], at, blocked: isBlocked(step, rankOf(step.heroId), goldLog10) }))
    .sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.gain.gainLog10 - a.gain.gainLog10 || a.at - b.at)
  return (
    <ol className="next__rows" role="list">
      {rows.map(({ step, gain, at }) => (
        <StepRow key={at} lang={lang} step={step} gain={gain} rank={rankOf(step.heroId)} goldLog10={goldLog10} wave={account.referenceWave} time={times ? stepTime(step, times, timeModel) : null} />
      ))}
    </ol>
  )
}

function Gate({ lang, gate, text }: { lang: Lang; gate: AscensionGate; text: string }) {
  return (
    <li className={gate.met ? 'is-met' : undefined}>
      {text}
      <span className="sr-only"> ({t(lang, gate.met ? 'next.gateMet' : 'next.gateNotMet')})</span>
    </li>
  )
}

/** The gates of an ascension: the panel's (from the save alone), the list limit, and the rank of each hero of the team. */
function Ascension({ lang, progress, account, heroIds }: { lang: Lang; progress: ProgressSave; account: TeamAccount | null; heroIds: string[] }) {
  const { limit, panel } = progressModel.ascension
  const names = { hero: '', heroes: limit.oneOf.heroes.map(heroName).join(', '), rank: panel.heroesAtRank.rank }
  const accountGates = ascensionGates(progress, progressModel, '', 0).filter((gate) => gate.id.startsWith('panel') || gate.id === 'limitCount')
  const panelGates = accountGates.filter((gate) => gate.id.startsWith('panel'))
  const limitCount = accountGates.find((gate) => gate.id === 'limitCount')
  const heroGates = heroIds.flatMap((heroId) => ascensionGates(progress, progressModel, heroId, account?.heroes[heroId]?.rank ?? 0)
    .filter((gate) => gate.id === 'heroRank' || gate.id === 'limitOneOf').map((gate) => ({ heroId, gate })))
  return (
    <div className="next__block">
      <h3 className="next__subtitle">{t(lang, 'next.ascensionTitle')}</h3>
      <ul className="next__gates" role="list">
        {panelGates.map((gate) => <Gate key={gate.id} lang={lang} gate={gate} text={gateText(gate, lang, names)} />)}
      </ul>
      <p className="next__note">{t(lang, ascensionPanelOpen(panelGates) ? 'next.panelOpen' : 'next.panelClosed')}</p>
      <ul className="next__gates" role="list">
        {heroGates.map(({ heroId, gate }) => (
          <Gate key={`${heroId}:${gate.id}`} lang={lang} gate={gate} text={gateText(gate, lang, { ...names, hero: heroName(heroId), rank: limit.leaveAtRank.value })} />
        ))}
        {limitCount ? <Gate lang={lang} gate={limitCount} text={gateText(limitCount, lang, { ...names, rank: limit.leaveAtRank.value })} /> : null}
      </ul>
      <p className="next__note">{t(lang, 'next.ascensionReset')}</p>
    </div>
  )
}

/** The hero types of the team the ascension rows name: the measured team, else the map's default preset, else none. */
function teamHeroIds(result: NextStepsResult | null, input: NextStepsInput | null): string[] {
  const members = result?.team.members ?? input?.presets.find((preset) => preset.preset === input.defaultPreset)?.members ?? []
  return [...new Set(members.map((member) => member.heroId))]
}

function paramName(task: WeeklyTask): string | null {
  const kind = progressModel.weeklyTasks.params[task.task]?.kind
  if (kind === 'map') return mapName(task.param)
  if (kind === 'hero') return gameData.heroes[task.param]?.name ?? null
  return null
}

function Weekly({ lang, tasks }: { lang: Lang; tasks: WeeklyTask[] }) {
  const max = progressModel.weeklyTasks.stars.value
  return (
    <div className="next__block">
      <h3 className="next__subtitle">{t(lang, 'next.weeklyTitle')}</h3>
      {tasks.length === 0 ? <p className="next__note">{t(lang, 'next.weeklyNone')}</p> : (
        <ul className="next__weekly" role="list">
          {tasks.map((task, at) => {
            const text = weeklyText(task, lang, paramName(task))
            const stars = Math.max(0, Math.min(task.tier, max))
            return (
              <li key={at} className={text.done ? 'next-weekly is-done' : 'next-weekly'}>
                <span className="next-weekly__name">{text.name}</span>
                <span className="next-weekly__stars" role="img" aria-label={t(lang, 'next.weeklyStars', { stars, max })}>
                  {'★'.repeat(stars)}{'☆'.repeat(max - stars)}
                </span>
                <span className="next-weekly__progress">{text.done ? t(lang, 'next.weeklyDone') : text.progress}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

interface NextStepsProps {
  lang: Lang
  account: AccountState
  team: TeamSave | null
  progress: ProgressSave | null
}

export interface NextStepsViewProps {
  lang: Lang
  account: AccountState
  progress: ProgressSave | null
  /** What is measured, or why nothing is. */
  input: NextStepsInput | NextStepsGap
  /** The measurement of `goal`; null when there is nothing to measure. */
  state: NextStepsState | null
  goal: Goal
  onGoal: (goal: Goal) => void
}

/** The section for a measurement state: pure, so it renders the same in a test. */
export function NextStepsView({ lang, account, progress, input, state, goal, onGoal }: NextStepsViewProps) {
  const measurable = typeof input === 'string' ? null : input
  const result = state?.kind === 'done' ? state.result : null
  const map = mapName(measurable?.mapIndex ?? account.progress.mapIndex)
  const goldLog10 = account.currencies.gold.log10
  const time = progress?.time ?? null
  const times: StepTimeInputs | null = time && result
    ? { goldLog10, rates: account.rates, time, runWave: account.progress.wave, expShares: result.expShares ?? null, heroIndex: HERO_INDEX }
    : null
  const unsettled = time !== null && !ratesSettled(time, timeModel)

  return (
    <section className="panel next" aria-labelledby="next-title" aria-busy={state?.kind === 'running'}>
      <div className="next__head">
        <h2 className="section-title" id="next-title">{t(lang, 'next.title')}</h2>
        {measurable ? (
          <div className="seg" role="group" aria-label={t(lang, 'next.goal')}>
            {GOALS.map((entry) => (
              <button key={entry} type="button" className="seg__option" aria-pressed={entry === goal} onClick={() => onGoal(entry)}>
                {t(lang, `goal.${entry}`)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {input === 'noTeam' ? <p className="next__note">{t(lang, 'next.noTeam')}</p> : null}
      {input === 'presetsUnread' ? <p className="next__note">{t(lang, 'next.presetsUnread', { map })}</p> : null}
      {state?.kind === 'running' ? <p className="next__note" role="status">{t(lang, 'next.computing')}</p> : null}
      {state?.kind === 'failed' ? <p className="next__note" role="alert">{t(lang, 'next.failed')}</p> : null}
      {state?.kind === 'done' && result === null ? <p className="next__note">{t(lang, 'next.noPreset', { map })}</p> : null}
      {result && measurable ? (
        <>
          <p className="next__lead">{t(lang, result.team.source === 'default' ? 'next.lead' : 'next.leadBest', { map, preset: result.team.preset })}</p>
          <h3 className="next__subtitle">{t(lang, 'next.stepsTitle')}</h3>
          <StepList lang={lang} result={result} account={measurable.account} goldLog10={goldLog10} times={times} />
          {times ? <p className="next__note">{t(lang, 'next.time.note')}</p> : null}
          {times && unsettled ? (
            <p className="next__note is-warn">{t(lang, 'next.time.unsettled', { minutes: formatCount(Math.floor(time.tracked.seconds / SECONDS_PER_MINUTE), lang) })}</p>
          ) : null}
          <p className="next__note">{t(lang, 'next.estimate', { wave: formatCount(measurable.account.referenceWave, lang) })}</p>
          {result.base.valid ? null : <p className="next__note is-warn">{t(lang, 'next.baseInvalid')}</p>}
          {result.manyHitsShare >= MANY_HITS_NOTE_SHARE ? <p className="next__note is-warn">{t(lang, 'next.nearWall')}</p> : null}
        </>
      ) : null}
      {progress ? <Ascension lang={lang} progress={progress} account={measurable?.account ?? null} heroIds={teamHeroIds(result, measurable)} /> : null}
      {progress ? <Weekly lang={lang} tasks={progress.weekly} /> : <p className="next__note">{t(lang, 'next.progressUnread')}</p>}
    </section>
  )
}

/**
 * "What to do now": the next steps of the team on the map in play (its default preset), each with its cost
 * and its gain for the chosen goal (the calculation's estimate at the run wave, measured in a worker), the
 * gates of an ascension and the weekly tasks of the save.
 */
export function NextSteps({ lang, account, team, progress }: NextStepsProps) {
  const [goal, setGoal] = useState<Goal>('dps')
  const input = useMemo(() => nextStepsInput(account, team, progress, upgradeModel, gameData.heroes), [account, team, progress])
  const state = useNextSteps(typeof input === 'string' ? null : input, goal)
  return <NextStepsView lang={lang} account={account} progress={progress} input={input} state={state} goal={goal} onGoal={setGoal} />
}
