import { upgradeModel } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { BanWarning } from '../../lib/advisor'
import { banFieldName, warningTitle } from './advisor-text'
import { bracketText, spendNoteText, warningValuesText } from './warning-text'

function WarningItem({ lang, warning, compact }: { lang: Lang; warning: BanWarning; compact: boolean }) {
  const bracket = compact ? null : bracketText(warning.brackets, lang, upgradeModel.upgrades)
  const spendNote = compact ? null : spendNoteText(warning.field, lang)
  return (
    <li className={`warning warning--${warning.kind}`}>
      <span className="warning__kind">{warningTitle(warning.kind, lang)}</span>
      <span className="warning__field">{banFieldName(warning.field, lang, upgradeModel.upgrades)}</span>
      <span className="warning__values">{warningValuesText(warning, lang)}</span>
      {bracket !== null || spendNote !== null ? (
        <span className="warning__notes">
          {bracket !== null ? <span className="warning__bracket">{bracket}</span> : null}
          {spendNote !== null ? <span className="warning__spend">{spendNote}</span> : null}
        </span>
      ) : null}
    </li>
  )
}

/**
 * The game's ban rules the account is at or close to; shown only when there are any. A rule the
 * whole list would cross has its own red alert above the card (PlanAlert) and is left out here.
 * `compact` keeps one line per rule: what it is, and the values, without the notes under them.
 */
export function Warnings({ lang, warnings, compact = false }: { lang: Lang; warnings: readonly BanWarning[]; compact?: boolean }) {
  const shown = warnings.filter((warning) => warning.kind !== 'planCrosses')
  if (shown.length === 0) return null
  return (
    <section className={compact ? 'warnings warnings--compact' : 'warnings'} aria-labelledby="warn-title">
      <h2 className="warnings__title" id="warn-title">
        <span aria-hidden="true">⚠</span> {t(lang, 'warn.title')}
      </h2>
      <ul className="warnings__list" role="list">
        {shown.map((warning) => (
          <WarningItem key={warning.ruleId} lang={lang} warning={warning} compact={compact} />
        ))}
      </ul>
    </section>
  )
}
