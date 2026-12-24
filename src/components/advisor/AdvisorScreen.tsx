import { useDeferredValue, useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { upgradeData } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceView, Horizon } from '../../lib/advisor'
import type { AccountState } from '../../lib/save/types'
import { guideHashOf } from '../screen-hash'
import type { GuideView } from '../screen-hash'
import { BottleneckCard } from './BottleneckCard'
import { BuyList } from './BuyList'
import { NextGoal } from './NextGoal'
import { NotModelled } from './NotModelled'
import { PlanAlert } from './PlanAlert'
import { SaveImport } from './SaveImport'
import { SimpleView } from './SimpleView'
import { StatusRow } from './StatusRow'
import { useAdvice } from './useAdvice'
import type { SaveLoader } from './useSaveLoader'
import { VersionBanner } from './VersionBanner'
import { Warnings } from './Warnings'
import { supportedVersionText } from './warning-text'

interface DetailProps {
  lang: Lang
  view: AdviceView
  mapIndex: number
  horizon: Horizon
  onHorizon: (horizon: Horizon) => void
  isPending: boolean
  headingRef: Ref<HTMLHeadingElement>
}

/**
 * The detailed view of a loaded save's advice: a version banner when the save is of another game
 * version, status, the red alert of a list that would cross a ban rule, the red card, warnings and
 * buy lists, then goals and notes.
 */
function DetailView({ lang, view, mapIndex, horizon, onHorizon, isPending, headingRef }: DetailProps) {
  const buyCurrencies = view.buy.map((list) => list.currency)
  return (
    <>
      <h2 className="sr-only" tabIndex={-1} ref={headingRef}>
        {t(lang, 'guide.detailTitle')}
      </h2>
      <a className="view-link view-link--back" href={guideHashOf('simple')}>
        {t(lang, 'simple.back')}
      </a>
      <VersionBanner lang={lang} version={view.version} />
      <StatusRow lang={lang} kpis={view.kpis} mapIndex={mapIndex} buyCurrencies={buyCurrencies} />
      <div className="advisor__grid">
        <div className="advisor__main">
          <PlanAlert lang={lang} warnings={view.warnings} />
          <BottleneckCard lang={lang} bottleneck={view.bottleneck} />
          <Warnings lang={lang} warnings={view.warnings} />
          <BuyList lang={lang} lists={view.buy} horizon={horizon} onHorizon={onHorizon} isPending={isPending} />
        </div>
        <div className="advisor__side">
          <NextGoal lang={lang} goals={view.goals} reachWave={view.reachWave} />
          <NotModelled lang={lang} notModelled={view.notModelled} assumptions={view.assumptions} />
        </div>
      </div>
    </>
  )
}

/** After a switch between the two views (not on the first render) focus moves to the new view's heading. */
function useViewFocus(guideView: GuideView): Ref<HTMLHeadingElement> {
  const heading = useRef<HTMLHeadingElement>(null)
  const shown = useRef(guideView)
  useEffect(() => {
    if (shown.current === guideView) return
    shown.current = guideView
    heading.current?.focus()
  }, [guideView])
  return heading
}

interface AdvisorScreenProps {
  lang: Lang
  /** The view the URL hash names: the simple one (#upgrades) or the detailed one (#upgrades-detail). */
  guideView: GuideView
  /** The loaded save, shared with the team builder. */
  loader: SaveLoader
}

/** The upgrade guide: the save import, then the advice for the loaded save in the view the hash names. */
export function AdvisorScreen({ lang, guideView, loader }: AdvisorScreenProps) {
  const { state, loadText, loadFile, clear } = loader
  const [horizon, setHorizon] = useState<Horizon>('1d')
  // The switch answers at once; the list follows once the advice for the new horizon is ready.
  const shownHorizon = useDeferredValue(horizon)
  const account: AccountState | null = state.kind === 'ready' ? state.account : null
  const advice = useAdvice(account, shownHorizon)
  const headingRef = useViewFocus(guideView)
  const shared = { lang, horizon, onHorizon: setHorizon, isPending: shownHorizon !== horizon, headingRef }

  return (
    <main className="advisor">
      <SaveImport lang={lang} state={state} onText={loadText} onFile={loadFile} onClear={clear} />
      {account && advice?.kind === 'failed' ? (
        <p className="panel import__error" role="alert">
          {t(lang, 'import.error.advice')}
        </p>
      ) : null}
      {account && advice?.kind === 'ok' && guideView === 'simple' ? <SimpleView {...shared} view={advice.view} account={account} /> : null}
      {account && advice?.kind === 'ok' && guideView === 'detail' ? (
        <DetailView {...shared} view={advice.view} mapIndex={account.progress.mapIndex} />
      ) : null}
      <p className="advisor__build">{supportedVersionText(upgradeData.source.label, lang)}</p>
    </main>
  )
}
