import { useState } from 'react'
import { assetUrl } from './assets'

interface HeroHeadProps {
  /** Head picture path under public/game-assets/, or null when the hero has no art. */
  head: string | null
  name: string
  /** Intrinsic size in CSS pixels; the surrounding component's stylesheet may scale it. */
  size: number
  className?: string
}

/** A hero portrait; heroes without art, or whose picture fails to load, get a drawn silhouette instead of a broken image. */
export function HeroHead({ head, name, size, className = '' }: HeroHeadProps) {
  // The path that failed to load; a different path gets a fresh try.
  const [failedHead, setFailedHead] = useState<string | null>(null)
  const classes = `hero-head ${className}`.trim()
  if (!head || head === failedHead) {
    return <span className={`${classes} head-silhouette`} role="img" aria-label={name} />
  }
  return (
    <img
      className={classes}
      src={assetUrl(head)}
      alt={name}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setFailedHead(head)}
    />
  )
}
