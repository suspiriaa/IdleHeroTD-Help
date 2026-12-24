// The per-hour rates the game measures (bt::yx, pipeline/time-model.json rates) and how long an amount takes at a
// rate. Amounts are log10, as everywhere in the economy: gold reaches 1e155 and beyond.
import type { TimeModel } from './types'

/**
 * The share bt::yx applies to a rate after `trackedSeconds` of play since the last prestige: null under the minimum,
 * then rampStart + rampPerMinute a minute, full from rampMax.
 */
export function rampOf(trackedSeconds: number, model: TimeModel): number | null {
  const { secondsPerMinute, minimumMinutes, rampStart, rampPerMinute, rampMax, rampScale } = model.rates
  const minutes = trackedSeconds / secondsPerMinute.value
  if (!(minutes >= minimumMinutes.value)) return null
  return Math.min(rampMax.value, rampStart.value + rampPerMinute.value * minutes) * rampScale.value
}

/**
 * Hours until a balance reaches a cost at a rate per hour, all log10: 0 when it is there already, null without a
 * positive rate.
 */
export function hoursTo(needLog10: number, haveLog10: number, rateLog10: number | null): number | null {
  if (haveLog10 >= needLog10) return 0
  if (rateLog10 === null || !Number.isFinite(rateLog10)) return null
  // need − have = need × (1 − 10^(have − need)), kept in log space.
  const missingLog10 = haveLog10 === -Infinity ? needLog10 : needLog10 + Math.log10(1 - 10 ** (haveLog10 - needLog10))
  return 10 ** (missingLog10 - rateLog10)
}
