import { upgradeModel } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceBottleneck } from '../../lib/advisor'
import { hpPeriod } from '../../lib/economy/value'
import { EffectIcon } from '../EffectIcon'
import { banCapText, bottleneckText, currencyName, formatAmountLog10, levelsText, treeOf } from './advisor-text'
import { CurrencyIcon } from './CurrencyIcon'
import { TreeBadge } from './TreeBadge'

const ICON_SIZE = 56
/** The waves the damage card's HP factor spans: the period of the HP growth, as the advisor measures it. */
const HP_PERIOD = hpPeriod(upgradeModel.formulas.enemyHp)

function CardIcon({ bottleneck }: { bottleneck: AdviceBottleneck }) {
  if (bottleneck.kind === 'cheapBigBuy') return <CurrencyIcon currency={bottleneck.currency} size={ICON_SIZE} />
  if (bottleneck.kind === 'damage') return <EffectIcon icon="damage" size={ICON_SIZE} />
  return (
    <span className="neck__shield" aria-hidden="true">
      🛡️
    </span>
  )
}

/** The one red card: what holds the player back most right now. */
export function BottleneckCard({ lang, bottleneck }: { lang: Lang; bottleneck: AdviceBottleneck }) {
  const text = bottleneckText(bottleneck, lang, HP_PERIOD)
  return (
    <section className={`neck neck--${bottleneck.kind}`} aria-labelledby="neck-title">
      <div className="neck__icon">
        <CardIcon bottleneck={bottleneck} />
      </div>
      <div className="neck__body">
        <h2 className="neck__kicker" id="neck-title">
          {t(lang, 'neck.title')}
        </h2>
        <p className="neck__title">{text.title}</p>
        {bottleneck.kind === 'cheapBigBuy' ? (
          <p className="neck__buy">
            <TreeBadge tree={treeOf(bottleneck.upgradeId)} lang={lang} />
            <span className="neck__name">{text.detail}</span>
            <span className="neck__lv">{levelsText(bottleneck, lang)}</span>
            <span className="neck__cost">
              <CurrencyIcon currency={bottleneck.currency} size={22} alt={currencyName(bottleneck.currency, lang)} />
              {formatAmountLog10(bottleneck.costLog10, lang)}
            </span>
            <span className="neck__gain">{text.waves}</span>
          </p>
        ) : (
          <p className="neck__detail">{text.detail}</p>
        )}
        {bottleneck.kind === 'cheapBigBuy' && bottleneck.banAtLevel !== null ? (
          <p className="neck__ban">
            <span aria-hidden="true">⛔</span> {banCapText(bottleneck.banAtLevel, lang)}
          </p>
        ) : null}
        {bottleneck.kind === 'shield' ? <p className="neck__note">{t(lang, 'neck.shieldTeam')}</p> : null}
      </div>
    </section>
  )
}
