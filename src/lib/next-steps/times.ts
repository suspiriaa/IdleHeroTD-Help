// How long a step of "what to do now" takes at the rates the game measured (pipeline/time-model.json): a milestone's
// gold over the gold rate, a rank's exp over the hero type's part of the exp rate. While the run's rates have not
// settled (the game's ramp over the first minutes since the prestige) the best rates are used, and the time says
// so. Kill exp is paid only on a run wave above the run's highest one, so a farming run gets no rank time. The
// times are shown next to the steps; they never change the steps' order.
import type { StoredRate } from '../save/types'
import { rampOf, hoursTo } from '../time/rates'
import { expToRank } from '../time/rank-exp'
import type { TimeModel, TimeSave } from '../time/types'
import type { Step } from './types'

export type StepTime =
  | { kind: 'now' }
  | { kind: 'hours'; hours: number; rate: 'gold' | 'exp'; basis: 'current' | 'best' }
  | { kind: 'noRate'; rate: 'gold' | 'exp' }
  /** The run farms waves it has passed: rank exp comes only on new waves. */
  | { kind: 'newWavesOnly' }
  /** The hero type lands no kill at the reference wave, so it gains no kill exp. */
  | { kind: 'noKills' }

export interface StepTimeInputs {
  /** The gold balance, log10. */
  goldLog10: number
  rates: { gold: StoredRate; exp: StoredRate }
  time: TimeSave
  /** The run's wave (onWaveNum). */
  runWave: number
  /** By hero id, the hero type's part of the team's kill exp (gains.ts); null when nothing was measured. */
  expShares: Readonly<Record<string, number>> | null
  /** By hero id, its HeroId (the index of the save's hero list). */
  heroIndex: Readonly<Record<string, number>>
}

/** True once the game's ramp is full: the run's rates are its own. */
export const ratesSettled = (time: TimeSave, model: TimeModel): boolean => rampOf(time.tracked.seconds, model) === 1

// The rate a time uses: the current one once settled, else (or without a current one) the best.
function rateOf(rate: StoredRate, settled: boolean): { log10: number | null; basis: 'current' | 'best' } {
  if (settled && rate.currentLog10 !== null && Number.isFinite(rate.currentLog10)) return { log10: rate.currentLog10, basis: 'current' }
  return { log10: rate.bestLog10 !== null && Number.isFinite(rate.bestLog10) ? rate.bestLog10 : null, basis: 'best' }
}

function timeAt(needLog10: number, haveLog10: number, rate: { log10: number | null; basis: 'current' | 'best' }, name: 'gold' | 'exp'): StepTime {
  const hours = hoursTo(needLog10, haveLog10, rate.log10)
  if (hours === 0) return { kind: 'now' }
  if (hours === null) return { kind: 'noRate', rate: name }
  return { kind: 'hours', hours, rate: name, basis: rate.basis }
}

function rankTime(step: Step, inputs: StepTimeInputs, model: TimeModel, settled: boolean): StepTime | null {
  const index = inputs.heroIndex[step.heroId]
  const hero = index === undefined ? undefined : inputs.time.heroes[index]
  if (!hero || inputs.expShares === null) return null
  if (inputs.runWave <= inputs.time.runHighestWave) return { kind: 'newWavesOnly' }
  const share = inputs.expShares[step.heroId] ?? 0
  if (!(share > 0)) return { kind: 'noKills' }
  const missing = expToRank(hero.rankExp, step.to, hero.ascension, model)
  if (missing <= 0) return { kind: 'now' }
  const rate = rateOf(inputs.rates.exp, settled)
  const heroRate = { ...rate, log10: rate.log10 === null ? null : rate.log10 + Math.log10(share) }
  return timeAt(Math.log10(missing), -Infinity, heroRate, 'exp')
}

/** The time a step takes, or null when there is nothing to say (a mastery level, a hero the save lacks). */
export function stepTime(step: Step, inputs: StepTimeInputs, model: TimeModel): StepTime | null {
  const settled = ratesSettled(inputs.time, model)
  if (step.kind === 'milestone') {
    if (step.goldLog10 === null) return null
    return timeAt(step.goldLog10, inputs.goldLog10, rateOf(inputs.rates.gold, settled), 'gold')
  }
  return step.kind === 'rank' ? rankTime(step, inputs, model, settled) : null
}
