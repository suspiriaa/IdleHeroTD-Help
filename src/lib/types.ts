export type EffectKey =
  | 'dps'
  | 'gold'
  | 'attack-speed'
  | 'energy'
  | 'cooldown'
  | 'crit'
  | 'skill'
  | 'exp'

export type EffectTag = EffectKey | 'utility'
export type EffectScope = 'global' | 'personal' | 'special'

export interface HeroMilestone {
  level: number | null
  effectName: string
  effectToken: string
  effectFamily: string
  effectLabel: string
  tags: EffectTag[]
  baseAmount: number | null
}

export interface HeroRecord {
  id: string
  name: string
  rarity: number
  heroClassIndex: number
  baseCost: number
  baseDpsRatio: number
  baseAttSpeed: number
  baseRangeRatio: number
  baseCritChance: number
  skillTitle: string
  skillPowerBonusEffect: string
  skillDurationTimeEffect: number
  baseSkillCooldownTime: number
  baseSkillActiveTime: number
  milestones: HeroMilestone[]
}

export interface SynergyRecord {
  id: string
  effectName: string
  effectToken: string
  effectFamily: string
  effectLabel: string
  tags: EffectTag[]
  scope: EffectScope
  slot: number
  requiredRank: number
  baseAmount: number | null
  memberIds: string[]
  memberNames: string[]
  memberCount: number
}

export interface GameDataSource {
  buildGuid: string
  steamBuildId: string | null
  unityVersion: string
  label: string | null
}

export interface GameDataset {
  source?: GameDataSource
  rankOptions: number[]
  milestoneLevels: number[]
  /** Combat style name -> hero rank that unlocks it (read from the game assets). */
  combatStyleUnlockRanks: Record<string, number>
  heroes: HeroRecord[]
  synergies: SynergyRecord[]
}

export interface RecommendedBuild {
  targetSynergy: SynergyRecord
  teamHeroIds: string[]
  presetEntries: Array<{
    heroId: string
    heroName: string
    count: number
    combatStyle?: string
  }>
  totalScore: number
  activatedSynergyScore: number
  heroFitScore: number
  activeSynergyCount: number
  matchingSynergyCount: number
  duplicateSlotsUsed: number
  combatStyleScore?: number
  reasoning: string[]
  activeSynergyStacks?: Array<{
    synergyId: string
    effectLabel: string
    scope: EffectScope
    requiredRank: number
    memberNames: string[]
    baseAmount: number | null
    count: number
  }>
  familyBreakdown?: {
    energy?: {
      income: number
      superChance: number
      superAmount: number
      superExpected: number
      ultraChance: number
      ultraAmount: number
      ultraExpected: number
      special: number
      heroHookValue: number
      heroHooks: Array<{
        heroName: string
        value: number
      }>
      repeatedStackPenalty?: number
      duplicateOpportunityPenalty?: number
      totalExpectedValue: number
      weightedBonus: number
    }
  }
}

export interface CombatStylePriorSample {
  style: string
  rank: number
  count: number
}

export interface CombatStyleHeroPriors {
  overall: Record<string, number>
  rankSamples: CombatStylePriorSample[]
}

export interface CombatStyleDataset {
  styles: string[]
  heroPriors: Record<string, CombatStyleHeroPriors>
}

export interface AccountEffectModifiers {
  energyIncomeMultiplier: number
  energyIncomeFlat: number
  energyProducerFlat: number
  energySuperChanceMultiplier: number
  energySuperChanceFlat: number
  energySuperAmountMultiplier: number
  energySuperAmountFlat: number
  energyUltraChanceMultiplier: number
  energyUltraChanceFlat: number
  energyUltraAmountMultiplier: number
  energyUltraAmountFlat: number
  goldIncomeMultiplier: number
  goldSuperChanceMultiplier: number
  goldSuperAmountMultiplier: number
  goldUltraChanceMultiplier: number
  goldUltraAmountMultiplier: number
  expIncomeMultiplier: number
  expSuperChanceMultiplier: number
  expSuperAmountMultiplier: number
  expUltraChanceMultiplier: number
  expUltraAmountMultiplier: number
}

export interface AccountProfile {
  useAccountModifiers: boolean
  modifiers: AccountEffectModifiers
}

export interface WorldPoint {
  x: number
  y: number
  z: number
}

export interface PixelPoint {
  x: number
  y: number
}

export interface MapPlacement {
  num: number
  world: WorldPoint
  px: PixelPoint
}

export interface MapPathPoint {
  world: WorldPoint
  px: PixelPoint
}

export interface MapCalibration {
  meanError: number
  maxError: number
}

export interface MapInfo {
  index: number
  key: string
  nameEn: string
  /** Image path under public/game-assets/. */
  image: string
  size: { w: number; h: number }
  placements: MapPlacement[]
  /** The first enemy lane (identical to `paths[0]`). */
  path: MapPathPoint[]
  /** Every enemy lane of the map. */
  paths: MapPathPoint[][]
  calibration: MapCalibration
}

export interface HeroArt {
  /** Head icon path under public/game-assets/. */
  head: string
  /** Full-body image path under public/game-assets/. */
  full: string
  /** Attack range in world units. */
  rangeWorld: number
}

export interface MapData {
  source?: GameDataSource
  maps: MapInfo[]
  heroes: Record<string, HeroArt>
  icons: Record<string, string>
}
