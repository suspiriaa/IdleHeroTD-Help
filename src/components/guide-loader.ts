import type { ComponentType } from 'react'

/**
 * A loader for React.lazy that never rejects. React keeps a rejected lazy component rejected, so a
 * chunk that could not be fetched (the site was redeployed while the page stayed open, or the network
 * dropped) would leave a screen whose "Start over" can never work. The fallback is shown instead.
 */
export function withLoadFallback<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: ComponentType<P>,
): () => Promise<{ default: ComponentType<P> }> {
  return () => load().then(
    (component) => ({ default: component }),
    () => ({ default: fallback }),
  )
}
