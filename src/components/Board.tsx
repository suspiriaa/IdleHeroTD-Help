import type { ReactNode } from 'react'
import { mapData } from '../app-data'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import { findMap } from '../lib/team-view'
import { EffectIcon } from './EffectIcon'
import { iconForEffect } from './format'
import type { GoalKey } from './format'
import { HeroDetail } from './HeroDetail'
import { MapStage } from './MapStage'
import type { ResultView } from './team/result-view'
import { TeamStrip } from './TeamStrip'
import type { Selection } from './useSelection'

interface BoardProps {
  lang: Lang
  /** The goal and map of the team shown (the last finished search), else of the current settings. */
  goal: GoalKey
  mapIndex: number
  /** Null until the first search answers. */
  view: ResultView | null
  selection: Selection
  /** True while a new search runs and the team shown is the previous one. */
  isPending: boolean
  /** True when even the best team yields nothing at the wave: it is drawn faded, as what was tried. */
  isFaded: boolean
  /** Over the picture while there is no team. */
  emptyText: string | null
  /** In the heading: the deep search button. */
  actions: ReactNode
  /** Over the top of the picture: the progress of a running search, a failure line. */
  status: ReactNode
}

function boardClass(isPending: boolean, isFaded: boolean): string {
  return ['panel', 'board', isPending ? 'is-pending' : '', isFaded ? 'is-faded' : ''].filter(Boolean).join(' ')
}

/** The result: the team on the map picture, the picked hero's line and the team strip. */
export function Board({ lang, goal, mapIndex, view, selection, isPending, isFaded, emptyText, actions, status }: BoardProps) {
  const goalIcon = iconForEffect(goal)
  const goalSynergyCount = view?.synergies.filter((synergy) => synergy.effectKey === goal).length ?? 0

  return (
    <section className={boardClass(isPending, isFaded)} aria-labelledby="team-title" aria-busy={isPending}>
      <div className="board__head">
        <h2 className="section-title" id="team-title">
          {t(lang, 'team.title')}
        </h2>
        {view && goalIcon ? (
          <span className="goal-badge">
            <EffectIcon icon={goalIcon} size={28} />
            {t(lang, 'team.goalSynergies', { count: goalSynergyCount })}
          </span>
        ) : null}
        {actions}
      </div>
      <div className="board__stage">
        {status}
        <MapStage
          lang={lang}
          map={findMap(mapData, mapIndex)}
          pins={view?.pins ?? []}
          focusIds={selection.focusIds}
          selectedPin={selection.pinIndex}
          onPinClick={selection.pickPin}
          emptyText={view ? null : emptyText}
        />
      </div>
      {view ? (
        <>
          <HeroDetail lang={lang} pin={selection.pin} count={selection.pinCount} onClose={selection.clearPin} />
          <TeamStrip
            lang={lang}
            entries={view.strip}
            focusIds={selection.focusIds}
            selectedKey={selection.pin?.stripKey ?? null}
            onSelect={selection.pickEntry}
          />
        </>
      ) : null}
    </section>
  )
}
