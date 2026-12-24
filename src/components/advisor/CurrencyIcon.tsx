import { mapData, upgradeData, upgradeModel } from '../../app-data'
import { assetUrl } from '../assets'

/** Picture of a currency (or of the exp rate) under public/game-assets/; null when the data has none. */
export function currencyIconPath(currency: string): string | null {
  if (currency === 'exp') return mapData.icons.exp ?? null
  const key = Object.hasOwn(upgradeModel.currencies, currency) ? upgradeModel.currencies[currency].icon : undefined
  return key !== undefined && Object.hasOwn(upgradeData.icons, key) ? upgradeData.icons[key] : null
}

interface CurrencyIconProps {
  currency: string
  size: number
  /** Empty when a visible text next to the icon already names the currency. */
  alt?: string
}

/** The icon the game shows next to prices in this currency. A missing icon leaves a gap, never an error. */
export function CurrencyIcon({ currency, size, alt = '' }: CurrencyIconProps) {
  const path = currencyIconPath(currency)
  if (!path) return null
  return (
    <img
      className="currency-icon"
      src={assetUrl(path)}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  )
}
