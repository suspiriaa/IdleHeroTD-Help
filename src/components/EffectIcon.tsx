import { mapData } from '../app-data'
import { assetUrl } from './assets'
import type { IconKey } from './format'

interface EffectIconProps {
  icon: IconKey
  /** Intrinsic size in CSS pixels; the surrounding component's stylesheet may scale it. */
  size: number
  /** Empty when a visible text next to the icon already names the effect. */
  alt?: string
}

/**
 * One of the game's effect icons. The energy icon is a white silhouette, so its wrapper is drawn
 * as a coloured disc that keeps it visible on light and dark cards alike.
 */
export function EffectIcon({ icon, size, alt = '' }: EffectIconProps) {
  const path = Object.hasOwn(mapData.icons, icon) ? mapData.icons[icon] : undefined
  if (!path) throw new Error(`Icon "${icon}" is not in the map data`)

  return (
    <span className={`effect-icon effect-icon--${icon}`}>
      <img
        className="effect-icon__img"
        src={assetUrl(path)}
        alt={alt}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
      />
    </span>
  )
}
