// The rules of an Immortal Boss attempt (pipeline/team-model/goals-pvp-boss.json): who can hit the boss in a
// league under the event's modifier (immunity), whose hits count half (score.half), when only skill and spell
// hits count (immunity.skillsOnly), what one hit adds to the score (score.perHit, score.tiers) and how the
// running score of an attempt stops at the cap or at a kill (score.cap, score.kill, hp). Pure.
import { roundHalfEven } from '../economy/game-math'
import { bigRoundLog10 } from '../team-eval/big'
import type { BossRules, TierName } from './table'

/** The league and the modifier of an event (save.league, save.modifier). */
export interface BossEvent {
  league: number
  modifier: number
}

/** The highest crit tier of a hit, from none to divine (by::zt IL_0112 IL_0161 IL_01B7 IL_01F2). */
export const TIER = Object.freeze({ none: 0, normal: 1, super: 2, ultra: 3, divine: 4 })
export type Tier = (typeof TIER)[keyof typeof TIER]
const TIER_NAMES: Readonly<Record<Exclude<Tier, 0>, TierName>> = { 1: 'normal', 2: 'super', 3: 'ultra', 4: 'divine' }

/** The modifier that names a hero class: immuneMelee for melee, immuneMage for mage, immuneRange for range. */
function modifierOfClass(table: BossRules, heroClass: number): number {
  const { heroClass: classes, modifier } = table.enums
  if (heroClass === classes.melee) return modifier.immuneMelee
  if (heroClass === classes.mage) return modifier.immuneMage
  if (heroClass === classes.range) return modifier.immuneRange
  throw new RangeError(`hero class ${heroClass} is none of the table's`)
}

/**
 * Whether a hero of a class can hit the boss (cl::bmi): in Diamond not the modifier's class; from Master on
 * only the modifier's class, or every class with noImmunity; below Diamond everyone.
 */
export function canHit(table: BossRules, event: BossEvent, heroClass: number): boolean {
  const named = modifierOfClass(table, heroClass) === event.modifier
  if (event.league >= table.immunity.master.league) return named || event.modifier === table.enums.modifier.noImmunity
  if (event.league === table.immunity.diamond.league) return !named
  return true
}

/** Whether the hits of a hero of a class count half: Silver and Gold, the modifier's class (by::zt IL_15C9-IL_1662). */
export function halved(table: BossRules, event: BossEvent, heroClass: number): boolean {
  return table.score.half.leagues.includes(event.league) && modifierOfClass(table, heroClass) === event.modifier
}

/** Whether only skill and spell hits count: from Master on with noImmunity (by::zt IL_12AD-IL_12E1). */
export const skillsOnly = (table: BossRules, event: BossEvent): boolean =>
  event.league >= table.immunity.skillsOnly.league && event.modifier === table.enums.modifier.noImmunity

/** What a hit adds to the score, and the value before the rounding (what the boss's hit points lose). */
export interface HitValue {
  score: number
  value: number
}

/** The factor of a crit tier (a float32 constant of by::zt); 1 for no crit. */
function tierFactor(table: BossRules, tier: Tier): number {
  if (tier === TIER.none) return 1
  const entry = table.score.tiers.values.find((candidate) => candidate.tier === TIER_NAMES[tier])
  if (!entry) throw new Error(`goals-pvp-boss.json has no crit tier ${TIER_NAMES[tier]}`)
  return Math.fround(entry.value)
}

/**
 * One hit of damage 10^hitLog10 (crit damage included): log10 of the damage rounded by BigDouble::cfc, times
 * the factor of its crit tier, halved for a hero of the halved class, then Math.Round (half to even). A hit
 * that rounds to nothing adds nothing.
 */
export function hitValue(table: BossRules, hitLog10: number, tier: Tier, half: boolean): HitValue {
  const rounded = bigRoundLog10(hitLog10)
  if (!(rounded > -Infinity)) return { score: 0, value: 0 }
  const scaled = rounded * tierFactor(table, tier)
  const value = half ? scaled / table.score.half.value : scaled
  return { score: roundHalfEven(value), value }
}

/** The running statistics of an attempt, as the save keeps them, and the boss's hit points left. */
export interface Tally {
  score: number
  hits: number
  crits: Record<TierName, number>
  /** Hit points left, in score units (hp: the boss loses each hit's value before the rounding). */
  hpLeft: number
  killed: boolean
  /** The score's cap and the score a kill sets (score.cap, score.kill). */
  cap: number
  killScore: number
}

export function newTally(table: BossRules): Tally {
  return {
    score: 0, hits: 0, crits: { normal: 0, super: 0, ultra: 0, divine: 0 }, hpLeft: table.hp.value, killed: false,
    cap: table.score.cap.value, killScore: table.score.kill.value,
  }
}

/** Counts a hit into the tally: the score stops at the cap; a hit that takes the hit points to 0 sets the kill score. */
export function addHit(tally: Tally, hit: HitValue, tier: Tier): void {
  tally.hits += 1
  if (tier !== TIER.none) tally.crits[TIER_NAMES[tier]] += 1
  tally.score = Math.min(tally.cap, tally.score + hit.score)
  tally.hpLeft -= hit.value
  if (tally.hpLeft <= 0 && !tally.killed) {
    tally.killed = true
    tally.score = tally.killScore
  }
}
