// Shapes of the advisor: the view it builds for the upgrade guide, and the parts of
// pipeline/upgrade-model.json, src/data/upgrade-data.json and the game data it reads.
import type { EconomyModel, EnemyHpFormula, HeroLevelFormula, ModelUpgrade, TreeModel, UpgradeCell } from '../economy/types'
import type { CurrencyId } from '../save/types'

export type Horizon = '1h' | '1d'

/** One gate of `upgrades[*].gate.extra` (`gateKinds` in the model). */
export interface AdvisorGate {
  kind: string
  wave?: number
  saveField?: string
  minLevel?: number
  base?: number
  perLevel?: number
  minRank?: number
  listField?: string
  heroField?: string
  banAtLevel?: number
  when?: ReadonlyArray<{ saveField: string; below: number }>
  conditions?: ReadonlyArray<AdvisorGate>
}

export interface AdvisorUpgrade extends ModelUpgrade {
  /** Extra unlock gates on top of the cell's waveReq and max level; the text "unknown" is a lock that could not be settled. */
  gate: { extra: AdvisorGate | string | null }
}

/** A ban rule condition (`banRuleGrammar` in the model). Thresholds are checked when a rule is evaluated. */
export interface BanCondition {
  field?: string
  value?: string
  tree?: string
  gt?: unknown
  gte?: unknown
  lt?: unknown
  lte?: unknown
  eq?: unknown
  infinite?: unknown
  and?: BanCondition
  all?: ReadonlyArray<BanCondition>
  any?: ReadonlyArray<BanCondition>
}

/** `formulas.shield`: from startWave the enemy shield cuts one hero class by a percentage set by wave. */
export interface ShieldFormula {
  startWave: number
  /** `[limit, percent]` pairs; a percentage applies while the wave is below its limit, `null` is the open end. */
  shieldPct: ReadonlyArray<ReadonlyArray<number | null>>
}

export interface AdvisorModel extends Omit<EconomyModel, 'upgrades' | 'formulas'> {
  formulas: { enemyHp: EnemyHpFormula; heroLevel: HeroLevelFormula; shield: ShieldFormula }
  /**
   * `spentField`: the save statistic a purchase in this currency raises by its price (ban rules read it).
   * `heldField`: the save statistic that keeps the highest balance ever held (ban rules read it).
   */
  currencies: Readonly<Record<string, { rateField: string | null; spentField?: string | null; heldField?: string | null }>>
  rates: Readonly<Record<string, { current: string }>>
  upgrades: ReadonlyArray<AdvisorUpgrade>
  banValues: Readonly<Record<string, { source: string }>>
  /** `warnNear`: warn before the threshold (values that grow with normal play), not only once the rule holds. */
  banRules: ReadonlyArray<{ id: string; warnNear?: unknown; condition: BanCondition }>
  notModelled: ReadonlyArray<string>
}

export interface AdvisorUpgradeData {
  /** The game build the cells were read from; `label` is its version as the game writes it to the save ("v17.1"). */
  source: { label: string }
  trees: Readonly<Record<string, { cells: ReadonlyArray<UpgradeCell> }>>
}

/** An upgrade the advisor may buy: its model entry, its cell and tree, and the currency it is paid in. */
export interface Offer {
  upgrade: AdvisorUpgrade
  cell: UpgradeCell
  tree: TreeModel
  currency: CurrencyId
}

export interface AdviceKpis {
  wave: number
  bestWave: number
  /** The stored per-hour rate (the current one, else the best), log10; null when the save has none. */
  ratesLog10: { gold: number | null; energy: number | null; exp: number | null }
  balances: Array<{ currency: CurrencyId; log10: number }>
}

export type AdviceBottleneck =
  | {
    kind: 'cheapBigBuy'
    upgradeId: string
    fromLevel: number
    toLevel: number
    costLog10: number
    currency: CurrencyId
    waves: number
    /** The level the game's ban detector flags this upgrade from (the step stops below it); null when no cap applies. */
    banAtLevel: number | null
  }
  | { kind: 'shield'; heroClassIndex: number; reductionPct: number }
  | { kind: 'damage'; hpFactorNext10: number }

export interface BuyRow {
  upgradeId: string
  tree: string
  fromLevel: number
  toLevel: number
  costLog10: number
  /** The damage multiplier (log10) that would reach as far as this upgrade's levels do on their own. */
  damageLog10Equivalent: number
  /**
   * Whole waves this upgrade's levels gain on their own, from the account as it is. Rows are one per
   * upgrade, sorted by this (then by the fractional gain); the list total is counted on all rows together.
   */
  waves: number
  /** The levels move the player forward, but by less than one whole wave. */
  lessThanOneWave: boolean
  /** The game's ban detector flags this upgrade from this level on (the row stops below it); null when no cap applies. */
  banAtLevel: number | null
}

export interface BuyList {
  currency: CurrencyId
  /** Balance plus the stored rate over the horizon, log10; -Infinity when there is nothing to spend. */
  budgetLog10: number
  hasRate: boolean
  /**
   * The ban rule whose spend statistic limits this budget: the plan keeps the statistic below the
   * threshold (an empty plan when the account is already at it); null when no such rule limits it.
   */
  spendCapRuleId: string | null
  /**
   * The spend statistic ban rules read for this currency and how much more of it the account may
   * spend after this list before the tightest rule that applies; null when no rule applies.
   */
  spendRoom: { field: string; roomLeft: number } | null
  rows: BuyRow[]
  /** Whole waves of all rows together. */
  totalWaves: number
}

export interface AdviceGoal {
  wave: number
  /** Damage needed to reach the wave from the best wave, log10. */
  damageLog10Needed: number
  /** How much of it the buy lists cover together, log10. */
  coveredLog10: number
}

/** A guard term of a ban rule: the rule applies only while the field is below the limit. */
export interface BanBracket {
  field: string
  op: 'lt' | 'lte'
  limit: number
  isLog10: boolean
}

export interface BanWarning {
  ruleId: string
  /** The save field (or derived value) the rule compares. */
  field: string
  current: number | boolean
  limit: number | boolean
  /**
   * The value after a day's buy lists, for a value they move (the best wave, a spend statistic, the
   * most energy held); null for any other value.
   */
  after: number | null
  /**
   * `over`: the rule already holds. `atLimit`: a spend statistic sits at its threshold (or one below it):
   * the rule does not hold yet, but the buy list has no room left. `planCrosses`: the rule does not
   * hold now, but holds for the value after a day's buy lists (all of them together). `near`: the
   * value, after the buy lists where they move it, is at least 90% of the threshold (only for rules
   * marked warnNear).
   */
  kind: 'near' | 'over' | 'atLimit' | 'planCrosses'
  /** current, limit and after are log10 (a BigDouble amount). */
  isLog10: boolean
  /** The rule's guard terms (such as "fewer than 10 daily gifts"); empty for a rule that applies to everyone. */
  brackets: BanBracket[]
}

/** The game version of the save against the version the upgrade data was read from. */
export interface VersionCheck {
  /** The save's version as readVersion writes it ("17.1"). */
  save: string
  /** The data's version label ("v17.1"). */
  supported: string
  matches: boolean
}

export interface AdviceView {
  kpis: AdviceKpis
  bottleneck: AdviceBottleneck
  buy: BuyList[]
  goals: AdviceGoal[]
  warnings: BanWarning[]
  /** The best wave plus the whole waves every buy list together gains (each list applied after the others). */
  reachWave: number
  /**
   * Save version against data version. On a mismatch the lists leave out every upgrade a ban cap
   * applies to and every currency whose spending a ban rule reads (see advisor/version.ts).
   */
  version: VersionCheck
  notModelled: string[]
  /** Short ids of the assumptions behind the numbers; an id may carry a list after a colon. */
  assumptions: string[]
}
