import { useMemo } from 'react'
import type { Ref } from 'react'
import { upgradeData, upgradeModel } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceView, Horizon } from '../../lib/advisor'
import type { AccountState } from '../../lib/save/types'
import { guideHashOf } from '../screen-hash'
import { assumptionText } from './advisor-text'
import { CurrencyIcon } from './CurrencyIcon'
import { HorizonToggle } from './HorizonToggle'
import { PlanAlert } from './PlanAlert'
import { simpleStepsOf } from './simple-steps'
import type { SimpleStep, SimpleSteps } from './simple-steps'
import { stepTexts, summaryTexts } from './simple-text'
import { VersionBanner } from './VersionBanner'
import { Warnings } from './Warnings'

interface SimpleViewProps {
  lang: Lang
  view: AdviceView
  account: AccountState
  horizon: Horizon
  onHorizon: (horizon: Horizon) => void
  /** The advice for a new horizon is still being worked out; the old steps are shown dimmed. */
  isPending: boolean
  headingRef: Ref<HTMLHeadingElement>
}

const STEP_ICON_SIZE = 56
const LATER_ICON_SIZE = 28

/** Where the best wave stands, where the steps take it, and where the whole list would. */
function Summary({ lang, view, steps }: { lang: Lang; view: AdviceView; steps: SimpleSteps }) {
  const text = summaryTexts(
    { bestWave: view.kpis.bestWave, topWaves: steps.topWaves, stepCount: steps.top.length, reachWave: view.reachWave, hasMore: steps.later.length > 0 },
    lang,
  )
  return (
    <section className="simple-hero" aria-label={t(lang, 'simple.summary')}>
      <p className="simple-hero__now">
        <span className="simple-hero__label">{t(lang, 'simple.bestWave')}</span>
        <b className="simple-hero__value">{text.best}</b>
      </p>
      <span className="simple-hero__arrow" aria-hidden="true">
        ➜
      </span>
      <p className="simple-hero__then">
        <span className="simple-hero__label">{text.after}</span>
        <b className="simple-hero__value is-after">{text.afterWave}</b>
        {text.allList !== null ? <span className="simple-hero__all">{text.allList}</span> : null}
      </p>
    </section>
  )
}

function BanNote({ text }: { text: string | null }) {
  if (text === null) return null
  return (
    <span className="simple-ban">
      <span aria-hidden="true">⛔</span> {text}
    </span>
  )
}

function GainChip({ step, text }: { step: SimpleStep; text: string }) {
  return <span className={step.row.lessThanOneWave ? 'simple-gain is-small' : 'simple-gain'}>{text}</span>
}

/** One of the first steps: a big card with the currency's icon, what to buy, where, the cost and the gain. */
function StepCard({ lang, step, index, view }: { lang: Lang; step: SimpleStep; index: number; view: AdviceView }) {
  const text = stepTexts(step, view.kpis, lang)
  return (
    <li className="simple-step">
      <span className="simple-step__num" aria-hidden="true">
        {index + 1}
      </span>
      <CurrencyIcon currency={step.currency} size={STEP_ICON_SIZE} />
      <div className="simple-step__body">
        <p className="simple-step__what">{text.title}</p>
        <p className="simple-step__where">{text.where}</p>
        <p className="simple-step__cost">
          {t(lang, 'simple.cost')}: <b>{text.cost}</b> {text.balance}
        </p>
        <BanNote text={text.banNote} />
      </div>
      <GainChip step={step} text={text.gain} />
    </li>
  )
}

function LaterRow({ lang, step, view }: { lang: Lang; step: SimpleStep; view: AdviceView }) {
  const text = stepTexts(step, view.kpis, lang)
  return (
    <li className="simple-later__row">
      <CurrencyIcon currency={step.currency} size={LATER_ICON_SIZE} />
      <span className="simple-later__name">
        {text.tree} · {text.name} · {text.levels}
        <BanNote text={text.banNote} />
      </span>
      <GainChip step={step} text={text.gain} />
    </li>
  )
}

/** The few things to do first, the rest folded away, and what the numbers assume. */
function Todo({ lang, view, steps, horizon, onHorizon, isPending }: Omit<SimpleViewProps, 'account' | 'headingRef'> & { steps: SimpleSteps }) {
  const hasSteps = steps.top.length > 0
  return (
    <section className={isPending ? 'simple-todo is-pending' : 'simple-todo'} aria-labelledby="simple-todo-title" aria-busy={isPending}>
      <div className="simple-todo__head">
        <h2 className="section-title" id="simple-todo-title">
          {t(lang, horizon === '1d' ? 'simple.doToday' : 'simple.doNow')}
        </h2>
        <HorizonToggle lang={lang} horizon={horizon} onHorizon={onHorizon} />
      </div>
      {hasSteps ? (
        <ol className="simple-steps" role="list">
          {steps.top.map((step, index) => (
            <StepCard key={step.row.upgradeId} lang={lang} step={step} index={index} view={view} />
          ))}
        </ol>
      ) : (
        <p className="simple-empty">{t(lang, 'simple.empty')}</p>
      )}
      {steps.later.length > 0 ? (
        <details className="simple-later">
          <summary className="simple-later__summary">{t(lang, 'simple.later', { count: steps.later.length })}</summary>
          <ul className="simple-later__list" role="list">
            {steps.later.map((step) => (
              <LaterRow key={step.row.upgradeId} lang={lang} step={step} view={view} />
            ))}
          </ul>
        </details>
      ) : null}
      {hasSteps ? (
        <p className="simple__assumption">
          <span aria-hidden="true">ⓘ</span> {assumptionText('damageLimitedAtBest', lang)}
        </p>
      ) : null}
    </section>
  )
}

/**
 * The simple view of the guide: the safety notices first (a game version mismatch, a list that would
 * cross a ban limit, the rules the account is close to), then where the next steps take the player,
 * the steps themselves, and the way to the detailed view.
 */
export function SimpleView({ lang, view, account, horizon, onHorizon, isPending, headingRef }: SimpleViewProps) {
  const steps = useMemo(() => simpleStepsOf(view, account, upgradeModel, upgradeData), [view, account])
  return (
    <div className="simple">
      <h2 className="sr-only" tabIndex={-1} ref={headingRef}>
        {t(lang, 'simple.viewTitle')}
      </h2>
      <VersionBanner lang={lang} version={view.version} />
      <PlanAlert lang={lang} warnings={view.warnings} />
      {steps.top.length > 0 ? <Summary lang={lang} view={view} steps={steps} /> : null}
      <Warnings lang={lang} warnings={view.warnings} compact />
      <Todo lang={lang} view={view} steps={steps} horizon={horizon} onHorizon={onHorizon} isPending={isPending} />
      <a className="view-link" href={guideHashOf('detail')}>
        {t(lang, 'simple.detail')}
      </a>
    </div>
  )
}
