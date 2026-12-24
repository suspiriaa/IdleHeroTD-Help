import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { assumptionText, notModelledText } from './advisor-text'

interface NotModelledProps {
  lang: Lang
  notModelled: readonly string[]
  assumptions: readonly string[]
}

/** The systems the numbers leave out and the assumptions behind them; collapsed until opened. */
export function NotModelled({ lang, notModelled, assumptions }: NotModelledProps) {
  return (
    <details className="panel not-modelled">
      <summary className="not-modelled__summary">
        {t(lang, 'notModelled.title')}
        <span className="section-title__count">{notModelled.length}</span>
      </summary>
      <ul className="not-modelled__list">
        {notModelled.map((entry) => (
          <li key={entry}>{notModelledText(entry, lang)}</li>
        ))}
      </ul>
      <h3 className="not-modelled__head">{t(lang, 'notModelled.assumptions')}</h3>
      <ul className="not-modelled__list">
        {assumptions.map((id) => (
          <li key={id}>{assumptionText(id, lang)}</li>
        ))}
      </ul>
    </details>
  )
}
