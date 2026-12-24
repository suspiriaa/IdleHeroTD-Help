// The account context a team evaluation needs: what the player (or a new account) brings to a team.
import type { UpgradeModel } from '../save/types'

/** One hero type of the account. Copies of a hero in a team share it. */
export interface HeroState {
  /** `id` of the hero in the game data (HeroId order). */
  heroId: string
  /** Rank above 0. */
  owned: boolean
  rank: number
  /**
   * Level the milestones are counted against: the hero's own level in the saved run when it is
   * active there (the highest among its copies), otherwise `runLevel` of the account.
   */
  level: number
  /**
   * log10 of the level damage (levelDps_big) of the hero's active copy with that level, for a hero that
   * is active in the saved run; absent otherwise (the evaluator then takes the level damage of the level).
   */
  levelDpsLog10?: number
  masteryLevel: number
  /** The hero's ascension count. */
  ascensionLevel: number
  /**
   * The cards the player holds of the hero type (aggregation.json activation.copyCap.cards), a whole
   * number from 0: with the account's own heroes a team holds at most this many copies of it, and never
   * more than the copy cap. A neutral account holds the copy cap of every hero.
   */
  cards: number
  /**
   * Attribute levels by the field name of hero-attributes.json: the rank attributes of the attribute
   * preset in use, and the ascension upgrade levels (the `asc…` fields).
   */
  attributes: Record<string, number>
}

export interface PlacementSlot {
  /** Bonus name of goals-maps.json, or `empty` for a slot with none. */
  bonus: string
  /** Level of that bonus on the map; 0 for an empty slot. */
  level: number
}

export interface TeamAccount {
  source: 'save' | 'neutral'
  /** By hero id. */
  heroes: Record<string, HeroState>
  /**
   * Numeric save fields the model terms read, by save field name. A BigDouble field (name ends with
   * `_big`) is carried as log10, -Infinity for 0. A field the model reads without saying what it is (see
   * TeamFields.account, kind `open`) is present only in an account read from a save; a field that
   * is absent here counts as 0, and one absent from `flags` as false.
   */
  levels: Record<string, number>
  /** Boolean save fields, a list entry as `field[index]`. */
  flags: Record<string, boolean>
  /** Equipped map perks by map index (0 to 6), as perk ids of goals-maps.json. */
  mapPerksEquipped: Record<number, string[]>
  /** Level of every map perk by perk id; -1 while the perk is locked. */
  mapPerkLevels: Record<string, number>
  /** By map index: one entry per placement slot, in slot order. */
  placementSlots: Record<number, PlacementSlot[]>
  /** The wave a team is evaluated at: by default the wave of the saved run (currentWave), at least 1. */
  referenceWave: number
  /** The best wave reached. */
  bestWave: number
  /** The wave the saved run is on (bt.onWaveNum); the reference wave of a neutral account. */
  currentWave: number
  /**
   * The shield pair of the saved run (bt.strongDmgType, bt.weakDmgType): the hero classes the enemies of
   * its 50-wave block take more and less damage from. Absent for a neutral account.
   */
  currentShield?: { strong: number; weak: number }
  /**
   * The level a hero without a level of its own is taken to have (a modelChoice). Heroes are levelled
   * per run, so a hero that is not on the field in the saved run has none; the best estimate of the
   * level it would reach is that of the run's heroes: the highest level among the active heroes. It
   * is 0 for a save with no active hero (a fresh account has no run yet), and the chosen level for a
   * neutral account.
   */
  runLevel: number
}

/** One hero of a team: the hero, its combat style (name) and its placement slot. */
export interface TeamMember {
  heroId: string
  style: string
  slot: number
  /** The level the hero has in this team; the account's level for the hero when absent. */
  level?: number
}

/** A hero of a saved preset: its hero, style and slot, the level the preset stores and its target settings. */
export interface PresetMember extends TeamMember {
  level: number
  /** cp.targetSkillSupport: the hero casts its skill and its attacks deal nothing. */
  skillSupport: boolean
  /** cp.rangeSlider, 0 to 1. */
  rangeSlider: number
}

/** A saved preset of a map: its number (1 to 9) and its heroes, each with the level and settings the preset stores. */
export interface MapPreset {
  preset: number
  members: PresetMember[]
  /**
   * A hero of the preset uses a targeting setting the evaluator does not model (cp.targetNoSkills,
   * cp.targetSkillBossesOnly or cp.targetFocusBosses): the preset is evaluated as if it did not.
   */
  otherTargeting: boolean
}

/** Why a saved preset cannot be read: the codes the search gives a preset it cannot read (PresetProblem). */
export type PresetReadProblem = 'notATeam' | 'memberShape' | 'unknownHero' | 'unknownStyle' | 'slotOffMap' | 'duplicateSlot'

/** A saved preset that cannot be read: why, the entry it is in (null for the list) and the save fields concerned. */
export interface UnreadablePreset {
  preset: number
  reason: PresetReadProblem
  member: number | null
  fields: string[]
}

/** The saved presets of a map: those that can be read and those that cannot, each by preset number. Empty presets are in neither. */
export interface MapPresets {
  presets: MapPreset[]
  unreadable: UnreadablePreset[]
}

/** The part of the game data the account layer reads. */
export interface TeamGameData {
  heroes: ReadonlyArray<{ id: string; heroClassIndex: number }>
}

export interface ReadTeamAccountOptions {
  /** A whole number from 1. Defaults to the wave of the saved run, or 1 when that is 0. */
  referenceWave?: number
}

/**
 * What a save field is, as far as the model tables say:
 * - `level`: a number (a level, a stored multiplier, or a BigDouble as log10);
 * - `flag`: a boolean;
 * - `list`: a list of booleans, read entry by entry;
 * - `open`: named by a term that does not say, so it is read as it is stored.
 */
export type AccountKind = 'level' | 'flag' | 'list' | 'open'

/** A save field a model table reads, with the kind that table gives it. */
export interface FieldMention {
  field: string
  kind: AccountKind
  /** The entry of a list field the table reads. */
  index?: number
  /** The value a new account holds, when the table gives it (a `newAccount` switch next to the field it loads). */
  newAccount?: boolean
}

/** A table of pipeline/team-model/, scanned for the save fields it reads. */
export type ModelTable = Record<string, unknown>

export interface StylesTable extends ModelTable {
  /** By style name. */
  styles: Record<string, { enumValue: number }>
}

/** aggregation.json, as far as the account layer reads it: the copy cap and where a hero's cards are kept. */
export interface AggregationTable extends ModelTable {
  activation: {
    copyCap: {
      value: number
      /** The field of a hero list entry that holds the hero's cards. */
      cards: { list: string; field: string }
    }
  }
}

export interface HeroAttributesTable extends ModelTable {
  rankAttributes: Record<string, unknown>
  ascension: Record<string, unknown>
}

export interface GoalsAccountEntry {
  field: string
  op: string
  index?: number
  /** Id of an upgrade of pipeline/upgrade-model.json. */
  upgrade?: string
  /** `perLevelBonus` or `maxLevelBonus`: the entry reads that bonus field of the upgrade. */
  upgradePart?: string
}

export interface GoalsAccountTable extends ModelTable {
  entries: GoalsAccountEntry[]
}

export interface GoalsMapsTable extends ModelTable {
  mapPerks: {
    maps: Array<{ onMapNum: number; prefix: string }>
    perks: Array<{ perk: string; enumIndex: number; onMapNum: number; levelField: string }>
  }
  placementBonuses: {
    /** `levelField` has `{N}` where the map number goes. */
    bonuses: Array<{ bonus: string; enumIndex: number; levelField: string }>
    /** The value a placement slot holds when it has no bonus. */
    empty: { bonus: string; enumIndex: number }
  }
}

/** `pipeline/upgrade-model.json`, with the ids of its upgrades. */
export type AccountUpgradeModel = Omit<UpgradeModel, 'upgrades'> & {
  upgrades: Array<UpgradeModel['upgrades'][number] & { id: string }>
}

/**
 * The model tables: pipeline/upgrade-model.json and the files of pipeline/team-model/. Only the
 * tables the account layer reads by name are typed in full; every other table is scanned as it is.
 */
export interface TeamModels {
  upgradeModel: AccountUpgradeModel
  styles: StylesTable
  heroAttributes: HeroAttributesTable
  goalsMaps: GoalsMapsTable
  goalsAccount: Record<string, GoalsAccountTable>
  aggregation: AggregationTable
  skills: ModelTable
  skillsDamage: ModelTable
  skillsEconomy: ModelTable
  skillsSupport: ModelTable
  skillMastery: ModelTable
  skillPower: ModelTable
  skillTiming: ModelTable
  goals: ModelTable
  goalsInputs: ModelTable
  goalsWaves: ModelTable
  goalsPvpBoss: PvpBossTable
}

/** A statistic the save keeps of an Immortal Boss attempt (goals-pvp-boss.json save.last / save.best). */
export type PvpBossStat = 'score' | 'hits' | 'seconds' | 'normalCrits' | 'superCrits' | 'ultraCrits' | 'divineCrits'

/**
 * pipeline/team-model/goals-pvp-boss.json, the parts read by name: the enum values and the save fields
 * (written without their class, so the team account's scan of `bt::` names leaves them to their own reader).
 */
export interface PvpBossTable {
  buildGuid: string
  enums: {
    enemyClass: { value: number }
    heroClass: Record<'melee' | 'mage' | 'range', number>
    modifier: Record<'empty' | 'noImmunity' | 'immuneMelee' | 'immuneMage' | 'immuneRange', number>
  }
  save: {
    saveClass: string
    league: { field: string }
    modifier: { field: string }
    attempts: { field: string }
    last: { fields: Record<PvpBossStat, string> }
    best: { fields: Record<PvpBossStat, string> }
  }
  score: { cap: { value: number } }
}
