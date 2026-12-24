// The speed the game runs at (cf::bbc, pipeline/time-model.json gameSpeed) and real time from game time: the game
// clock runs at Time.deltaTime × that speed, so a wave of g game seconds takes g / speed real seconds.
import type { TimeModel } from './types'

export interface SpeedInputs {
  /** The speed setting (gameSpeedNormal). */
  setting: number
  runeMaster: number
  /** Run-scoped terms: a wave perk level and its effect, and the game speed spell's level while it runs. */
  wavePerk?: number
  wavePerkEffect?: number
  spellLevel?: number
}

/** gameSpeedWithTempEffects for these inputs; leave the run-scoped ones out for the speed of a run without them. */
export function gameSpeedOf(inputs: SpeedInputs, model: TimeModel): number {
  const { extrasAbove, add, spell, cap } = model.gameSpeed
  let speed = inputs.setting
  if (inputs.setting > extrasAbove.value) {
    for (const term of add) {
      const level = term.term === 'wavePerk' ? (inputs.wavePerk ?? 0) * (inputs.wavePerkEffect ?? 0) : term.term === 'runeMaster' ? inputs.runeMaster : 0
      speed += term.factor * level
    }
  }
  if (inputs.spellLevel !== undefined && inputs.spellLevel > 0) {
    speed *= 1 + Math.min(inputs.spellLevel, spell.levelCap) * spell.perLevel
  }
  return Math.min(speed, cap.value)
}

/** The highest speed the player can set (ci::bhw): base + the upgrade levels, or the ad speed while it runs. */
export function highestSpeedSetting(upgradeLevels: readonly number[], model: TimeModel, withAd: boolean): number {
  const { base, withAd: adSpeed } = model.gameSpeed.highestSetting
  return withAd ? adSpeed : upgradeLevels.reduce((total, level) => total + level, base)
}

/** Real seconds of `gameSeconds` at a game speed. */
export function realSeconds(gameSeconds: number, speed: number): number {
  if (!(speed > 0)) throw new Error('a game speed must be above 0')
  return gameSeconds / speed
}
