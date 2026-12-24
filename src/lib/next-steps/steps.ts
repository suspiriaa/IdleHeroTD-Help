// The next steps of each hero type of a team, from the account and the game data, each with the changes
// whose gain the worker measures (gains.ts):
// - milestone: the first milestone level above the hero's level (game-data milestones). Its gold sums the
//   levels of every placed copy below it at the copy's own cost (dl::bpv, levels.ts); the change takes the
//   hero to that level with its level damage advanced the same way (absent when the save has none: the
//   evaluator then takes the level damage of the level);
// - rank: the nearer of the next synergy tier (game-data rankOptions) and the next combat style unlock
//   (combatStyleUnlockRanks); the changes are the rank alone and the rank with each style it unlocks;
// - mastery: the next mastery level, which needs rank rankForLevel of the current level (skill-mastery.json
//   rules) and mastery progress the model leaves out (notModelled masteryProgress).
// ascensionGates gives where the account stands on each gate of pipeline/progress-model.json ascension.
import { log10Sum } from '../economy/log-number'
import type { TeamAccount } from '../team-account/types'
import type { EvalMember } from '../team-eval/types'
import { advanceLevels, levelCostGrowth, levelDpsGrowth } from './levels'
import type { HeroLevelRule } from './levels'
import type { AccountPatch, AscensionGate, ProgressModel, ProgressSave, Step } from './types'

/** The part of the game data the steps read. */
export interface StepGameData {
  rankOptions: ReadonlyArray<number>
  combatStyleUnlockRanks: Readonly<Record<string, number>>
  heroes: ReadonlyArray<{ id: string; milestones: ReadonlyArray<{ level: number; effectLabel: string }> }>
  ownedSynergies: ReadonlyArray<{ ownerHeroId: string; requiredRank: number }>
}

/** skill-mastery.json rules, the part the steps read. */
export interface MasteryRules {
  maxLevel: { value: number }
  rankForLevel: { values: ReadonlyArray<number> }
}

/** A placed copy of the saved run: its hero, level and the cost of its next level (log10). */
export interface ActiveCopy {
  heroId: string
  level: number
  levelCostLog10: number
}

export interface StepInputs {
  team: ReadonlyArray<EvalMember>
  account: TeamAccount
  gameData: StepGameData
  masteryRules: MasteryRules
  levelRule: HeroLevelRule
  /** ci.bhy, the level cost helper (economy accountParams bhd). */
  bhy: number
  activeCopies: ReadonlyArray<ActiveCopy>
}

const heroState = (inputs: StepInputs, heroId: string) => {
  const hero = inputs.account.heroes[heroId]
  if (!hero) throw new Error(`the account has no hero ${heroId}`)
  return hero
}

function milestoneStep(inputs: StepInputs, heroId: string): Step | null {
  const hero = heroState(inputs, heroId)
  const milestone = inputs.gameData.heroes.find((entry) => entry.id === heroId)?.milestones.find((entry) => entry.level > hero.level)
  if (!milestone) return null
  const to = milestone.level
  const growth = levelCostGrowth(inputs.levelRule, inputs.bhy)
  const copies = inputs.activeCopies.filter((copy) => copy.heroId === heroId && copy.level < to)
  const goldLog10 = copies.length === 0 ? null
    : log10Sum(copies.map((copy) => advanceLevels(copy.levelCostLog10, to - copy.level, growth, inputs.levelRule.costAdd).sumLog10))
  const patch: AccountPatch = { heroId, level: to }
  if (hero.levelDpsLog10 !== undefined) {
    patch.levelDpsLog10 = advanceLevels(hero.levelDpsLog10, to - hero.level, levelDpsGrowth(inputs.levelRule), inputs.levelRule.dpsAdd).endLog10
  }
  return { kind: 'milestone', heroId, from: hero.level, to, goldLog10, milestoneEffect: milestone.effectLabel, patches: [[patch]] }
}

function rankStep(inputs: StepInputs, heroId: string): Step | null {
  const { rank } = heroState(inputs, heroId)
  const { rankOptions, combatStyleUnlockRanks, ownedSynergies } = inputs.gameData
  const thresholds = [...rankOptions, ...Object.values(combatStyleUnlockRanks)].filter((value) => value > rank)
  if (thresholds.length === 0) return null
  const to = Math.min(...thresholds)
  const styles = Object.entries(combatStyleUnlockRanks).filter(([, value]) => value === to).map(([style]) => style)
  const unlocksTier = ownedSynergies.some((synergy) => synergy.ownerHeroId === heroId && Math.max(synergy.requiredRank, rankOptions[0]) === to)
  const patches: AccountPatch[][] = [[{ heroId, rank: to }], ...styles.map((style) => [{ heroId, rank: to, style }])]
  return { kind: 'rank', heroId, from: rank, to, goldLog10: null, unlocksStyles: styles, unlocksTier, patches }
}

function masteryStep(inputs: StepInputs, heroId: string): Step | null {
  const { masteryLevel } = heroState(inputs, heroId)
  const { maxLevel, rankForLevel } = inputs.masteryRules
  if (masteryLevel >= maxLevel.value) return null
  const rankNeeded = rankForLevel.values[masteryLevel]
  if (rankNeeded === undefined) throw new Error(`skill-mastery.json rules: no rank for mastery level ${masteryLevel}`)
  return { kind: 'mastery', heroId, from: masteryLevel, to: masteryLevel + 1, goldLog10: null, rankNeeded, patches: [[{ heroId, masteryLevel: masteryLevel + 1 }]] }
}

/** The steps of each hero type of the team, in team order: milestone, rank, mastery. */
export function buildSteps(inputs: StepInputs): Step[] {
  const heroIds = [...new Set(inputs.team.map((member) => member.heroId))]
  return heroIds.flatMap((heroId) => [milestoneStep(inputs, heroId), rankStep(inputs, heroId), masteryStep(inputs, heroId)].filter((step): step is Step => step !== null))
}

/**
 * The ascension panel opens when the hero ranks statistic and the heroes at the rank before ascension both reach
 * theirs, or once any hero has ascended (cu::updPanel IL_0070-IL_0093).
 */
export function ascensionPanelOpen(gates: ReadonlyArray<AscensionGate>): boolean {
  const met = (id: AscensionGate['id']): boolean => gates.find((gate) => gate.id === id)?.met === true
  return (met('panelHeroRanks') && met('panelHeroesAtRank')) || met('panelAscended')
}

/**
 * Where the account stands on each gate of an ascension of `heroId` at `rank` (progress-model.json ascension):
 * the panel opens on the hero ranks statistic and the heroes at the rank before ascension, or once any hero
 * has ascended; the hero needs the rank; the ascended list holds fewer than its maximum and, for a hero of
 * the one-of list, none of that list.
 */
export function ascensionGates(save: ProgressSave, model: ProgressModel, heroId: string, rank: number): AscensionGate[] {
  const { panel, hero, limit } = model.ascension
  const { heroRanks, totalAscensions, ascended, highestRankBeforeAscension } = save.ascension
  const atRank = Object.values(highestRankBeforeAscension).filter((value) => value >= panel.heroesAtRank.rank).length
  const gates: AscensionGate[] = [
    { id: 'panelHeroRanks', current: heroRanks, required: panel.heroRanks.atLeast, met: heroRanks >= panel.heroRanks.atLeast },
    { id: 'panelHeroesAtRank', current: atRank, required: panel.heroesAtRank.count, met: atRank >= panel.heroesAtRank.count },
    { id: 'panelAscended', current: totalAscensions, required: panel.orAscended.above + 1, met: totalAscensions > panel.orAscended.above },
    { id: 'heroRank', current: rank, required: hero.rank, met: rank >= hero.rank },
    { id: 'limitCount', current: ascended.length, required: limit.max, met: ascended.length < limit.max },
  ]
  if (limit.oneOf.heroes.includes(heroId)) {
    const held = ascended.filter((id) => limit.oneOf.heroes.includes(id)).length
    gates.push({ id: 'limitOneOf', current: held, required: 1, met: held === 0 })
  }
  return gates
}
