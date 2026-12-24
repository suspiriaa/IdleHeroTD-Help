import type { CSSProperties } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { TeamSearch } from '../useTeamSearch'
import { MODE_BUDGET_MS } from './search-plan'
import { doneText, partialText, searchTimeText } from './team-text'

interface SearchStatusProps {
  lang: Lang
  search: TeamSearch
}

const MS_PER_SECOND = 1000

/**
 * A running search: the time out of its budget and how many of the side-by-side searches have answered.
 * The timer changes five times a second, so it is hidden from screen readers; SearchAnnouncer speaks.
 */
function Progress({ lang, search }: SearchStatusProps) {
  const { running, elapsedMs } = search
  if (!running) return null
  const fill = { '--fill': `${Math.min(100, (100 * elapsedMs) / running.budgetMs)}%` } as CSSProperties
  return (
    <div className="search-progress">
      <span className="search-progress__label">
        <span className="search-progress__spinner" aria-hidden="true" />
        {t(lang, search.shown ? 'search.running' : 'search.first')}
        <span className={`mode-chip mode-chip--${running.mode}`}>{t(lang, running.mode === 'deep' ? 'search.deep' : 'search.fast')}</span>
      </span>
      <span className="search-progress__track" style={fill} aria-hidden="true" />
      <span className="search-progress__numbers" aria-hidden="true">
        {searchTimeText(elapsedMs, running.budgetMs, lang)} · {t(lang, 'search.workers', { done: running.answered, total: running.total })}
      </span>
    </div>
  )
}

/** The deep search: the same settings with the long budget, on request. */
export function DeepButton({ lang, search }: SearchStatusProps) {
  return (
    <button type="button" className="deep-button" onClick={search.runDeep} disabled={search.running?.mode === 'deep'}>
      {t(lang, 'search.deepButton', { label: t(lang, 'search.deepLabel'), seconds: MODE_BUDGET_MS.deep / MS_PER_SECOND })}
    </button>
  )
}

/** Over the top of the map: the running search, and a fixed line when a search failed or only partly finished. */
export function SearchStatus({ lang, search }: SearchStatusProps) {
  const failed = search.failed && !search.running
  const failedWorkers = !search.failed && !search.running ? (search.shown?.failedWorkers ?? 0) : 0
  if (!search.running && !failed && failedWorkers === 0) return null
  return (
    <div className="search-status">
      <Progress lang={lang} search={search} />
      {failed ? (
        <p className="search-status__error" role="alert">
          {t(lang, 'search.failed')}
        </p>
      ) : null}
      {failedWorkers > 0 ? <p className="search-status__note">{partialText(failedWorkers, search.shown?.totalWorkers ?? failedWorkers, lang)}</p> : null}
    </div>
  )
}

/**
 * What a screen reader hears, politely: how many searches have answered while one runs, then the result
 * once. It stays in the page so each change is announced.
 */
export function SearchAnnouncer({ lang, search }: SearchStatusProps) {
  const { running, shown } = search
  let text = ''
  if (running) text = t(lang, 'search.workers', { done: running.answered, total: running.total })
  else if (shown && !search.failed) {
    text = doneText({ noRecommendation: shown.result.noRecommendation, reason: shown.result.noRecommendationReason, yieldLog10: shown.result.best.simYieldLog10, goal: shown.ask.goal }, lang)
  }
  return (
    <p className="sr-only" role="status" aria-live="polite">
      {text}
    </p>
  )
}
