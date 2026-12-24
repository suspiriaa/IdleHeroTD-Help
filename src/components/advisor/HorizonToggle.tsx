import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { Horizon } from '../../lib/advisor'

const HORIZONS: readonly Horizon[] = ['1h', '1d']

interface HorizonToggleProps {
  lang: Lang
  horizon: Horizon
  onHorizon: (horizon: Horizon) => void
}

/** The budget switch of the guide: what the player can spend in the next hour or the next day. */
export function HorizonToggle({ lang, horizon, onHorizon }: HorizonToggleProps) {
  return (
    <div className="seg" role="group" aria-label={t(lang, 'buy.horizon')}>
      {HORIZONS.map((option) => (
        <button key={option} type="button" className="seg__option" aria-pressed={option === horizon} onClick={() => onHorizon(option)}>
          {t(lang, option === '1h' ? 'buy.1h' : 'buy.1d')}
        </button>
      ))}
    </div>
  )
}
