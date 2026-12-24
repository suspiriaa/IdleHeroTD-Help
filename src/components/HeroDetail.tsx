import type { CSSProperties } from 'react'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import { humanizeStyle } from './format'
import { HeroHead } from './HeroHead'
import type { ResultPin } from './team/result-view'

interface HeroDetailProps {
  lang: Lang
  /** The hero copy picked on the map or in the strip; null shows a short hint. */
  pin: ResultPin | null
  /** Copies with the same style and settings. */
  count: number
  onClose: () => void
}

const HEAD_SIZE = 40
const percent = (share: number): number => Math.round(share * 100)

/** The picked hero: its style, the settings to set in game, and its share of the kills. */
export function HeroDetail({ lang, pin, count, onClose }: HeroDetailProps) {
  if (!pin) {
    return (
      <div className="detail" aria-live="polite">
        <span className="detail__hint">{t(lang, 'detail.hint')}</span>
      </div>
    )
  }

  const kills = percent(pin.shareOfKills)
  const meter = { '--pct': `${kills}%` } as CSSProperties
  return (
    <div className="detail is-open" aria-live="polite">
      <HeroHead head={pin.head} name={pin.name} size={HEAD_SIZE} className="detail__head" />
      <span className="detail__name">
        {pin.name}
        {count > 1 ? <span className="count-badge">×{count}</span> : null}
      </span>
      <span className="style-chip" lang="en">
        {humanizeStyle(pin.style)}
      </span>
      <span className={pin.skillSupport ? 'detail__setting is-on' : 'detail__setting'}>
        {t(lang, pin.skillSupport ? 'detail.supportOn' : 'detail.supportOff')}
      </span>
      <span className="detail__setting">{t(lang, 'detail.range', { pct: percent(pin.rangeSlider) })}</span>
      <span className="detail__meter" style={meter} aria-hidden="true" />
      <span className="detail__reason">{t(lang, 'detail.kills', { pct: kills })}</span>
      <button type="button" className="detail__close" aria-label={t(lang, 'detail.close')} onClick={onClose}>
        ×
      </button>
    </div>
  )
}
