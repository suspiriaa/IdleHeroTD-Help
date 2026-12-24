// The bleeds on the Immortal Boss (goals-pvp-boss.json bleeds): each tick is a skill hit of its own through by::zt.
// The forester's skill hit sets a bleed of that hit before its crit × (a + b·sp) (skills-damage.json forester),
// ticking every interval while the forester's skill is active (tick k × (1 + perLevel·mp·L·(k − 1)),
// skill-mastery.json forester), crit allowed, and cleared once it is not; the militia's skill hit, with a mastery
// level, sets one of that hit with its crit × perLevel·mp·L for a number of ticks (skill-mastery.json militia),
// ticked by the boss's own clock without crit. A bleed replaces one not larger.
import type { TeamModels } from '../team-account/types'
import type { BossRules } from './table'

export interface BleedSpec {
  forester: { a: number; b: number; growth: number; interval: number }
  militia: { perLevel: number; ticks: number; interval: number }
}

/** What a hero brings to the bleeds: its role, skill power, mastery level and mastery power. */
export interface BleedHero {
  role: 'forester' | 'militia' | null
  power: number
  mastery: number
  masteryPower: number
}

export interface BleedState {
  /** The forester's bleed (by.hdp, its source by.hdq, by.foresterSkillBleedTime, by.hed); hero −1 without one. */
  forester: { share: number; hero: number; timer: number; growth: number }
  /** The militia's bleed (by.hdu, its source by.hdv, by.militiaMasteryBleedTimes). */
  militia: { share: number; hero: number; left: number }
  /** The boss's own clock of the militia ticks (by.heg). */
  clock: number
}

type Json = Record<string, any>

export const bleedRoleOf = (heroId: string): BleedHero['role'] => (heroId === 'forester' || heroId === 'militia' ? heroId : null)

export function bleedSpec(models: TeamModels, table: BossRules): BleedSpec {
  const forester = (models.skillsDamage as unknown as Json).skills.forester.effect
  const mastery = (models.skillMastery as unknown as Json).mastery
  if (forester.applies !== 'bleedPerSecond' || mastery.forester.applies !== 'bleedPerTick' || mastery.militia.applies !== 'bleedPerSecond') {
    throw new Error('the skill tables lack a bleed the boss model reads')
  }
  const bleeds = (table as unknown as Json).bleeds
  return {
    forester: { a: forester.a, b: forester.b, growth: mastery.forester.perLevel, interval: bleeds.forester.interval },
    militia: { perLevel: mastery.militia.perLevel, ticks: mastery.militia.ticks.value, interval: bleeds.militia.interval },
  }
}

export function newBleeds(): BleedState {
  return { forester: { share: 0, hero: -1, timer: 0, growth: 0 }, militia: { share: 0, hero: -1, left: 0 }, clock: 0 }
}

/** The forester's skill hit of `hit` (a share, before its crit) sets its bleed unless a larger one is carried. */
export function setForesterBleed(spec: BleedSpec, state: BleedState, index: number, hero: BleedHero, hit: number): void {
  const share = hit * (spec.forester.a + spec.forester.b * hero.power)
  if (share < state.forester.share) return
  state.forester = { share, hero: index, timer: spec.forester.interval, growth: 0 }
}

/** The militia's skill hit of `hit` (a share, with its crit) sets its bleed, with a mastery level, unless a larger one is carried. */
export function setMilitiaBleed(spec: BleedSpec, state: BleedState, index: number, hero: BleedHero, hit: number): void {
  if (hero.mastery <= 0) return
  const share = hit * spec.militia.perLevel * hero.masteryPower * hero.mastery
  if (share < state.militia.share) return
  state.militia = { share, hero: index, left: spec.militia.ticks }
}

/**
 * One frame of the bleeds: the forester's ticks while its skill is active (cleared once it is not), then the boss's
 * clock and the militia's ticks. `hit` lands a tick: hero, share and whether it may crit.
 */
export function tickBleeds(
  spec: BleedSpec, state: BleedState, heroes: ReadonlyArray<BleedHero>, step: number,
  active: (index: number) => boolean, hit: (index: number, share: number, crit: boolean) => void,
): void {
  const forester = state.forester
  if (forester.timer > 0) {
    forester.timer -= step
    if (forester.hero >= 0 && active(forester.hero)) {
      if (forester.timer <= 0) {
        forester.timer = spec.forester.interval
        const source = heroes[forester.hero]
        hit(forester.hero, forester.share * (1 + forester.growth), true)
        if (source.mastery > 0) forester.growth += spec.forester.growth * source.masteryPower * source.mastery
      }
    } else {
      state.forester = { share: 0, hero: -1, timer: 0, growth: 0 }
    }
  }
  state.clock += step
  if (state.clock < spec.militia.interval) return
  state.clock = 0
  const militia = state.militia
  if (militia.left <= 0) return
  militia.left -= 1
  if (militia.hero >= 0) hit(militia.hero, militia.share, false)
}
