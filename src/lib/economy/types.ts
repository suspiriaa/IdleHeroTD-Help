// The parts of pipeline/upgrade-model.json and src/data/upgrade-data.json the economy model reads.
// Every game constant the economy uses lives in those two files; the code only holds rule shapes.

/** Effect kinds of `upgrades[*].effect` (see `effects` in the model). */
export type EffectKind =
  | 'damage'
  | 'damageTriangular'
  | 'gold'
  | 'goldTriangular'
  | 'hpScale'
  | 'hpSkip'
  | 'levelCost'
  | 'flatHp'

/** `formulas.enemyHp`: wave growth and the HP recurrence of cf::bbd. */
export interface EnemyHpFormula {
  startHp: number
  flatAdd: number
  /** Growth per wave class: `default`, and `everyN` for waves divisible by N. */
  growth: Readonly<Record<string, number>>
  /** `[limit, factor]` pairs; a band applies while the wave is below its limit, `null` is the open band. */
  bands: ReadonlyArray<ReadonlyArray<number | null>>
  /** Growth classes in the order the code tests them; `default` last. */
  growthPrecedence: readonly string[]
}

/** `formulas.heroLevel`: dl::bpv level damage and level cost recurrences. */
export interface HeroLevelFormula {
  dpsAdd: number
  dpsGrowth: number
  costAdd: number
  costGrowthPerBhd: number
}

/** A multCost that grows with the level: base + min(n / levelDivisor, maxAdd), for one upgrade object. */
export interface LevelMultCost {
  cellUpgrade: string
  base: number
  levelDivisor: number
  maxAdd: number
}

export interface CostCap {
  /** tech: the cap applies when the raised max level is above this. */
  whenAdjMaxLevelAbove?: number
  /** tech: cap = base x baseFactor. */
  baseFactor?: number
  /** tournament: cap = baseCost x baseCostFactor when the max level is at least this, else `otherwise`. */
  whenMaxLevelAtLeast?: number
  otherwise?: number
  /** tournament and ultimus: cap = baseCost x baseCostFactor. */
  baseCostFactor?: number
  /** ultimus: other factors when the max level is above `whenMaxLevelAbove`; `upgradeNum<N>BaseCostFactor` keys name one upgradeNum. */
  largeMax?: Readonly<Record<string, number>>
  /** ultimus: levels above `level` use `baseCostFactor`. */
  aboveLevel?: { level: number; baseCostFactor: number }
}

/** `trees[*].costParams`: the constants of one tree's cost rule. Which keys are present depends on the rule. */
export interface CostParams {
  /** The rule in words. */
  formula: string
  rankExpMultCost?: LevelMultCost
  killExpMultCost?: LevelMultCost
  thresholds?: ReadonlyArray<{ fractionOfMax: number; factor: number }>
  cumulativeFactors?: ReadonlyArray<{ fromFractionOfMax: number; factor: number }>
  largeMax?: { whenMaxLevelAbove: number; perLevel: number; whenLevelAbove: number }
  overrideField?: string
  aboveBaseMax?: { baseCostFactor: number; multCostAdd: number }
  cap?: CostCap
  totalCap?: number
  capField?: string
}

export interface TreeModel {
  /** A currency id of the model, or `tokenColor` when each cell names its token colour. */
  currency: string
  costRule: string
  tokenColorCurrencies?: Readonly<Record<string, string>>
  costParams: CostParams
}

export interface LevelBonus {
  saveField: string
  perLevel: number
}

export interface ModelUpgrade {
  id: string
  tree: string
  cell: string
  saveField: string
  effect: string
  perLevel: number
  /** k = perLevel x (1 + level of saveField x perLevelBonus.perLevel). */
  perLevelBonus?: LevelBonus
  /** The max level is raised by level of saveField x maxLevelBonus.perLevel. */
  maxLevelBonus?: LevelBonus
}

/** A term of the HP growth (bhc, ci.bhx), level cost (bhd, ci.bhy), skip chance (ci.bie) or spawn HP (ci.ber) factor that is not a buyable upgrade. */
export interface ParamInput {
  saveField: string
  kind: string
  index?: number
  param: string
  perLevel: number
}

export interface EconomyModel {
  formulas: { enemyHp: EnemyHpFormula; heroLevel: HeroLevelFormula }
  trees: Readonly<Record<string, TreeModel>>
  upgrades: ReadonlyArray<ModelUpgrade>
  paramInputs: ReadonlyArray<ParamInput>
}

/** One cell of src/data/upgrade-data.json. */
export interface UpgradeCell {
  cell: string
  upgrade: string
  upgradeNum: number | null
  statAmt: number
  maxLevel: number
  baseCost: number
  multCost: number | null
  waveReq: number | null
  extra: Readonly<Record<string, unknown>>
}
