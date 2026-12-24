// Shapes of the team evaluator: a team on a map with an account, the synergies it activates, the
// aggregates it builds and the stats of each hero. Every game number comes from the model tables
// (pipeline/team-model/), the game data and the map data; nothing here is a game constant.
import type { HeroState, TeamAccount, TeamMember, TeamModels } from '../team-account/types'
import type { GameDataset, HeroRecord, MapData } from '../types'
import type { LevelDps } from './level-dps'

export type Goal = 'dps' | 'gold' | 'energy' | 'exp'

/** One synergy of game-data `ownedSynergies`: the owner hero type lists it in its slot. */
export interface OwnedSynergy {
  id: string
  ownerHeroId: string
  /** The owner first, then the partners in role order. */
  memberHeroIds: string[]
  slot: number
  requiredRank: number
  effectName: string
  scope: 'global' | 'personal'
  /** The amount in the neutral context (every multiplier 1). */
  amount: number
}

export type EvalGameData = GameDataset & { ownedSynergies: OwnedSynergy[] }

/**
 * A hero of the team. `slot` is the placement slot (placementNum). The optional settings default to
 * the game's own defaults: the full range, attacks on, and the level damage given as 1 (see `dps`).
 */
export interface EvalMember extends TeamMember {
  /** The Skill Support setting: the hero keeps its synergies and team terms but its attacks deal 0. */
  skillSupport?: boolean
  /** cp.rangeSlider, 0 to 1. */
  rangeSlider?: number
  /**
   * log10 of heroData.levelDps_big of this instance. When absent: the account's saved value for the hero
   * when the level is the saved one, else the level damage of the level (upgrade-model.json heroLevel).
   */
  levelDpsLog10?: number
}

export type EvalTeam = ReadonlyArray<EvalMember>

/** The shield pair of the save's current wave (bt.strongDmgType, bt.weakDmgType): hero classes. */
export interface CurrentShield {
  /** The wave the pair was read at (bt.onWaveNum). */
  wave: number
  strongClass: number
  weakClass: number
}

export interface EvalContext {
  models: TeamModels
  gameData: EvalGameData
  mapData: MapData
  /** `onMapNum` of the map, 0 to 6. */
  mapIndex: number
  account: TeamAccount
  /**
   * The save's current shield pair, when known. It is used when the reference wave is in the same
   * 50-wave block; otherwise the yields average over every pair (goals.json shieldAtUnknownWave).
   */
  currentShield?: CurrentShield
}

/** A ground position of a placement slot: the X and Z of its world point. */
export interface GroundPosition {
  x: number
  z: number
}

/** A team member resolved against the data: its hero record, account state, style in effect and position. */
export interface Instance {
  /** Order in the team list (cq.listActiveHeroes). */
  index: number
  slot: number
  heroId: string
  hero: HeroRecord
  state: HeroState
  /** The style asked for. */
  requestedStyle: string
  /** The style in effect: `balanced` while the hero type's rank is below the unlock rank of the style. */
  style: string
  /** The level the milestones are counted against: the member's own level when it has one, else the account's level for the hero. */
  level: number
  position: GroundPosition
  rangeSlider: number
  skillSupport: boolean
  /** The level damage of the instance (cp.levelDps_big). */
  levelDps: LevelDps
}

export interface ActiveSynergy {
  synergyId: string
  /** Placement slot of the owner instance. */
  ownerSlot: number
  ownerHeroId: string
  /** Synergy slot 1 to 16 of the owner hero type. */
  synergySlot: number
  effectName: string
  scope: 'global' | 'personal'
  /** The int amount of this activation (ci::bcz). */
  amount: number
}

/**
 * The aggregates of a team, by field name without the class prefix: `global` holds the team fields
 * (synergy…All, milestone…All, combatStyle…All, rank…All, asc…All), `personal` the fields of each
 * instance (synergy…Solo, milestone…Solo), keyed by placement slot.
 */
export interface Aggregates {
  global: Record<string, number>
  personal: Record<number, Record<string, number>>
}

/** A BigDouble-like value: mantissa in [1, 10) times 10^exponent, or mantissa 0 for zero. */
export interface BigValue {
  mantissa: number
  exponent: number
}

/** A proc: the chance in percentage points as the game sums it, and the amount multiplier. */
export interface ProcStats {
  chance: number
  amount: number
}

export interface CritStats {
  chance: number
  damage: number
  superChance: number
  superDamage: number
  ultraChance: number
  ultraDamage: number
  /** The divine crit (v17.1): its chance in points (cl::blk) and its damage factor (cl::blm). */
  divineChance: number
  divineDamage: number
  /** (1 − c) + c(1 − s)C + cs(1 − u)CS + csu(1 − d)CSU + csudCSUD. */
  expectation: number
}

export interface SkillStats {
  /** skills.json kind of the main effect (aura, team, control, dot, pulse, burst, mark, self). */
  kind: string
  /** skills.json applies of the main effect. */
  applies: string
  /** The formula of the main effect (skills.json formulas). */
  formula: string
  /** The value of the main effect at this skill power (the mean for a random form). */
  value: number
  /** skill-timing.json uptime form of the hero: `window` (share of time) or `castRate` (casts per second). */
  uptimeForm: string
  /** Skill duration points D. */
  duration: number
  /** Active time A, seconds. */
  activeTime: number
  /** Cooldown C, seconds. */
  cooldown: number
  /** Instant cooldown chance, percent. */
  instantChance: number
  /** Speed of the cooldown r (1 without buffs). */
  cooldownSpeed: number
  /** The mastery power mp. */
  masteryPower: number
}

export interface HeroStats {
  slot: number
  heroId: string
  style: string
  /** Full range in scene units (X/Z plane), the reach of the synergies this instance owns. */
  rangeWorld: number
  /** Expected DPS (cl::bkq) at the instance's level damage; 0 for a Skill Support hero. */
  dps: BigValue
  /** Attack speed, attacks per second, capped (cl::bkt). */
  attackSpeed: number
  /** The attack speed before the cap, and the cap (10 + ascAttSpeedMax): the live buffs multiply before it. */
  attackSpeedUncapped: number
  attackSpeedCap: number
  /** The crit of the expected DPS (cl::bkq: the stat methods with the switch false). */
  crit: CritStats
  /**
   * The crit of a live hit (cl::bko: the switch true) when a mastery term of live hits applies
   * (skill-mastery.json whens liveHits); absent when it is the crit. The wave simulation rolls it; the
   * closed form keeps `crit` (the term's closedForm model choice).
   */
  liveCrit?: CritStats
  /** Gold of this hero's kills, its own factor (cl::bly). */
  killGoldMult: number
  /** Kill exp multiplier of this hero's kills (the ben product). */
  killExpMult: number
  /** Flat kill exp of this hero's kills, added before the multiplier (the bem sum). */
  killExpFlat: number
  superExp: ProcStats
  ultraExp: ProcStats
  superGold: ProcStats
  ultraGold: ProcStats
  /** Skill power sp (integer). */
  skillPower: number
  /** Share of time the skill is active (`window`) or casts per second (`castRate`), see `skill.uptimeForm`. */
  skillUptime: number
  skill: SkillStats
}
