import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { EffectIcon } from '../EffectIcon'
import { iconForEffect } from '../format'
import type { RunningSearch, ShownResult } from '../useTeamSearch'
import { bossNoteText, clearText, deepHintText, formatYieldLog10, noClearText, noRecommendationText, shieldNoteText, spreadText, yieldUnit } from './team-text'

interface YieldCardProps {
  lang: Lang
  /** The last finished search; null until the first one answers. */
  shown: ShownResult | null
  /** The last search ended without a result. */
  failed: boolean
  /** The key of the settings on the screen: the shown result may answer older ones. */
  currentKey: string
  /** The search in progress, if any. */
  running: RunningSearch | null
}

/** The simulated yield of the best team, its spread and whether it clears the reference wave. */
function YieldValue({ lang, shown }: { lang: Lang; shown: ShownResult }) {
  const { best, noRecommendation, noRecommendationReason } = shown.result
  if (noRecommendation) return <p className="yield-card__none">{noRecommendationText(noRecommendationReason, lang)}</p>
  const spread = spreadText(best.stage2, lang)
  const played = best.stage2.runs > 0
  return (
    <>
      <p className="yield-card__value">
        <span className="yield-card__number">{formatYieldLog10(best.simYieldLog10, lang)}</span>
        {spread ? <span className="yield-card__spread">{spread}</span> : null}
      </p>
      <p className="yield-card__unit">{yieldUnit(shown.ask.goal, lang)}</p>
      {played ? <p className="yield-card__formula">{t(lang, 'yield.formula', { value: formatYieldLog10(best.yield.valueLog10, lang) })}</p> : null}
    </>
  )
}

/** Passes the farm wave; or, when no team the search found passes it, says so, and that the one shown comes closest. */
function ClearLine({ lang, shown }: { lang: Lang; shown: ShownResult }) {
  const clears = shown.result.best.yield.clears
  return (
    <p className={clears ? 'clear-line is-ok' : 'clear-line is-bad'}>
      <span className="clear-line__mark" aria-hidden="true">
        {clears ? '✓' : '✗'}
      </span>
      {clears || !shown.result.noClear ? clearText(clears, shown.referenceWave, lang) : noClearText(shown.referenceWave, lang)}
    </p>
  )
}

/** The timed boss of the goal (outside the yield) and the averaged shield, each one short line when it applies. */
function YieldNotes({ lang, shown }: { lang: Lang; shown: ShownResult }) {
  const { yield: teamYield } = shown.result.best
  const boss = bossNoteText(teamYield, lang)
  const notes = [boss, teamYield.shieldAveraged ? shieldNoteText(lang) : null].filter((note): note is string => note !== null)
  if (notes.length === 0) return null
  return (
    <ul className="yield-card__notes">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )
}

/** The goal yield of the recommended team at the farm wave, with the honesty line under it. */
export function YieldCard({ lang, shown, failed, currentKey, running }: YieldCardProps) {
  const icon = shown ? iconForEffect(shown.ask.goal) : null
  const deepHint = shown ? deepHintText({ shown, currentKey, running }, lang) : null
  const waiting = failed ? <p className="yield-card__wait is-failed">{t(lang, 'search.failed')}</p> : <p className="yield-card__wait">{t(lang, 'search.first')}</p>
  return (
    <div className="yield">
      <section className="yield-card" aria-labelledby="yield-title">
        <header className="yield-card__head">
          {icon ? <EffectIcon icon={icon} size={34} /> : null}
          <h2 className="yield-card__title" id="yield-title">
            {t(lang, 'yield.title')}
          </h2>
          {shown ? <span className={`mode-chip mode-chip--${shown.mode}`}>{t(lang, shown.mode === 'deep' ? 'search.deep' : 'search.fast')}</span> : null}
        </header>
        {shown ? <YieldValue lang={lang} shown={shown} /> : waiting}
        {shown && !shown.result.noRecommendation ? <ClearLine lang={lang} shown={shown} /> : null}
        {deepHint ? <p className="yield-card__hint">{deepHint}</p> : null}
        {shown && !shown.result.noRecommendation ? <YieldNotes lang={lang} shown={shown} /> : null}
      </section>
      <p className="yield__honesty">{t(lang, 'yield.honesty')}</p>
    </div>
  )
}
