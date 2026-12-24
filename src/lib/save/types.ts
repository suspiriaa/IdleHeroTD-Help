/** The decoded save: the JSON object the game stores, without its personal fields. */
export type RawSave = Record<string, unknown>

export type SaveDecodeErrorCode = 'not-base64' | 'not-gzip' | 'not-json' | 'not-idleherotd' | 'too-large'

/** Keys of `currencies` in pipeline/upgrade-model.json. */
export type CurrencyId =
  | 'gold'
  | 'energy'
  | 'gems'
  | 'prestigePoints'
  | 'tech'
  | 'techSupreme'
  | 'tournamentPoints'
  | 'tickets'
  | 'tokensBlue'
  | 'tokensRed'
  | 'tokensGreen'
  | 'tokensSupreme'
  | 'masteryPoints'

export type RateId = 'gold' | 'energy' | 'exp' | 'waves'

/** The game's own rate: a stored per-hour value, as log10. Null when none is stored. */
export interface StoredRate {
  currentLog10: number | null
  bestLog10: number | null
}

export interface ActiveHero {
  /** Index into the game data's hero list (HeroId). */
  heroId: number
  heroClassIndex: number
  level: number
  freeLevels: number
  levelDpsLog10: number
  levelCostLog10: number
}

export interface AccountState {
  /** `lastVersionPlayed` as text, for example "17.1". */
  version: string
  /** True when the save was last played on a build older than 17; its layout may differ. */
  isOldVersion: boolean
  progress: {
    mapIndex: number
    wave: number
    bestWave: number
    /** Best wave per map, index = map number (0 to 6). */
    bestWaveByMap: number[]
    lastPrestigeWave: number
  }
  enemy: {
    baseHpLog10: number
    strongClass: number
    weakClass: number
  }
  /** log10 of each balance; -Infinity for 0. */
  currencies: Record<CurrencyId, { log10: number }>
  rates: Record<RateId, StoredRate>
  /**
   * Save field -> level: every upgrade of the model, the level-kind inputs, the bonus levels the
   * upgrades read and the levels of the cells other cells need first.
   */
  levels: Record<string, number>
  /** Boolean inputs by save field; a list entry is keyed `field[index]`. */
  flags: Record<string, boolean>
  /** Values derived from the hero lists that a gate compares (see readRankValues in heroes.ts). */
  rankValues: { maxRankBeforeAscension: number }
  activeHeroes: ActiveHero[]
  /** Rank of every hero, index = HeroId. */
  heroRanks: number[]
  settings: { gameSpeed: number; automation: boolean }
  times: { lastPlayed: string | null }
}

/** The part of pipeline/upgrade-model.json the save reader uses. */
export interface UpgradeModel {
  currencies: Record<string, { saveField: string; kind: string }>
  rates: Record<string, { current: string; best: string | null; kind: string }>
  paramInputs: Array<{ saveField: string; kind: string; index?: number }>
  upgrades: Array<{
    saveField: string
    perLevelBonus?: { saveField: string }
    maxLevelBonus?: { saveField: string }
    gate: { extra: GateCondition | string | null }
  }>
}

export interface GateCondition {
  kind: string
  saveField?: string
  conditions?: GateCondition[]
}

/** The part of the game data the save reader uses: heroes in HeroId order (see checkHeroJoin in heroes.ts). */
export interface HeroClassSource {
  heroes: ReadonlyArray<{ heroClassIndex: number }>
}

export type SaveFieldErrorCode = 'missing-fields' | 'bad-shape'

/** A save field the model needs is absent (`missing-fields`) or has an unexpected shape (`bad-shape`). */
export class SaveFieldError extends Error {
  readonly code: SaveFieldErrorCode
  /** The fields concerned, as written in the save. */
  readonly fields: string[]

  constructor(code: SaveFieldErrorCode, fields: string[], message: string) {
    super(message)
    this.name = 'SaveFieldError'
    this.code = code
    this.fields = fields
  }
}
