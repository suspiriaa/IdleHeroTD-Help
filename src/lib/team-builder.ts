import combatStylePriorsJson from '../data/combat-style-priors.json'
import type {
  CombatStyleDataset,
  EffectKey,
  EffectTag,
  GameDataset,
  HeroMilestone,
  HeroRecord,
  SynergyRecord,
} from './types'
import { baseAccountProfile, buildEnergyState, evaluateEnergyState, getEnergyExpectedValue } from './effect-models'

const MAX_TEAM_SIZE = 10
const TARGET_SUBTYPE_WEIGHT = 140
const SAME_TAG_WEIGHT = 32
const SAME_FAMILY_WEIGHT = 52
const PARTNER_FAMILY_WEIGHT = 24
const OFF_TAG_WEIGHT = 4
const TARGET_MILESTONE_WEIGHT = 16
const SAME_FAMILY_MILESTONE_WEIGHT = 8
const PARTNER_FAMILY_MILESTONE_WEIGHT = 4
const SAME_TAG_MILESTONE_WEIGHT = 5
const COMBAT_STYLE_SCORE_WEIGHT = 4.5
const ENERGY_REPEAT_DIMINISH_PENALTY = 0.72
const ENERGY_DUPLICATE_OPPORTUNITY_PENALTY = 1.4

const combatStylePriors = combatStylePriorsJson as CombatStyleDataset

const familyRoiWeights: Record<string, number> = {
  damage: 1,
  'attack-speed': 0.96,
  crit: 0.92,
  'super-crit': 0.8,
  'ultra-crit': 0.7,
  skill: 0.9,
  'skill-cd': 0.88,
  'boss-damage': 0.86,
  'gold-flat': 0.92,
  'gold-super': 0.76,
  'gold-ultra': 0.66,
  'gold-boss': 0.72,
  'gold-special': 0.7,
  'exp-flat': 0.94,
  'exp-super': 0.8,
  'exp-ultra': 0.72,
  'exp-boss': 0.74,
  'exp-special': 0.68,
  'energy-income': 1,
  'energy-super': 0.82,
  'energy-ultra': 0.72,
  'energy-special': 0.84,
  utility: 0.5,
  misc: 0.6,
}

const commonCombatStyles = [
  'balanced',
  'attacker',
  'longshot',
  'skiller',
  'magus',
  'synergizer',
  'archmage',
  'commander',
  'terminator',
  'goldProducer',
  'goldFactory',
  'capitalist',
  'economist',
  'expProducer',
  'expFactory',
]

const combatStyleEffectWeights: Record<EffectKey, Record<string, number>> = {
  energy: {
    commander: 1.38,
    synergizer: 1.34,
    archmage: 1.28,
    magus: 1.22,
    skiller: 1.18,
    terminator: 1.12,
    balanced: 1.02,
    longshot: 0.98,
    attacker: 0.96,
    goldProducer: 0.72,
    goldFactory: 0.68,
    capitalist: 0.62,
    economist: 0.62,
    expProducer: 0.7,
    expFactory: 0.68,
  },
  dps: {
    terminator: 1.35,
    attacker: 1.3,
    commander: 1.14,
    longshot: 1.12,
    balanced: 1.02,
    synergizer: 1,
    skiller: 0.94,
    archmage: 0.92,
    magus: 0.9,
  },
  crit: {
    terminator: 1.28,
    attacker: 1.2,
    longshot: 1.12,
    commander: 1.08,
    balanced: 1.02,
    synergizer: 0.98,
  },
  'attack-speed': {
    attacker: 1.25,
    terminator: 1.18,
    longshot: 1.05,
    balanced: 1,
  },
  cooldown: {
    skiller: 1.24,
    archmage: 1.2,
    magus: 1.16,
    commander: 1.1,
    balanced: 1,
    synergizer: 1.04,
  },
  skill: {
    archmage: 1.28,
    magus: 1.22,
    skiller: 1.2,
    commander: 1.16,
    synergizer: 1.08,
    balanced: 1,
  },
  gold: {
    capitalist: 1.32,
    goldFactory: 1.28,
    goldProducer: 1.22,
    economist: 1.18,
    commander: 1.02,
    balanced: 1,
  },
  exp: {
    expFactory: 1.32,
    expProducer: 1.26,
    economist: 1.08,
    balanced: 1,
    commander: 1.02,
  },
}

const partnerFamilyMap: Record<string, string[]> = {
  crit: ['damage', 'attack-speed'],
  'super-crit': ['crit', 'damage'],
  'ultra-crit': ['super-crit', 'crit', 'damage'],
  skill: ['skill-cd', 'energy-income', 'energy-special'],
  'skill-cd': ['skill', 'energy-income', 'energy-special'],
  'gold-super': ['gold-flat', 'gold-boss', 'gold-special'],
  'gold-ultra': ['gold-flat', 'gold-boss', 'gold-special', 'gold-super'],
  'gold-flat': ['gold-super', 'gold-ultra', 'gold-special'],
  'gold-boss': ['gold-super', 'gold-ultra'],
  'gold-special': ['gold-flat', 'gold-super', 'gold-ultra'],
  'exp-super': ['exp-flat', 'exp-boss', 'exp-special'],
  'exp-ultra': ['exp-flat', 'exp-boss', 'exp-special', 'exp-super'],
  'exp-flat': ['exp-super', 'exp-ultra', 'exp-special'],
  'exp-boss': ['exp-super', 'exp-ultra'],
  'exp-special': ['exp-flat', 'exp-super', 'exp-ultra'],
  'energy-income': ['energy-super', 'energy-ultra', 'energy-special', 'skill', 'skill-cd'],
  'energy-super': ['energy-income', 'energy-ultra', 'energy-special'],
  'energy-ultra': ['energy-income', 'energy-super', 'energy-special'],
  'energy-special': ['energy-income', 'energy-super', 'energy-ultra', 'skill', 'skill-cd'],
  'boss-damage': ['damage', 'crit', 'super-crit', 'ultra-crit'],
  damage: ['crit', 'super-crit', 'ultra-crit', 'attack-speed', 'boss-damage'],
  'attack-speed': ['damage', 'crit'],
}

const supportWeights: Record<EffectKey, Partial<Record<EffectTag, number>>> = {
  dps: {
    dps: 1,
    'attack-speed': 0.68,
    crit: 0.75,
    skill: 0.58,
    cooldown: 0.24,
    energy: 0.12,
    gold: 0.08,
    exp: 0.08,
    utility: 0.1,
  },
  gold: {
    gold: 1,
    exp: 0.28,
    dps: 0.16,
    skill: 0.08,
    energy: 0.08,
    utility: 0.08,
  },
  'attack-speed': {
    'attack-speed': 1,
    dps: 0.52,
    crit: 0.34,
    skill: 0.1,
    cooldown: 0.06,
    utility: 0.04,
  },
  energy: {
    energy: 1,
    cooldown: 0.18,
    skill: 0.14,
    dps: 0.08,
    utility: 0.06,
  },
  cooldown: {
    cooldown: 1,
    skill: 0.36,
    energy: 0.12,
    dps: 0.12,
    utility: 0.05,
  },
  crit: {
    crit: 1,
    dps: 0.38,
    'attack-speed': 0.18,
    skill: 0.08,
    utility: 0.05,
  },
  skill: {
    skill: 1,
    cooldown: 0.42,
    energy: 0.14,
    dps: 0.24,
    crit: 0.06,
    utility: 0.05,
  },
  exp: {
    exp: 1,
    gold: 0.25,
    dps: 0.12,
    utility: 0.06,
  },
}

function round(value: number) {
  return Math.round(value * 100) / 100
}

function getTagWeight(effect: EffectKey, tags: EffectTag[]) {
  const effectWeights = supportWeights[effect]
  return Math.max(...tags.map((tag) => effectWeights[tag] ?? 0.02))
}

function getScopeFactor(scope: SynergyRecord['scope']) {
  if (scope === 'global') {
    return 1.12
  }

  if (scope === 'personal') {
    return 1
  }

  return 0.9
}

function getMemberEfficiency(memberCount: number) {
  if (memberCount <= 2) {
    return 1.18
  }

  if (memberCount === 3) {
    return 1.06
  }

  return 0.92
}

function getUnlockFactor(requiredRank: number, selectedRank: number) {
  if (selectedRank <= requiredRank) {
    return 1
  }

  return 1 + ((selectedRank - requiredRank) / selectedRank) * 0.08
}

function getHeroById(heroes: HeroRecord[], heroId: string) {
  return heroes.find((hero) => hero.id === heroId)
}

function getAvailableSynergiesInternal(synergies: SynergyRecord[], rank: number) {
  return synergies.filter((synergy) => synergy.requiredRank <= rank)
}

function toCountMap(heroIds: string[]) {
  const counts = new Map<string, number>()
  for (const heroId of heroIds) {
    counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
  }
  return counts
}

function cloneCountMap(source: Map<string, number>) {
  return new Map(source.entries())
}

function getTotalSlots(counts: Map<string, number>) {
  return [...counts.values()].reduce((total, value) => total + value, 0)
}

function addHeroIdsToCountMap(base: Map<string, number>, heroIds: string[]) {
  const next = cloneCountMap(base)
  for (const heroId of heroIds) {
    next.set(heroId, (next.get(heroId) ?? 0) + 1)
  }
  return next
}

function getSynergyRequirementCounts(synergy: SynergyRecord) {
  return toCountMap(synergy.memberIds)
}

function getSynergyActivationCount(teamCounts: Map<string, number>, synergy: SynergyRecord) {
  const requirementCounts = getSynergyRequirementCounts(synergy)
  let activationCount = Number.POSITIVE_INFINITY

  for (const [heroId, neededCount] of requirementCounts.entries()) {
    const availableCount = teamCounts.get(heroId) ?? 0
    activationCount = Math.min(activationCount, Math.floor(availableCount / neededCount))
  }

  if (!Number.isFinite(activationCount)) {
    return 0
  }

  return Math.max(0, activationCount)
}

function getActiveSynergyStacks(teamCounts: Map<string, number>, synergies: SynergyRecord[], selectedRank: number) {
  return synergies
    .filter((synergy) => synergy.requiredRank <= selectedRank)
    .map((synergy) => ({
      synergy,
      count: getSynergyActivationCount(teamCounts, synergy),
    }))
    .filter((entry) => entry.count > 0)
}

function getMaxBaseAmountByEffectName(dataset: GameDataset) {
  const effectMax = new Map<string, number>()

  for (const synergy of dataset.synergies) {
    if (synergy.baseAmount !== null) {
      const current = effectMax.get(synergy.effectName) ?? 0
      effectMax.set(synergy.effectName, Math.max(current, synergy.baseAmount))
    }
  }

  for (const hero of dataset.heroes) {
    for (const milestone of hero.milestones) {
      if (milestone.baseAmount !== null) {
        const current = effectMax.get(milestone.effectName) ?? 0
        effectMax.set(milestone.effectName, Math.max(current, milestone.baseAmount))
      }
    }
  }

  return effectMax
}

function getPercentile(values: number[], percentile: number) {
  if (values.length === 0) {
    return 1
  }

  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * percentile))
  return sorted[index] || 1
}

function getHeroStatScales(dataset: GameDataset) {
  return {
    baseCostP90: getPercentile(dataset.heroes.map((hero) => hero.baseCost), 0.9),
    baseDpsRatioP90: getPercentile(dataset.heroes.map((hero) => hero.baseDpsRatio), 0.9),
    baseAttSpeedP90: getPercentile(dataset.heroes.map((hero) => hero.baseAttSpeed), 0.9),
    baseRangeRatioP90: getPercentile(dataset.heroes.map((hero) => hero.baseRangeRatio), 0.9),
    baseCritChanceP90: getPercentile(dataset.heroes.map((hero) => hero.baseCritChance), 0.9),
    baseSkillCooldownTimeP10: getPercentile(dataset.heroes.map((hero) => hero.baseSkillCooldownTime), 0.1),
    baseSkillCooldownTimeP90: getPercentile(dataset.heroes.map((hero) => hero.baseSkillCooldownTime), 0.9),
    baseSkillActiveTimeP90: getPercentile(dataset.heroes.map((hero) => hero.baseSkillActiveTime), 0.9),
  }
}

function getNormalizedAmount(effectName: string, baseAmount: number | null, effectMax: Map<string, number>) {
  if (baseAmount === null) {
    return 0.55
  }

  const maxAmount = effectMax.get(effectName) ?? baseAmount
  if (maxAmount <= 0) {
    return 0.55
  }

  return baseAmount / maxAmount
}

function isPartnerFamily(targetFamily: string, candidateFamily: string) {
  return (partnerFamilyMap[targetFamily] ?? []).includes(candidateFamily)
}

function getComparableAmountScore(
  effectFamily: string,
  effectName: string,
  baseAmount: number | null,
  effectMax: Map<string, number>,
) {
  const localNormalized = getNormalizedAmount(effectName, baseAmount, effectMax)
  const roiWeight = familyRoiWeights[effectFamily] ?? 0.8
  return localNormalized * roiWeight
}

function getNormalizedPositive(value: number, reference: number) {
  if (reference <= 0) {
    return 0
  }

  return Math.min(1.35, value / reference)
}

function getNormalizedLog(value: number, reference: number) {
  if (reference <= 0) {
    return 0
  }

  return Math.min(1.35, Math.log1p(value) / Math.log1p(reference))
}

function getNormalizedInverse(value: number, lowReference: number, highReference: number) {
  const safeLow = Math.max(1, lowReference)
  const safeHigh = Math.max(safeLow + 0.0001, highReference)
  const clamped = Math.min(Math.max(value, safeLow), safeHigh)
  return (safeHigh - clamped) / (safeHigh - safeLow)
}

function getSkillUptime(hero: HeroRecord) {
  const cycle = Math.max(hero.baseSkillCooldownTime, 1)
  return Math.min(1, hero.baseSkillActiveTime / cycle)
}

function getHeroStyleCandidates(heroId: string) {
  const priorStyles = Object.keys(combatStylePriors.heroPriors[heroId]?.overall ?? {})
  return [...new Set([...priorStyles, ...combatStylePriors.styles, ...commonCombatStyles])]
}

function getStyleMinObservedRank(heroId: string, style: string) {
  const samples = combatStylePriors.heroPriors[heroId]?.rankSamples ?? []
  const matchingRanks = samples.filter((sample) => sample.style === style).map((sample) => sample.rank)
  if (matchingRanks.length === 0) {
    return 0
  }

  return Math.min(...matchingRanks)
}

function getStyleRequiredRank(heroId: string, style: string, unlockRanks: Record<string, number>) {
  const unlockRank = unlockRanks[style]
  if (unlockRank !== undefined) {
    return unlockRank
  }

  return getStyleMinObservedRank(heroId, style)
}

function getStyleRankWeight(sampleRank: number, selectedRank: number) {
  return 1 / (1 + Math.abs(sampleRank - selectedRank) / 175)
}

function getCombatStyleSemanticWeight(style: string, effect: EffectKey) {
  return combatStyleEffectWeights[effect][style] ?? 0.78
}

function getHeroStyleFeatureBonus(
  hero: HeroRecord,
  style: string,
  selectedEffect: EffectKey,
  activeSynergyStacks: Array<{ synergy: SynergyRecord; count: number }>,
) {
  const skillText = `${hero.skillTitle} ${hero.skillPowerBonusEffect}`.toLowerCase()
  const uptime = getSkillUptime(hero)
  const energyParticipation = activeSynergyStacks.reduce((total, entry) => {
    if (!entry.synergy.tags.includes('energy')) {
      return total
    }

    return entry.synergy.memberIds.includes(hero.id) ? total + entry.count : total
  }, 0)

  const genericParticipation = activeSynergyStacks.reduce(
    (total, entry) => (entry.synergy.memberIds.includes(hero.id) ? total + entry.count : total),
    0,
  )

  switch (selectedEffect) {
    case 'energy': {
      let bonus = 0

      if (['commander', 'synergizer', 'archmage', 'magus', 'skiller'].includes(style)) {
        bonus += uptime * 2.8
      }

      if (style === 'synergizer' || style === 'commander') {
        bonus += energyParticipation * 1.8
      }

      if (/(energy|aura|source|boost|share|power)/.test(skillText)) {
        if (['commander', 'synergizer'].includes(style)) {
          bonus += 3.2
        }

        if (['archmage', 'magus', 'skiller'].includes(style)) {
          bonus += 2.4
        }
      }

      if (['terminator', 'attacker', 'longshot'].includes(style)) {
        bonus += hero.baseDpsRatio * 0.9 + hero.baseAttSpeed * 0.8 + hero.baseCritChance * 0.12
      }

      return bonus
    }
    case 'dps':
    case 'crit':
    case 'attack-speed':
      if (['terminator', 'attacker', 'longshot', 'commander'].includes(style)) {
        return hero.baseDpsRatio * 2 + hero.baseAttSpeed * 2 + hero.baseCritChance * 0.3 + genericParticipation * 0.5
      }

      return genericParticipation * 0.2
    case 'skill':
    case 'cooldown':
      if (['archmage', 'magus', 'skiller', 'commander'].includes(style)) {
        return uptime * 4 + genericParticipation * 0.4
      }

      return genericParticipation * 0.15
    case 'gold':
      if (['capitalist', 'goldFactory', 'goldProducer', 'economist'].includes(style)) {
        return getNormalizedLog(hero.baseCost, 1000000) * 4 + genericParticipation * 0.2
      }

      return 0
    case 'exp':
      if (['expFactory', 'expProducer', 'economist', 'commander'].includes(style)) {
        return getNormalizedLog(hero.baseCost, 1000000) * 3 + genericParticipation * 0.2
      }

      return 0
  }
}

function getRecommendedCombatStyle(
  hero: HeroRecord,
  selectedEffect: EffectKey,
  selectedRank: number,
  selectedHeroRankCap: number,
  activeSynergyStacks: Array<{ synergy: SynergyRecord; count: number }>,
  unlockRanks: Record<string, number>,
) {
  const priors = combatStylePriors.heroPriors[hero.id]
  const totalOverallCount = Object.values(priors?.overall ?? {}).reduce((total, value) => total + value, 0)
  let best = {
    style: 'balanced',
    score: 0,
  }

  for (const style of getHeroStyleCandidates(hero.id)) {
    const requiredRank = getStyleRequiredRank(hero.id, style, unlockRanks)
    if (requiredRank > selectedHeroRankCap) {
      continue
    }

    const semanticWeight = getCombatStyleSemanticWeight(style, selectedEffect)
    const overallCount = priors?.overall?.[style] ?? 0
    const overallScore = totalOverallCount > 0 ? (overallCount / totalOverallCount) * 9 : 0
    const rankScore = (priors?.rankSamples ?? []).reduce((total, sample) => {
      if (sample.style !== style) {
        return total
      }

      return total + sample.count * getStyleRankWeight(sample.rank, selectedRank) * 2.2
    }, 0)
    const featureBonus = getHeroStyleFeatureBonus(hero, style, selectedEffect, activeSynergyStacks)
    const score = semanticWeight * 10 + overallScore + rankScore + featureBonus

    if (score > best.score) {
      best = {
        style,
        score,
      }
    }
  }

  return best
}

function getCombatStylePlan(
  teamCounts: Map<string, number>,
  teamHeroes: HeroRecord[],
  selectedEffect: EffectKey,
  selectedRank: number,
  selectedHeroRankCap: number,
  activeSynergyStacks: Array<{ synergy: SynergyRecord; count: number }>,
  unlockRanks: Record<string, number>,
) {
  const heroStyles = new Map<string, { style: string; score: number }>()
  let totalScore = 0

  for (const hero of teamHeroes) {
    const styleChoice = getRecommendedCombatStyle(
      hero,
      selectedEffect,
      selectedRank,
      selectedHeroRankCap,
      activeSynergyStacks,
      unlockRanks,
    )
    heroStyles.set(hero.id, styleChoice)
    totalScore += styleChoice.score * (teamCounts.get(hero.id) ?? 0)
  }

  return {
    heroStyles,
    totalScore: round(totalScore / Math.max(1, getTotalSlots(teamCounts))),
  }
}

function getHeroBaseFit(
  hero: HeroRecord,
  effect: EffectKey,
  heroStatScales: ReturnType<typeof getHeroStatScales>,
) {
  const normalizedCost = getNormalizedLog(hero.baseCost, heroStatScales.baseCostP90)
  const normalizedDpsRatio = getNormalizedPositive(hero.baseDpsRatio, heroStatScales.baseDpsRatioP90)
  const normalizedAttSpeed = getNormalizedPositive(hero.baseAttSpeed, heroStatScales.baseAttSpeedP90)
  const normalizedRangeRatio = getNormalizedPositive(hero.baseRangeRatio, heroStatScales.baseRangeRatioP90)
  const normalizedCritChance = getNormalizedPositive(hero.baseCritChance, heroStatScales.baseCritChanceP90)
  const normalizedSkillCooldown = getNormalizedInverse(
    hero.baseSkillCooldownTime,
    heroStatScales.baseSkillCooldownTimeP10,
    heroStatScales.baseSkillCooldownTimeP90,
  )
  const normalizedSkillActive = getNormalizedPositive(
    hero.baseSkillActiveTime,
    heroStatScales.baseSkillActiveTimeP90,
  )

  switch (effect) {
    case 'dps':
      return normalizedDpsRatio * 18 + normalizedAttSpeed * 12 + normalizedCritChance * 7 + normalizedRangeRatio * 5
    case 'gold':
      return normalizedCost * 16 + normalizedDpsRatio * 5 + normalizedAttSpeed * 3
    case 'attack-speed':
      return normalizedAttSpeed * 18 + normalizedDpsRatio * 6
    case 'energy':
      return normalizedSkillActive * 12 + normalizedSkillCooldown * 10 + normalizedDpsRatio * 3
    case 'cooldown':
      return normalizedSkillCooldown * 18 + normalizedSkillActive * 4
    case 'crit':
      return normalizedCritChance * 16 + normalizedAttSpeed * 8 + normalizedDpsRatio * 6
    case 'skill':
      return normalizedSkillCooldown * 12 + normalizedSkillActive * 12 + normalizedDpsRatio * 4
    case 'exp':
      return normalizedCost * 10 + normalizedDpsRatio * 4 + normalizedAttSpeed * 2
  }
}

function getMilestoneSubtypeFit(
  milestone: HeroMilestone,
  selectedEffect: EffectKey,
  targetEffectName: string,
  targetEffectFamily: string,
  effectMax: Map<string, number>,
  selectedMilestoneLevel: number,
) {
  if (milestone.level !== null && milestone.level > selectedMilestoneLevel) {
    return 0
  }

  const comparableAmount = getComparableAmountScore(
    milestone.effectFamily,
    milestone.effectName,
    milestone.baseAmount,
    effectMax,
  )
  if (milestone.effectName === targetEffectName) {
    return comparableAmount * TARGET_MILESTONE_WEIGHT
  }

  if (milestone.effectFamily === targetEffectFamily) {
    return comparableAmount * SAME_FAMILY_MILESTONE_WEIGHT
  }

  if (isPartnerFamily(targetEffectFamily, milestone.effectFamily)) {
    return comparableAmount * PARTNER_FAMILY_MILESTONE_WEIGHT
  }

  if (milestone.tags.includes(selectedEffect)) {
    return comparableAmount * SAME_TAG_MILESTONE_WEIGHT
  }

  return getTagWeight(selectedEffect, milestone.tags) * OFF_TAG_WEIGHT
}

function getHeroSubtypeFit(
  hero: HeroRecord,
  selectedEffect: EffectKey,
  targetEffectName: string,
  targetEffectFamily: string,
  effectMax: Map<string, number>,
  heroStatScales: ReturnType<typeof getHeroStatScales>,
  selectedMilestoneLevel: number,
) {
  const milestoneScore = hero.milestones.reduce(
    (total, milestone) =>
      total +
      getMilestoneSubtypeFit(
        milestone,
        selectedEffect,
        targetEffectName,
        targetEffectFamily,
        effectMax,
        selectedMilestoneLevel,
      ),
    0,
  )

  return getHeroBaseFit(hero, selectedEffect, heroStatScales) + milestoneScore + hero.rarity * 1.8
}

function scoreSynergyContribution(
  selectedEffect: EffectKey,
  targetEffectName: string,
  targetEffectFamily: string,
  synergy: SynergyRecord,
  selectedRank: number,
  effectMax: Map<string, number>,
) {
  const comparableAmount = getComparableAmountScore(
    synergy.effectFamily,
    synergy.effectName,
    synergy.baseAmount,
    effectMax,
  )
  const scale =
    synergy.effectName === targetEffectName
      ? TARGET_SUBTYPE_WEIGHT
      : synergy.effectFamily === targetEffectFamily
        ? SAME_FAMILY_WEIGHT
        : isPartnerFamily(targetEffectFamily, synergy.effectFamily)
          ? PARTNER_FAMILY_WEIGHT
      : synergy.tags.includes(selectedEffect)
        ? SAME_TAG_WEIGHT
        : getTagWeight(selectedEffect, synergy.tags) * OFF_TAG_WEIGHT

  return (
    comparableAmount *
    scale *
    getScopeFactor(synergy.scope) *
    getMemberEfficiency(synergy.memberCount) *
    getUnlockFactor(synergy.requiredRank, selectedRank)
  )
}

function scoreTeamState(
  teamCounts: Map<string, number>,
  target: SynergyRecord,
  dataset: GameDataset,
  selectedRank: number,
  selectedEffect: EffectKey,
  effectMax: Map<string, number>,
  heroStatScales: ReturnType<typeof getHeroStatScales>,
  selectedMilestoneLevel: number,
  selectedHeroRankCap: number,
) {
  const activeSynergyStacks = getActiveSynergyStacks(teamCounts, dataset.synergies, selectedRank)
  const activeSynergies = activeSynergyStacks.flatMap((entry) =>
    Array.from({ length: entry.count }, () => entry.synergy),
  )
  const teamHeroIds = [...teamCounts.keys()]
  const teamHeroes = teamHeroIds
    .map((heroId) => getHeroById(dataset.heroes, heroId))
    .filter((hero): hero is HeroRecord => Boolean(hero))
  const availableMilestones = teamHeroes.flatMap((hero) =>
    hero.milestones.filter(
      (milestone) => milestone.level === null || milestone.level <= selectedMilestoneLevel,
    ),
  )
  const combatStylePlan = getCombatStylePlan(
    teamCounts,
    teamHeroes,
    selectedEffect,
    selectedRank,
    selectedHeroRankCap,
    activeSynergyStacks,
    dataset.combatStyleUnlockRanks,
  )

  const synergyScore = activeSynergies.reduce(
    (total, synergy) =>
      total +
      scoreSynergyContribution(
        selectedEffect,
        target.effectName,
        target.effectFamily,
        synergy,
        selectedRank,
        effectMax,
      ),
    0,
  )
  const exactSubtypeCount = activeSynergies.filter((synergy) => synergy.effectName === target.effectName).length
  const sameFamilyCount = activeSynergies.filter(
    (synergy) => synergy.effectName !== target.effectName && synergy.effectFamily === target.effectFamily,
  ).length
  const partnerFamilyCount = activeSynergies.filter(
    (synergy) =>
      synergy.effectFamily !== target.effectFamily && isPartnerFamily(target.effectFamily, synergy.effectFamily),
  ).length
  const sameTagCount = activeSynergies.filter(
    (synergy) =>
      synergy.effectName !== target.effectName &&
      synergy.effectFamily !== target.effectFamily &&
      !isPartnerFamily(target.effectFamily, synergy.effectFamily) &&
      synergy.tags.includes(selectedEffect),
  ).length
  const offTagCount = activeSynergies.filter((synergy) => !synergy.tags.includes(selectedEffect)).length
  const heroScore = teamHeroes.reduce(
    (total, hero) =>
      total +
      getHeroSubtypeFit(
        hero,
        selectedEffect,
        target.effectName,
        target.effectFamily,
        effectMax,
        heroStatScales,
        selectedMilestoneLevel,
      ),
    0,
  )
  const energyActiveStacks = activeSynergyStacks.filter((entry) => entry.synergy.tags.includes('energy'))
  const repeatedEnergyStackPenalty =
    selectedEffect === 'energy'
      ? energyActiveStacks.reduce((total, entry) => {
          if (entry.count <= 1) {
            return total
          }

          const baseStackScore = scoreSynergyContribution(
            selectedEffect,
            target.effectName,
            target.effectFamily,
            entry.synergy,
            selectedRank,
            effectMax,
          )

          let entryPenalty = 0
          for (let extraIndex = 1; extraIndex < entry.count; extraIndex += 1) {
            entryPenalty += baseStackScore * (ENERGY_REPEAT_DIMINISH_PENALTY + (extraIndex - 1) * 0.18)
          }

          return total + entryPenalty
        }, 0)
      : 0
  const duplicateOpportunityPenalty =
    selectedEffect === 'energy'
      ? [...teamCounts.entries()].reduce((total, [heroId, count]) => {
          if (count <= 1) {
            return total
          }

          const distinctEnergyMembership = energyActiveStacks.filter((entry) =>
            entry.synergy.memberIds.includes(heroId),
          ).length
          const supportDiscount = Math.min(0.9, distinctEnergyMembership * 0.18)
          return total + (count - 1) * 12 * (ENERGY_DUPLICATE_OPPORTUNITY_PENALTY - supportDiscount)
        }, 0)
      : 0
  const familyModelBonus =
    selectedEffect === 'energy'
      ? getEnergyExpectedValue(
          buildEnergyState(
            activeSynergies.filter((synergy) => synergy.tags.includes('energy')),
            teamHeroes,
            availableMilestones.filter((milestone) => milestone.tags.includes('energy')),
          ),
          baseAccountProfile,
        ) * 9 - repeatedEnergyStackPenalty * 0.55 - duplicateOpportunityPenalty
      : 0
  const energyEvaluation =
    selectedEffect === 'energy'
      ? evaluateEnergyState(
          buildEnergyState(
            activeSynergies.filter((synergy) => synergy.tags.includes('energy')),
            teamHeroes,
            availableMilestones.filter((milestone) => milestone.tags.includes('energy')),
          ),
          baseAccountProfile,
        )
      : null
  const uniqueHeroBonus = teamHeroIds.length * 3.5
  const subtypeFocusBonus =
    exactSubtypeCount * 26 + sameFamilyCount * 10 + partnerFamilyCount * 5 + sameTagCount * 3
  const noisePenalty = offTagCount * 5
  const totalScore =
    synergyScore +
    heroScore +
    familyModelBonus +
    combatStylePlan.totalScore * COMBAT_STYLE_SCORE_WEIGHT +
    uniqueHeroBonus +
    subtypeFocusBonus -
    noisePenalty

  return {
    teamCounts,
    activeSynergies,
    activeSynergyStacks,
    teamHeroes,
    combatStylePlan,
    synergyScore: round(synergyScore),
    heroScore: round(heroScore),
    familyModelBonus: round(familyModelBonus),
    energyEvaluation,
    repeatedEnergyStackPenalty: round(repeatedEnergyStackPenalty),
    duplicateOpportunityPenalty: round(duplicateOpportunityPenalty),
    exactSubtypeCount,
    sameFamilyCount,
    partnerFamilyCount,
    sameTagCount,
    combatStyleScore: round(combatStylePlan.totalScore * COMBAT_STYLE_SCORE_WEIGHT),
    totalScore: round(totalScore),
  }
}

function getInitialCandidateSynergies(
  dataset: GameDataset,
  selectedRank: number,
  selectedEffect: EffectKey,
  target: SynergyRecord,
  effectMax: Map<string, number>,
) {
  return dataset.synergies
    .filter((synergy) => synergy.id !== target.id && synergy.requiredRank <= selectedRank)
    .filter((synergy) => {
      const sharesHero = synergy.memberIds.some((heroId) => target.memberIds.includes(heroId))
      return sharesHero || synergy.effectName === target.effectName || synergy.tags.includes(selectedEffect)
    })
    .sort((left, right) => {
      const rightScore = scoreSynergyContribution(
        selectedEffect,
        target.effectName,
        target.effectFamily,
        right,
        selectedRank,
        effectMax,
      )
      const leftScore = scoreSynergyContribution(
        selectedEffect,
        target.effectName,
        target.effectFamily,
        left,
        selectedRank,
        effectMax,
      )
      return rightScore - leftScore
    })
    .slice(0, 18)
}

function createPresetEntries(
  teamCounts: Map<string, number>,
  teamHeroes: HeroRecord[],
  combatStylePlan: ReturnType<typeof getCombatStylePlan>,
  selectedEffect: EffectKey,
  targetEffectName: string,
  targetEffectFamily: string,
  effectMax: Map<string, number>,
  heroStatScales: ReturnType<typeof getHeroStatScales>,
  selectedMilestoneLevel: number,
) {
  const rankedHeroes = [...teamHeroes].sort(
    (left, right) =>
      getHeroSubtypeFit(
        right,
        selectedEffect,
        targetEffectName,
        targetEffectFamily,
        effectMax,
        heroStatScales,
        selectedMilestoneLevel,
      ) -
      getHeroSubtypeFit(
        left,
        selectedEffect,
        targetEffectName,
        targetEffectFamily,
        effectMax,
        heroStatScales,
        selectedMilestoneLevel,
      ),
  )
  const entries = rankedHeroes.map((hero) => ({
    heroId: hero.id,
    heroName: hero.name,
    count: teamCounts.get(hero.id) ?? 0,
    combatStyle: combatStylePlan.heroStyles.get(hero.id)?.style,
  }))

  return entries
}

function getReasoningLines(
  target: SynergyRecord,
  selectedEffect: EffectKey,
  selectedRank: number,
  score: ReturnType<typeof scoreTeamState>,
  duplicateSlotsUsed: number,
) {
  const lines = [
    `${target.effectLabel}, Rank ${selectedRank} icinde ${selectedEffect} hedefi icin en yogun ayni-alt-etki zincirini veriyor.`,
    `${score.exactSubtypeCount} adet dogrudan ${target.effectLabel} eslesmesi ve ${score.sameTagCount} adet destekleyici ayni-sinif synergy ayni preset icinde aciliyor.`,
  ]

  if (duplicateSlotsUsed > 0) {
    lines.push(
      `10 slotu doldurmak icin ${duplicateSlotsUsed} duplicate gerekiyor; kopyalar, ayni alt etkiye en cok milestone/base katkisi veren hero'lara verildi.`,
    )
  } else {
    lines.push('Bu yol 10 slotu duplicate kullanmadan doldurabiliyor.')
  }

  if (selectedEffect === 'energy') {
    lines.push('Ayni exact energy stack ikinci kez aciliyorsa verimi dusuruluyor; duplicate slotlar icin firsat maliyeti de hesaba katiliyor.')
  }

  lines.push(
    `Combat style secimi kullaniciya birakilmadi; bu preset icin style plani rank ${selectedRank} ve ${selectedEffect} hedefine gore otomatik secildi.`,
  )

  return lines
}

export function getAvailableSynergies(synergies: SynergyRecord[], rank: number) {
  return getAvailableSynergiesInternal(synergies, rank)
}

export function getSynergiesByEffect(
  synergies: SynergyRecord[],
  rank: number,
  effect: EffectKey,
) {
  return getAvailableSynergiesInternal(synergies, rank)
    .filter((synergy) => synergy.tags.includes(effect))
    .sort((left, right) => {
      if (left.effectName !== right.effectName) {
        return left.effectName.localeCompare(right.effectName)
      }

      const rightAmount = right.baseAmount ?? -1
      const leftAmount = left.baseAmount ?? -1
      if (rightAmount !== leftAmount) {
        return rightAmount - leftAmount
      }

      return left.memberCount - right.memberCount
    })
}

export function buildRecommendation(
  target: SynergyRecord,
  dataset: GameDataset,
  selectedRank: number,
  selectedEffect: EffectKey,
  selectedMilestoneLevel: number,
  selectedHeroRankCap: number,
) {
  const effectMax = getMaxBaseAmountByEffectName(dataset)
  const heroStatScales = getHeroStatScales(dataset)
  const candidates = getInitialCandidateSynergies(dataset, selectedRank, selectedEffect, target, effectMax)
  let teamCounts = toCountMap(target.memberIds)
  let currentState = scoreTeamState(
    teamCounts,
    target,
    dataset,
    selectedRank,
    selectedEffect,
    effectMax,
    heroStatScales,
    selectedMilestoneLevel,
    selectedHeroRankCap,
  )

  for (const candidate of candidates) {
    const nextTeamCounts = addHeroIdsToCountMap(teamCounts, candidate.memberIds)
    if (getTotalSlots(nextTeamCounts) > MAX_TEAM_SIZE) {
      continue
    }

    const nextState = scoreTeamState(
      nextTeamCounts,
      target,
      dataset,
      selectedRank,
      selectedEffect,
      effectMax,
      heroStatScales,
      selectedMilestoneLevel,
      selectedHeroRankCap,
    )
    if (nextState.totalScore > currentState.totalScore) {
      teamCounts = nextTeamCounts
      currentState = nextState
    }
  }

  while (getTotalSlots(teamCounts) < MAX_TEAM_SIZE && currentState.teamHeroes.length > 0) {
    let bestExtraHeroId: string | null = null
    let bestExtraState: ReturnType<typeof scoreTeamState> | null = null

    for (const hero of currentState.teamHeroes) {
      const nextCounts = cloneCountMap(teamCounts)
      nextCounts.set(hero.id, (nextCounts.get(hero.id) ?? 0) + 1)
      const nextState = scoreTeamState(
        nextCounts,
        target,
        dataset,
        selectedRank,
        selectedEffect,
        effectMax,
        heroStatScales,
        selectedMilestoneLevel,
        selectedHeroRankCap,
      )

      if (!bestExtraState || nextState.totalScore > bestExtraState.totalScore) {
        bestExtraHeroId = hero.id
        bestExtraState = nextState
      }
    }

    if (!bestExtraHeroId || !bestExtraState || bestExtraState.totalScore <= currentState.totalScore) {
      break
    }

    teamCounts.set(bestExtraHeroId, (teamCounts.get(bestExtraHeroId) ?? 0) + 1)
    currentState = bestExtraState
  }

  const presetEntries = createPresetEntries(
    teamCounts,
    currentState.teamHeroes,
    currentState.combatStylePlan,
    selectedEffect,
    target.effectName,
    target.effectFamily,
    effectMax,
    heroStatScales,
    selectedMilestoneLevel,
  )
  const duplicateSlotsUsed = presetEntries.reduce((total, entry) => total + Math.max(0, entry.count - 1), 0)

  return {
    recommendation: {
      targetSynergy: target,
      teamHeroIds: [...teamCounts.keys()],
      presetEntries,
      totalScore: currentState.totalScore,
      activatedSynergyScore: currentState.synergyScore,
      heroFitScore: currentState.heroScore,
      activeSynergyCount: currentState.activeSynergies.length,
      matchingSynergyCount: currentState.exactSubtypeCount,
      duplicateSlotsUsed,
      combatStyleScore: currentState.combatStyleScore,
      reasoning: getReasoningLines(target, selectedEffect, selectedRank, currentState, duplicateSlotsUsed),
      activeSynergyStacks: currentState.activeSynergyStacks.map((entry) => ({
        synergyId: entry.synergy.id,
        effectLabel: entry.synergy.effectLabel,
        scope: entry.synergy.scope,
        requiredRank: entry.synergy.requiredRank,
        memberNames: entry.synergy.memberNames,
        baseAmount: entry.synergy.baseAmount,
        count: entry.count,
      })),
      familyBreakdown: currentState.energyEvaluation
        ? {
            energy: {
              income: round(currentState.energyEvaluation.state.income),
              superChance: round(currentState.energyEvaluation.state.superChance),
              superAmount: round(currentState.energyEvaluation.state.superAmount),
              superExpected: round(currentState.energyEvaluation.superExpected),
              ultraChance: round(currentState.energyEvaluation.state.ultraChance),
              ultraAmount: round(currentState.energyEvaluation.state.ultraAmount),
              ultraExpected: round(currentState.energyEvaluation.ultraExpected),
              special: round(currentState.energyEvaluation.state.special),
              heroHookValue: round(currentState.energyEvaluation.state.heroHookValue),
              heroHooks: currentState.energyEvaluation.state.heroHooks.map((entry) => ({
                heroName: entry.heroName,
                value: round(entry.value),
              })),
              repeatedStackPenalty: round(currentState.repeatedEnergyStackPenalty),
              duplicateOpportunityPenalty: round(currentState.duplicateOpportunityPenalty),
              totalExpectedValue: round(currentState.energyEvaluation.totalExpectedValue),
              weightedBonus: round(currentState.familyModelBonus),
            },
          }
        : undefined,
    },
    activeSynergies: currentState.activeSynergies.sort((left, right) => {
      const rightScore = scoreSynergyContribution(
        selectedEffect,
        target.effectName,
        target.effectFamily,
        right,
        selectedRank,
        effectMax,
      )
      const leftScore = scoreSynergyContribution(
        selectedEffect,
        target.effectName,
        target.effectFamily,
        left,
        selectedRank,
        effectMax,
      )
      return rightScore - leftScore
    }),
    teamHeroes: currentState.teamHeroes,
  }
}

export function selectBestRecommendation(
  dataset: GameDataset,
  selectedRank: number,
  selectedEffect: EffectKey,
  selectedMilestoneLevel: number,
  selectedHeroRankCap: number,
) {
  const candidates = getSynergiesByEffect(dataset.synergies, selectedRank, selectedEffect)
  let best:
    | {
      targetSynergy: SynergyRecord
      recommendationPack: ReturnType<typeof buildRecommendation>
      }
    | null = null

  for (const targetSynergy of candidates) {
    const recommendationPack = buildRecommendation(
      targetSynergy,
      dataset,
      selectedRank,
      selectedEffect,
      selectedMilestoneLevel,
      selectedHeroRankCap,
    )
    if (
      !best ||
      recommendationPack.recommendation.matchingSynergyCount >
        best.recommendationPack.recommendation.matchingSynergyCount ||
      (recommendationPack.recommendation.matchingSynergyCount ===
        best.recommendationPack.recommendation.matchingSynergyCount &&
        recommendationPack.recommendation.totalScore > best.recommendationPack.recommendation.totalScore)
    ) {
      best = { targetSynergy, recommendationPack }
    }
  }

  return best
}

export function analyzePreset(
  dataset: GameDataset,
  presetEntries: Array<{ heroId: string; count: number }>,
  selectedRank: number,
  selectedEffect: EffectKey,
  selectedMilestoneLevel: number,
  selectedHeroRankCap: number,
) {
  const candidates = getSynergiesByEffect(dataset.synergies, selectedRank, selectedEffect)
  const effectMax = getMaxBaseAmountByEffectName(dataset)
  const heroStatScales = getHeroStatScales(dataset)
  const teamCounts = new Map<string, number>()

  for (const entry of presetEntries) {
    if (entry.count <= 0) {
      continue
    }

    teamCounts.set(entry.heroId, entry.count)
  }

  let bestTarget: SynergyRecord | null = null
  let bestState: ReturnType<typeof scoreTeamState> | null = null

  for (const target of candidates) {
    const state = scoreTeamState(
      teamCounts,
      target,
      dataset,
      selectedRank,
      selectedEffect,
      effectMax,
      heroStatScales,
      selectedMilestoneLevel,
      selectedHeroRankCap,
    )

    if (!bestState || state.totalScore > bestState.totalScore) {
      bestTarget = target
      bestState = state
    }
  }

  if (!bestTarget || !bestState) {
    return null
  }

  const teamHeroIds = [...teamCounts.keys()]
  const preset = createPresetEntries(
    teamCounts,
    bestState.teamHeroes,
    bestState.combatStylePlan,
    selectedEffect,
    bestTarget.effectName,
    bestTarget.effectFamily,
    effectMax,
    heroStatScales,
    selectedMilestoneLevel,
  )

  return {
    targetSynergy: bestTarget,
    presetEntries: preset,
    activeSynergyStacks: bestState.activeSynergyStacks,
    totalScore: bestState.totalScore,
    synergyScore: bestState.synergyScore,
    heroScore: bestState.heroScore,
    familyModelBonus: bestState.familyModelBonus,
    combatStyleScore: bestState.combatStyleScore,
    repeatedEnergyStackPenalty: bestState.repeatedEnergyStackPenalty,
    duplicateOpportunityPenalty: bestState.duplicateOpportunityPenalty,
    exactSubtypeCount: bestState.exactSubtypeCount,
    sameFamilyCount: bestState.sameFamilyCount,
    partnerFamilyCount: bestState.partnerFamilyCount,
    sameTagCount: bestState.sameTagCount,
    teamHeroIds,
    energyEvaluation: bestState.energyEvaluation,
    reasoning: getReasoningLines(
      bestTarget,
      selectedEffect,
      selectedRank,
      bestState,
      preset.reduce((total, entry) => total + Math.max(0, entry.count - 1), 0),
    ),
  }
}

export function getHeroMilestonePreview(
  heroes: HeroRecord[],
  heroIds: string[],
  selectedEffect: EffectKey,
  selectedMilestoneLevel: number,
) {
  return heroIds
    .map((heroId) => getHeroById(heroes, heroId))
    .filter((hero): hero is HeroRecord => Boolean(hero))
    .map((hero) => ({
      hero,
      matching: hero.milestones
        .filter((milestone) => milestone.level === null || milestone.level <= selectedMilestoneLevel)
        .filter((milestone) => getTagWeight(selectedEffect, milestone.tags) >= 0.5)
        .slice(0, 4),
    }))
}
