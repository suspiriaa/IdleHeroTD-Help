// Shapes of the wave simulation: its options, its result and the record of each enemy it played.
import type { RealizedTags } from '../team-eval/kill-share'
import type { Goal, GroundPosition } from '../team-eval/types'

/** One enemy of an explicit wave: a kind of the wave model, optionally its lane and spawn delay. */
export interface SpawnSpec {
  /** An enemy id of the wave model: tier1, tier2, tier3, boss or boss+golden. */
  kind: string
  /** Lane index; drawn when absent. */
  lane?: number
  /** Game seconds before it spawns, counted from the start of its wave; the spawn spacing when absent. */
  delay?: number
}

export interface SimOptions {
  seed: number
  /** Waves to play; the reference wave of the account first, then the ones after it. */
  waves: number
  /** Frame time in real seconds (default 0.05); a frame advances the game by dt × gameSpeed. */
  dt?: number
  /** gameSpeedWithTempEffects (default 1). */
  gameSpeed?: number
  /** Index of the shield scenario of the wave model to play; by default each wave draws one by weight. */
  scenario?: number
  /** Explicit waves in place of the wave composition (their number replaces `waves`). */
  spawns?: ReadonlyArray<ReadonlyArray<SpawnSpec>>
  /** Keep the shots, the skill casts and the starting skill states in `trace`. */
  trace?: boolean
}

/** How one enemy of the simulation ended. */
export interface EnemyRecord {
  /** Order of creation over the whole simulation. */
  id: number
  /** Wave index from 0. */
  wave: number
  kind: string
  lane: number
  /** Game seconds since the start. */
  spawnedAt: number
  endedAt: number
  /** Team index of the hero that landed the last hit; -1 for an enemy that leaked. */
  killer: number
  /** Arc length where it died (the lane length for a leak). */
  arc: number
  /** Ground point of the death; null for a leak. */
  point: GroundPosition | null
  /** True when the last hit took it from full HP. */
  oneShot: boolean
  realized: RealizedTags
}

/** One attack: who, on whom, when, and what the target looked like to the hero then. */
export interface ShotRecord {
  /** Team index of the hero. */
  index: number
  /** Id of the target enemy. */
  enemy: number
  firedAt: number
  /** When its projectile lands; null for an attack that sends none (damage 0, or an area or strikes cast). */
  landsAt: number | null
  /** Damage as a share of the target's HP, before crit. */
  damage: number
  /** The attack casts the hero's skill. */
  cast: boolean
  /** The target's futureHp before the attack, whether it carried the hero type's mark, and whether the hero's skill was ready. */
  futureHp: number
  marked: boolean
  ready: boolean
}

export interface SimTrace {
  /** The shield scenario each wave played (index into the wave model's scenarios). */
  waves: Array<{ wave: number; scenario: number }>
  shots: ShotRecord[]
  /** Skill casts: hero team index, time and the id of the target enemy. */
  casts: Array<{ index: number; at: number; enemy: number }>
  /** The skill state each hero starts with (seconds of active time and cooldown left). */
  initial: Array<{ index: number; active: number; cooldown: number }>
}

export interface SimResult {
  /** Kills by placement slot, then by enemy kind. */
  killsBySlot: Record<number, Record<string, number>>
  leaked: number
  /** Game seconds the waves took. */
  seconds: number
  /** log10 of the yield of each goal from the played kills (team-eval goal yields; dps is the team DPS). */
  yieldLog10: Record<Goal, number>
  /** Kills of each slot over the enemies spawned. */
  shareBySlot: Record<number, number>
  spawned: number
  /** Projectiles that landed on an enemy already dead or gone. */
  wastedShots: number
  records: EnemyRecord[]
  trace?: SimTrace
}
