import { mapData } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceKpis } from '../../lib/advisor'
import { assetUrl } from '../assets'
import { currencyName, formatAmountLog10, formatCount } from './advisor-text'
import { CurrencyIcon } from './CurrencyIcon'

interface StatusRowProps {
  lang: Lang
  kpis: AdviceKpis
  /** Map of the current run, as the game numbers it (0 to 6). */
  mapIndex: number
  /** Currencies the guide makes buy lists for; only their balances are shown. */
  buyCurrencies: readonly string[]
}

const RATES = ['gold', 'energy', 'exp'] as const
const MAP_THUMB = { width: 72, height: 40 }

function rateText(log10: number | null, lang: Lang): string {
  return log10 === null ? '—' : t(lang, 'status.perHour', { amount: formatAmountLog10(log10, lang) })
}

/** Waves, the stored hourly rates and the balances of the currencies the guide spends, with the game's icons. */
export function StatusRow({ lang, kpis, mapIndex, buyCurrencies }: StatusRowProps) {
  const map = mapData.maps.find((entry) => entry.index === mapIndex)
  const balances = kpis.balances.filter((balance) => buyCurrencies.includes(balance.currency) && Number.isFinite(balance.log10))

  return (
    <section className="status" aria-labelledby="status-title">
      <h2 className="status__title" id="status-title">
        {t(lang, 'status.title')}
      </h2>
      <ul className="status__main" role="list">
        <li className="kpi kpi--wave">
          {map ? <img className="kpi__map" src={assetUrl(map.image)} alt={map.nameEn} title={map.nameEn} {...MAP_THUMB} /> : null}
          <span className="kpi__body">
            <span className="kpi__value">{formatCount(kpis.wave, lang)}</span>
            <span className="kpi__label">{t(lang, 'status.wave', { best: formatCount(kpis.bestWave, lang) })}</span>
          </span>
        </li>
        {RATES.map((rate) => (
          <li className="kpi" key={rate}>
            <CurrencyIcon currency={rate} size={34} />
            <span className="kpi__body">
              <span className="kpi__value">{rateText(kpis.ratesLog10[rate], lang)}</span>
              <span className="kpi__label">{currencyName(rate, lang)}</span>
            </span>
          </li>
        ))}
      </ul>
      {balances.length > 0 ? (
        <ul className="status__balances" role="list">
          {balances.map(({ currency, log10 }) => (
            <li className="balance" key={currency} title={currencyName(currency, lang)}>
              <CurrencyIcon currency={currency} size={24} />
              <span className="balance__value">{formatAmountLog10(log10, lang)}</span>
              <span className="balance__name">{currencyName(currency, lang)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
