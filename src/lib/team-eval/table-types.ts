// Typed views of the model tables the evaluator reads. The shapes follow the `notes` of each table
// (pipeline/team-model/); only the fields the evaluator uses are typed.

export interface StyleTeamTerm { field: string; op: string; value: number; il: string }
export interface StylePersonalTerm { effect: string; op: string; value: number; il: string; floorAtBase?: boolean }
export interface StyleSpec { enumValue: number; unlockRank: number; team: StyleTeamTerm[]; personal: StylePersonalTerm[] }
export interface AggregateFieldSpec { initial: number; combine: string; readBy: string[] }
export interface RangeTerm {
  id: string
  level: string
  op: string
  loads?: string
  reads?: string
  perLevel?: number
  value?: number
  il: string
}
export interface RangeRule {
  constants: Record<'baseRange' | 'rarityStep' | 'rangeSumStart', { value: number }>
  terms: RangeTerm[]
  evaluate: { levels: string[]; excluded: string[] }
}
export interface StylesView {
  aggregateFields: Record<string, AggregateFieldSpec>
  personalEffects: Record<string, { readBy: string }>
  rangeRule: RangeRule
  styles: Record<string, StyleSpec>
}

export interface EffectSpec {
  enumValue: number
  scope: 'global' | 'personal'
  op: string
  styleSynergyMultiplier: boolean
  styleMilestoneMultiplier: boolean
  aggregateField: { synergy: string | null; milestone: string | null }
  readBy: string[]
}
export interface AmountTerm {
  id: string
  level?: string
  calls?: string
  loads?: string
  reads?: string
  perLevel?: number
  value?: number
  slots?: number[]
  /** The list entry a flag term reads (`reads` is a list of flags). */
  index?: number
  /** The map perk a perk term reads (goals-maps.json perks[].perk). */
  perk?: string
  /** The placement bonus a slot term reads (goals-maps.json placementBonuses.bonuses[].bonus). */
  bonus?: string
  il?: string
  evidence: string
}
export interface AmountSpec { method: string; terms: AmountTerm[] }
export interface AggregationView {
  amount: { synergy: AmountSpec; milestone: AmountSpec; rounding: { method: string; value: number } }
  /** The float literal a percent amount is multiplied by. */
  percentScale: { value: number }
  /** The order of the milestone and synergy fields in an effect's readBy references. */
  readByOrder: { fields: Array<'milestone' | 'synergy'> }
  activation: {
    memberRank: { tiers: Array<{ slots: number[]; rank: number }> }
    /** The most copies of one hero type a team holds: the most cards a hero can have (cm::bmx, cx::updPanel). */
    copyCap: { value: number }
    /** The synergy slots where each member in reach takes one role only. */
    roles: { oneRolePerMember: { slots: number[] } }
    missingPartnerAllowance: {
      partnersNeeded: Record<string, number>
      partnersNeededWithout: Record<string, number>
      loads: string
    }
  }
  astralScaling: { mapPerkBonus: { terms: AccountScalingTerm[] } }
  effects: Record<string, EffectSpec>
}
export interface AccountScalingTerm { id: string; op: string; perLevel?: number; value?: number; reads: string }

export interface AttrSpec {
  scope: 'personal' | 'global'
  op: string
  perLevel: number
  base?: number
  gateRank?: number
  aggregateField?: string
  readBy?: string[]
  il: { read: string }
}

export interface SkillTerm {
  id: string
  scope: string
  op: string
  form: string
  loads?: string
  calls?: string
  perLevel?: number
  value?: number
  style?: string
  /** The list entry a flag term reads. */
  index?: number
  notModelled?: string
  scaling?: string[]
  base?: { value: number }
  il: { read?: string; k?: string; apply?: string }
  source?: string
  evidence: string
  /** skill-timing.json cooldownSpeed: the cooldown buff a caster writes on the heroes in its range. */
  buff?: CooldownBuffSpec
}
/** A cooldown buff of skill-timing.json cooldownSpeed: its caster, the effect giving its value, its mastery instant chance. */
export interface CooldownBuffSpec {
  caster: string
  effect: { hero: string; applies: string }
  instant?: { loads: string }
}
/** skill-timing.json cooldownSpeed.modelChoice: the closed form's replay of the buffed skill timers. */
export interface BuffTimingChoice { id: string; seed: number; cycles: number; burnIn: number }
export interface TimingSection { formula: string; terms: SkillTerm[]; modelChoice?: BuffTimingChoice }
export interface SkillEffect {
  kind: string
  applies: string
  op: string
  a: number
  b: number
  formula: string
  cap?: { value: number }
  lo?: { value: number }
  /** The share of a new wave's energy of the `energy` formula. */
  pct?: { value: number }
  /** Further effects of the same cast. */
  also?: SkillEffect[]
  /** How copies of the hero combine on one enemy (skills.json duplicateRules). */
  duplicates?: string
}
export interface SkillSpec {
  enumValue: number
  effect: SkillEffect
  timing: { cooldownBase: number; activeBase: number; durationScale: number; uptime: string }
}

export interface AccountEntry {
  id: string
  method: string
  field: string
  op: string
  k?: number
  base?: number
  scale?: number
  step?: number
  index?: number
  upgrade?: string
  upgradePart?: string
  mode?: string
  /** automation: the cf.autoIdle… value the entry multiplies or adds (goals-account-other.json automation). */
  uses?: string
  /** automationAmount and automationStep: the FunctionUpgrades value ci::bje reads, and the super factor. */
  enum?: number
  factor?: number
  il: { read: string }
}
export interface UpgradeSpec { id: string; perLevel: number; perLevelBonus?: { perLevel: number } }
/** goals-account-other.json purchaseScale: ci::bjr, the wave scale of a purchase flag. */
export interface PurchaseScale { fromWave: number; divisor: number; digits: number }

/** One boost of goals-account-other.json automation: its function, level field, ci::bje enums and cf values. */
export interface AutomationBoostSpec {
  goal: 'damage' | 'gold' | 'energy' | 'exp'
  function: number
  levelField: string
  amountEnum: number
  superEnum: number
  maxEnum: number
  /** cf.autoIdle<X>Amount, SuperAmount and SuperChance, in that order. */
  uses: [string, string, string]
}
/** goals-account-other.json automation: cf::bba, ci::biv, ci::bje = ci::bjc × ci::bjd, the load clamp. */
export interface AutomationTable {
  reset: { amount: number; superAmount: number; superChance: number }
  superPercent: { value: number }
  slots: { reads: string[] }
  boosts: AutomationBoostSpec[]
  upgrades: Array<{ enum: number; reads: string; perLevel: number }>
}

export interface PerkSpec {
  perk: string
  onMapNum: number
  cell: { baseAmt: number; statAmt: number }
  readers: string[]
  shapes: string[]
}
export interface MapFixedTerm { term: string; op: string; value: number; il: { op: string } }
export interface PlacementBonusSpec { bonus: string; cell: { statAmt: number }; reader: string; shape: string }
export interface GoalsMapsView {
  mapPerks: { perks: PerkSpec[]; maps: Array<{ onMapNum: number; fixed: MapFixedTerm[] }> }
  placementBonuses: { rules: Array<{ term: string; value?: number; il?: { read?: string } }>; bonuses: PlacementBonusSpec[] }
}

/** A term of goals.json: its id (`term`), constant and IL references. */
export interface GoalsTerm {
  term: string
  op: string
  value?: number
  il?: { k?: string; read?: string }
  calls?: string
  /** The field the term reads (`cf::autoIdleGoldAmount`). */
  loads?: string
  says?: Array<{ value?: number }>
}

/**
 * Names the tables use for the things the evaluator reads, found in the tables themselves: the class
 * prefix of each field bucket (goals-inputs.json buckets) and the helper methods and fields every term
 * of one kind shares. The evaluator compares references with these, never with a literal name.
 */
export interface Vocabulary {
  /** Class prefix ("bt::") → bucket name (save, team, hero, enemy, runtime, event). */
  buckets: Map<string, string>
  /** The method that returns a map perk value (called at every perk reader). */
  perkHelper: string
  /** The method that returns a placement-slot bonus value (the method of the placement wave gate). */
  placementHelper: string
  /** The field a style term compares with its style. */
  styleField: string
  /** The field the astral terms scale (`scaling` terms). */
  astralField: string
  /** The skill mastery level field (skill-power.json symbols.L). */
  masteryLevelField: string
  /** The skill duration points field (skill-power.json symbols.D). */
  durationField: string
}

/** Numbers of the game's arithmetic the tables state once and every module uses. */
export interface TableNumbers {
  /** aggregation.json percentScale: (float)n × this literal turns a percent amount into a share. */
  percentScale: number
  /** aggregation.json amount.rounding.value: the remainder from which ci::bby rounds up. */
  roundThreshold: number
  /** skill-power.json symbols.p.rollRange: the outcomes of the instant cooldown roll. */
  rollRange: number
}

export interface TableIndex {
  vocabulary: Vocabulary
  numbers: TableNumbers
  /** upgrade-model.json formulas.heroLevel: the start and step of the level damage. */
  levelDps: { dpsStart: number; dpsAdd: number; dpsGrowth: number }
  styles: StylesView
  aggregation: AggregationView
  heroAttributes: { rankAttributes: Record<string, AttrSpec>; ascension: Record<string, AttrSpec> }
  skillPower: {
    terms: SkillTerm[]
    masteryPower: { terms: SkillTerm[] }
    symbols: Record<string, { formula?: string; field?: string; rollRange?: { value: number }; modelChoice?: { samples?: number } }>
  }
  skillTiming: Record<'duration' | 'activeTime' | 'cooldown' | 'cooldownSpeed' | 'instantChance', TimingSection> & {
    uptime: { forms: Record<string, { formula: string }> }
  }
  /** skills-*.json by hero id. */
  skills: Map<string, SkillSpec>
  /** skill-mastery.json: the hero whose mastery term is read at an IL reference. */
  masteryHeroByIl: Map<string, string>
  goalsMaps: GoalsMapsView
  goalsTerms: Map<string, GoalsTerm>
  /** The constant a method starts from (the term whose il.k is the method's IL_0000). */
  startByMethod: Map<string, number>
  /** goals-inputs.json: the return type of a method. */
  returnsByMethod: Map<string, string>
  accountByMethod: Map<string, AccountEntry[]>
  upgrades: Map<string, UpgradeSpec>
  purchaseScale: PurchaseScale
  automation: AutomationTable
}
