// The running state of a simulation: the enemies of the current wave, the timers of every hero, the
// hits on their way and what has been recorded. Frames change it in place (it never leaves the run).
import type { Rng } from './rng'
import type { EnemyRecord, SimTrace } from './types'
import type { SimWorld } from './world'
import type { GroundPosition } from '../team-eval/types'

export const WAITING = 0
export const ALIVE = 1
export const DEAD = 2
export const LEAKED = 3

export interface Enemy {
  id: number
  wave: number
  /** Index into world.kinds. */
  kind: number
  lane: number
  /** Game seconds left before it spawns. */
  delay: number
  state: number
  spawnedAt: number
  arc: number
  /** Index of the lane point it walks toward. */
  segment: number
  position: GroundPosition
  /** HP left as a share of its HP; futureHp also takes the hits on their way (by.futureHp). */
  hp: number
  futureHp: number
  /** by.hde: game seconds a spent futureHp still waits before it is set back to the HP left. */
  futureWait: number
  /** by.hdf: real seconds since its auras were last evaluated, and the damage-taken factor found then. */
  auraClock: number
  curse: number
  /** by.distanceToTower as last refreshed, and the seconds since. */
  distance: number
  refresh: number
  /** By mark group: team index of the hero whose mark it carries, -1 without. */
  marks: number[]
}

export interface HeroTimers {
  /** Attack timer (cl.hhe) and retarget timer (cl.hhf). */
  attack: number
  retarget: number
  target: Enemy | null
  /** Skill active time and cooldown left. */
  active: number
  cooldown: number
  /** The mastery accumulator of a ballista or veteran (cl.ballistaMasteryExp, cl.veteranMasterySuperExp), float32; 0 for others. */
  accumulator: number
  /**
   * The cooldown buffs the hero holds, by SimWorld buff field (cl.warlockSkillCooldown, cl.necromancerSkillCooldown):
   * the value (0: none), the window left (cl.warlockSkillActiveTime, …) and the instant chance share written with it;
   * empty while the hero holds no buff (a cast gives it the fields, the end of its last window takes them away).
   */
  buffValue: number[]
  buffLeft: number[]
  buffInstant: number[]
  /**
   * The live buffs it holds, by the same fields (skills.json liveBuffs: cl.druidSkillDamage, cl.wizardSkillAttSpeed,
   * cl.necromancerSkillDamage, …; 0: none), cleared with their window.
   */
  buffDamage: number[]
  buffSpeed: number[]
  /** The splash share it holds, by the same fields (cl.templarSkillSplashDmg; 0: none), cleared with its window. */
  buffSplash: number[]
  /** The live hit over the hit without buffs, the attack interval and the range, as cl::bkm and cl::bkj last recomputed them. */
  damageFactor: number
  interval: number
  range: number
}

export type HitEvent =
  | { type: 'shot'; at: number; seq: number; hero: number; target: Enemy; damage: number; multiplier: number; radius: number }
  | { type: 'area'; at: number; seq: number; hero: number; fromKind: number }
  | { type: 'strike'; at: number; seq: number; hero: number; fromKind: number; targets: Enemy[] | null; left: number }

export interface SimState {
  world: SimWorld
  rng: Rng
  now: number
  enemies: Enemy[]
  /** Enemies of the current wave not yet dead or leaked. */
  pending: number
  heroes: HeroTimers[]
  events: HitEvent[]
  seq: number
  /** Damage of an attack as a share of HP, [hero][kind], under the wave's shield scenario. */
  damage: number[][]
  records: EnemyRecord[]
  nextId: number
  spawned: number
  wasted: number
  trace: SimTrace | null
}

/** HP at or below this share counts as 0 (sums of hits that should reach exactly 0 in floating point). */
export const DEAD_SHARE = 1e-9

/** by::zp: a futureHp at or below this share is spent. */
export const spent = (enemy: Enemy): boolean => enemy.futureHp <= DEAD_SHARE
