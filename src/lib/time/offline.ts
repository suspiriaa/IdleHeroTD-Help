// What a stay away pays (bt::yp, pipeline/time-model.json offline). The waves come first: the game tries
// wavesPerHour × hours of them and plays them with the offline clear test, which stops at the first wave the team
// cannot pass and never goes past the best wave; f, the share it played, splits the energy and exp. The caller
// gives the last wave the team passes (the offline clear test of team-eval), so this module stays free of the team.
import type { OfflineGain, OfflineInputs, TimeModel } from './types'

/** Waves the game tries for `hours` away (bt::yp IL_0239-IL_0259: truncated to an int). */
function attemptedWaves(inputs: OfflineInputs, hours: number, model: TimeModel): number {
  const { below, fallbackPerMinute } = model.offline.wavesPerHour
  const perHour = inputs.wavesPerHour < below ? fallbackPerMinute * inputs.highestSetting : inputs.wavesPerHour
  return Math.trunc(perHour * hours)
}

function expFactor(inputs: OfflineInputs, model: TimeModel): number {
  const { exp } = model.offline
  if (inputs.totalAscensions > 0) return exp.afterAscension
  return inputs.maxRankBeforeAscension >= exp.highRank.atLeast ? exp.highRank.factor : exp.factor
}

/** The pay of a stay of `secondsAway`; null below the minimum the game pays for. */
export function offlineGain(inputs: OfflineInputs, model: TimeModel): OfflineGain | null {
  const offline = model.offline
  const cap = inputs.hasPerk ? offline.capSecondsWithPerk.value : offline.capSeconds.value
  const seconds = Math.min(inputs.secondsAway, cap)
  if (!(seconds >= offline.minimumSeconds.value)) return null
  const hours = seconds / offline.secondsPerHour.value

  const attempted = attemptedWaves(inputs, hours, model)
  const room = Math.max(0, Math.min(inputs.bestWave, inputs.lastPassableWave) - inputs.runWave)
  const waves = Math.min(attempted, room)
  const played = attempted > 0 ? waves / attempted : 0

  const boost = inputs.bestWave < offline.boost.belowWave ? 1 + (1 - inputs.bestWave / offline.boost.belowWave) : 1
  const gems = 1 + offline.gemsPerLevel.value * inputs.gemsLevel
  const stuck = inputs.prestigeUnlocked ? offline.stuckFactor.afterPrestigeUnlock : offline.stuckFactor.value
  const scale = boost * gems

  const goldLog10 = Math.log10(hours * offline.gold.factor * scale) + inputs.bestGoldLog10
  const energyFactor = offline.energy.factor
  const energy = Math.round((hours * played * energyFactor + hours * (1 - played) * energyFactor * stuck) * inputs.bestEnergy * scale)
  const e = expFactor(inputs, model)
  const expRaw = (hours * played * e + hours * (1 - played) * (e / offline.exp.stuckDivisor) * stuck) * inputs.bestExp * scale
  const perHero = Math.round(expRaw * offline.exp.heroShare)

  const rankExpByHero: Record<string, number> = {}
  for (const heroId of inputs.activeHeroes) rankExpByHero[heroId] = (rankExpByHero[heroId] ?? 0) + perHero
  return { seconds, attemptedWaves: attempted, waves, goldLog10, energy, exp: Math.round(expRaw), rankExpByHero }
}
