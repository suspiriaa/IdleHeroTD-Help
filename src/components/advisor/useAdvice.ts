import { useMemo } from 'react'
import { gameData, upgradeData, upgradeModel } from '../../app-data'
import { buildAdvice } from '../../lib/advisor'
import type { AdviceView, Horizon } from '../../lib/advisor'
import type { AccountState } from '../../lib/save/types'

/** The advice for a loaded account, or a failure the screen reports with a fixed message. */
export type AdviceResult = { kind: 'ok'; view: AdviceView } | { kind: 'failed' }

// One advice per account and horizon (about 100 ms each), so switching the horizon back is instant.
// Weakly keyed: a cleared account takes its advice with it.
const cache = new WeakMap<AccountState, Partial<Record<Horizon, AdviceResult>>>()

function computeAdvice(account: AccountState, horizon: Horizon): AdviceResult {
  try {
    return { kind: 'ok', view: buildAdvice(account, upgradeData, upgradeModel, gameData, { horizon }) }
  } catch {
    // The message may name fields of the save; the screen shows its own fixed text instead.
    return { kind: 'failed' }
  }
}

function adviceFor(account: AccountState, horizon: Horizon): AdviceResult {
  const known = cache.get(account)
  const hit = known?.[horizon]
  if (hit) return hit
  const result = computeAdvice(account, horizon)
  cache.set(account, { ...known, [horizon]: result })
  return result
}

export function useAdvice(account: AccountState | null, horizon: Horizon): AdviceResult | null {
  return useMemo(() => (account ? adviceFor(account, horizon) : null), [account, horizon])
}
