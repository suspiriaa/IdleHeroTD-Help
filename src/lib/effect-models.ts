import type { AccountProfile, HeroMilestone, HeroRecord, SynergyRecord } from './types'

export const baseAccountProfile: AccountProfile = {
  useAccountModifiers: false,
  modifiers: {
    energyIncomeMultiplier: 1,
    energyIncomeFlat: 0,
    energyProducerFlat: 0,
    energySuperChanceMultiplier: 1,
    energySuperChanceFlat: 0,
    energySuperAmountMultiplier: 1,
    energySuperAmountFlat: 0,
    energyUltraChanceMultiplier: 1,
    energyUltraChanceFlat: 0,
    energyUltraAmountMultiplier: 1,
    energyUltraAmountFlat: 0,
    goldIncomeMultiplier: 1,
    goldSuperChanceMultiplier: 1,
    goldSuperAmountMultiplier: 1,
    goldUltraChanceMultiplier: 1,
    goldUltraAmountMultiplier: 1,
    expIncomeMultiplier: 1,
    expSuperChanceMultiplier: 1,
    expSuperAmountMultiplier: 1,
    expUltraChanceMultiplier: 1,
    expUltraAmountMultiplier: 1,
  },
}

export interface EnergyState {
  income: number
  superChance: number
  superAmount: number
  ultraChance: number
  ultraAmount: number
  special: number
  heroHookValue: number
  heroHooks: Array<{
    heroName: string
    value: number
  }>
}

export interface EnergyEvaluation {
  state: EnergyState
  superExpected: number
  ultraExpected: number
  totalExpectedValue: number
}

const baseEnergyAssumptions = {
  passiveIncomeWeight: 1,
  defaultSuperChance: 5,
  defaultSuperAmount: 15,
  defaultUltraChance: 3,
  defaultUltraAmount: 35,
  powerMageWeight: 1.2,
  heroHookWeight: 1,
}

function getSafeAmount(value: number | null) {
  return value ?? 0
}

function createEmptyEnergyState(): EnergyState {
  return {
    income: 0,
    superChance: 0,
    superAmount: 0,
    ultraChance: 0,
    ultraAmount: 0,
    special: 0,
    heroHookValue: 0,
    heroHooks: [],
  }
}

function applyAccountModifier(value: number, multiplier: number, useAccountModifiers: boolean) {
  if (!useAccountModifiers) {
    return value
  }

  return value * multiplier
}

function getSkillUptime(hero: HeroRecord) {
  const cycle = Math.max(hero.baseSkillCooldownTime, 1)
  return Math.min(1, hero.baseSkillActiveTime / cycle)
}

function parseSkillNumericValues(effectText: string) {
  const matches = [...effectText.matchAll(/([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]))
  return matches.filter((value) => Number.isFinite(value))
}

function getEnergyHookFromHero(hero: HeroRecord) {
  const skillName = hero.skillTitle.trim().toLowerCase()
  const skillValues = parseSkillNumericValues(hero.skillPowerBonusEffect)
  const primaryValue = skillValues[0] ?? 0
  const uptime = getSkillUptime(hero)

  switch (skillName) {
    case 'energy source':
      return (1 + primaryValue) * (1 + uptime * 2.5)
    case 'energy aura':
      return (0.5 + primaryValue * 8) * (1 + uptime * 1.8)
    default:
      return 0
  }
}

function addEnergyEffect(state: EnergyState, effectToken: string, amount: number) {
  switch (effectToken) {
    case 'energyIncome':
      state.income += amount
      break
    case 'energySuperChance':
      state.superChance += amount
      break
    case 'energySuperAmount':
      state.superAmount += amount
      break
    case 'energyUltraChance':
      state.ultraChance += amount
      break
    case 'energyUltraAmount':
      state.ultraAmount += amount
      break
    case 'powerMageEnergy':
      state.special += amount
      break
    default:
      break
  }
}

export function buildEnergyState(
  activeSynergies: SynergyRecord[],
  teamHeroes: HeroRecord[],
  availableMilestones: HeroMilestone[],
) {
  const state = createEmptyEnergyState()

  for (const synergy of activeSynergies) {
    addEnergyEffect(state, synergy.effectToken, getSafeAmount(synergy.baseAmount))
  }

  for (const milestone of availableMilestones) {
    addEnergyEffect(state, milestone.effectToken, getSafeAmount(milestone.baseAmount))
  }

  for (const hero of teamHeroes) {
    const hookValue = getEnergyHookFromHero(hero)
    state.heroHookValue += hookValue
    if (hookValue > 0) {
      state.heroHooks.push({
        heroName: hero.name,
        value: hookValue,
      })
    }
  }

  return state
}

export function getEnergyExpectedValue(state: EnergyState, accountProfile: AccountProfile = baseAccountProfile) {
  return evaluateEnergyState(state, accountProfile).totalExpectedValue
}

export function evaluateEnergyState(
  state: EnergyState,
  accountProfile: AccountProfile = baseAccountProfile,
): EnergyEvaluation {
  const useAccountModifiers = accountProfile.useAccountModifiers
  const modifiers = accountProfile.modifiers

  const income = applyAccountModifier(state.income, modifiers.energyIncomeMultiplier, useAccountModifiers)
  const producerIncome = useAccountModifiers ? modifiers.energyProducerFlat : 0
  const superChance = applyAccountModifier(
    state.superChance,
    modifiers.energySuperChanceMultiplier,
    useAccountModifiers,
  )
  const superAmount = applyAccountModifier(
    state.superAmount,
    modifiers.energySuperAmountMultiplier,
    useAccountModifiers,
  )
  const ultraChance = applyAccountModifier(
    state.ultraChance,
    modifiers.energyUltraChanceMultiplier,
    useAccountModifiers,
  )
  const ultraAmount = applyAccountModifier(
    state.ultraAmount,
    modifiers.energyUltraAmountMultiplier,
    useAccountModifiers,
  )
  const finalIncome = income + (useAccountModifiers ? modifiers.energyIncomeFlat : 0) + producerIncome
  const finalSuperChance = superChance + (useAccountModifiers ? modifiers.energySuperChanceFlat : 0)
  const finalSuperAmount = superAmount + (useAccountModifiers ? modifiers.energySuperAmountFlat : 0)
  const finalUltraChance = ultraChance + (useAccountModifiers ? modifiers.energyUltraChanceFlat : 0)
  const finalUltraAmount = ultraAmount + (useAccountModifiers ? modifiers.energyUltraAmountFlat : 0)

  const superExpected =
    (baseEnergyAssumptions.defaultSuperChance + finalSuperChance) *
    (baseEnergyAssumptions.defaultSuperAmount + finalSuperAmount) /
    100
  const ultraExpected =
    (baseEnergyAssumptions.defaultUltraChance + finalUltraChance) *
    (baseEnergyAssumptions.defaultUltraAmount + finalUltraAmount) /
    100

  const totalExpectedValue =
    finalIncome * baseEnergyAssumptions.passiveIncomeWeight +
    superExpected +
    ultraExpected +
    state.special * baseEnergyAssumptions.powerMageWeight +
    state.heroHookValue * baseEnergyAssumptions.heroHookWeight

  return {
    state: {
      income: finalIncome,
      superChance: finalSuperChance,
      superAmount: finalSuperAmount,
      ultraChance: finalUltraChance,
      ultraAmount: finalUltraAmount,
      special: state.special,
      heroHookValue: state.heroHookValue,
      heroHooks: state.heroHooks,
    },
    superExpected,
    ultraExpected,
    totalExpectedValue,
  }
}
