import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { assumptionText, notModelledText, outOfScopeLines } from './advisor-text'

interface NotModelledProps {
  lang: Lang
  notModelled: readonly string[]
  assumptions: readonly string[]
  /** The upgrades the guide never proposes. */
  outOfScope: readonly string[]
}

/** The systems the numbers leave out, the upgrades the guide does not propose and the assumptions; collapsed until opened. */
export function NotModelled({ lang, notModelled, assumptions, outOfScope }: NotModelledProps) {
  const scopeLines = outOfScopeLines(outOfScope, lang)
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
      {scopeLines.length > 0 ? (
        <>
          <h3 className="not-modelled__head">{t(lang, 'notModelled.outOfScope')}</h3>
          <ul className="not-modelled__list">
            {scopeLines.map((line) => (
              <li key={line.tree}>
                <b>{line.tree}:</b> {line.names}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3 className="not-modelled__head">{t(lang, 'notModelled.assumptions')}</h3>
      <ul className="not-modelled__list">
        {assumptions.map((id) => (
          <li key={id}>{assumptionText(id, lang)}</li>
        ))}
      </ul>
    </details>
  )
}
