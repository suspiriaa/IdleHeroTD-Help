import { upgradeModel } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { BanWarning } from '../../lib/advisor'
import { planCrossesText } from './warning-text'

/** The red alert at the top of the guide: ban rules that buying every list together would cross. */
export function PlanAlert({ lang, warnings }: { lang: Lang; warnings: readonly BanWarning[] }) {
  const crossing = warnings.filter((warning) => warning.kind === 'planCrosses')
  if (crossing.length === 0) return null
  return (
    <section className="plan-alert" role="alert" aria-labelledby="plan-alert-title">
      <h2 className="plan-alert__title" id="plan-alert-title">
        <span aria-hidden="true">⛔</span> {t(lang, 'warn.planCrosses')}
      </h2>
      <ul className="plan-alert__list" role="list">
        {crossing.map((warning) => (
          <li key={warning.ruleId}>{planCrossesText(warning, lang, upgradeModel.upgrades)}</li>
        ))}
      </ul>
    </section>
  )
}
