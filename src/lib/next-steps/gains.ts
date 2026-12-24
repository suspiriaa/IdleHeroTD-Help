// The gain of each step, closed form at the account's reference wave: the team's yield for the goal on the
// changed account (and team, for a style the step unlocks) over its yield on the account as it is, log10,
// the best of the step's changes. pickTeam takes the map's default preset (progress-model.json
// defaultPreset), else the saved preset with the highest yield for the goal. The share of kills that take many
// hits tells the section when the team stands where the closed form is known to differ from play.
import type { HeroState, TeamAccount } from '../team-account/types'
import { teamResult } from '../team-eval/evaluate'
import type { GoalYield } from '../team-eval/goals'
import { LOG10_ZERO } from '../team-eval/log10'
import type { TeamKills } from '../team-eval/team-kills'
import type { EvalContext, EvalMember, Goal } from '../team-eval/types'
import type { AccountPatch, StepGain, Step } from './types'

/** A saved preset as a starting team: its number and its members (with their settings). */
export interface PresetTeam {
  preset: number
  members: EvalMember[]
}

export interface ChosenTeam extends PresetTeam {
  /** default: the map's default preset; best: the saved preset with the highest yield (no readable default). */
  source: 'default' | 'best'
}

export interface StepGains {
  /** valid: the calculation can value the team (a yield above nil, no overflow, not over the copy cap). */
  base: { valueLog10: number; clears: boolean; valid: boolean }
  gains: StepGain[]
  /** The share of the team's kills at the reference wave that take many hits (0 to 1); 0 for the damage goal. */
  manyHitsShare: number
  /**
   * By hero id: the hero type's part of the team's kill exp at the reference wave (0 to 1, summing to 1), from the
   * exp yield whatever the goal; empty when the calculation cannot value the exp. A rank's time uses it.
   */
  expShares: Record<string, number>
}

const HERO_FIELDS = ['level', 'levelDpsLog10', 'rank', 'masteryLevel'] as const

/** The account and team after the changes; the inputs are left as they are. */
export function applyPatches(account: TeamAccount, team: ReadonlyArray<EvalMember>, patches: ReadonlyArray<AccountPatch>): { account: TeamAccount; team: EvalMember[] } {
  const heroes: Record<string, HeroState> = { ...account.heroes }
  let members = [...team]
  for (const patch of patches) {
    const hero = heroes[patch.heroId]
    if (!hero) throw new Error(`the account has no hero ${patch.heroId}`)
    const change: Partial<HeroState> = {}
    for (const field of HERO_FIELDS) if (patch[field] !== undefined) change[field] = patch[field]
    heroes[patch.heroId] = { ...hero, ...change }
    if (patch.style !== undefined) members = members.map((member) => (member.heroId === patch.heroId ? { ...member, style: patch.style as string } : member))
  }
  return { account: { ...account, heroes }, team: members }
}

const yieldOf = (team: ReadonlyArray<EvalMember>, goal: Goal, ctx: EvalContext) => teamResult(team, goal, ctx, { info: false })

/** A yield the calculation can compare: above nil, without overflow, not over the copy cap. */
const isValid = (value: GoalYield): boolean => value.valueLog10 > LOG10_ZERO && !value.overflow && !value.overCap

const UNMEASURABLE: StepGain = Object.freeze({ gainLog10: 0, unmeasurable: true })

/** The share of the kills (enemies per wave, every lane and shield) that take many hits. */
function manyHitsShareOf(kills: TeamKills | null): number {
  if (!kills) return 0
  let many = 0
  let all = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) {
      if (kill.regime === 'leak') continue
      all += enemy.perWave * kill.weight
      if (kill.regime === 'manyHits') many += enemy.perWave * kill.weight
    }
  }
  return all > 0 ? many / all : 0
}

/** Each hero type's part of a yield's per-member contributions (kill exp credited to the killer's hero type). */
function sharesOf(value: GoalYield): Record<string, number> {
  if (!isValid(value)) return {}
  const top = Math.max(...value.perHero.map((hero) => hero.contributionLog10))
  if (!Number.isFinite(top)) return {}
  const parts: Record<string, number> = {}
  for (const hero of value.perHero) parts[hero.heroId] = (parts[hero.heroId] ?? 0) + 10 ** (hero.contributionLog10 - top)
  const total = Object.values(parts).reduce((sum, part) => sum + part, 0)
  return Object.fromEntries(Object.entries(parts).map(([heroId, part]) => [heroId, part / total]))
}

/** The map's default preset when it can be read, else the preset with the highest yield; null without a preset. */
export function pickTeam(presets: ReadonlyArray<PresetTeam>, defaultPreset: number, goal: Goal, ctx: EvalContext): ChosenTeam | null {
  const chosen = presets.find((entry) => entry.preset === defaultPreset)
  if (chosen) return { ...chosen, source: 'default' }
  let best: ChosenTeam | null = null
  let bestValue = -Infinity
  for (const entry of presets) {
    const value = yieldOf(entry.members, goal, ctx).yield.valueLog10
    if (value > bestValue) {
      best = { ...entry, source: 'best' }
      bestValue = value
    }
  }
  return best
}

/** The gain of every step for the goal: the best of its changes over the team as it is. */
export function stepGains(req: { goal: Goal; team: ReadonlyArray<EvalMember>; steps: ReadonlyArray<Step> }, ctx: EvalContext): StepGains {
  const baseResult = yieldOf(req.team, req.goal, ctx)
  const base = baseResult.yield
  const isDps = req.goal === 'dps'
  const valid = isValid(base)
  const gains = req.steps.map((step): StepGain => {
    if (step.patches.length === 0) throw new Error(`the ${step.kind} step of ${step.heroId} has no change to measure`)
    if (!valid) return UNMEASURABLE
    let best: StepGain | null = null
    for (const patches of step.patches) {
      const changed = applyPatches(ctx.account, req.team, patches)
      const after = yieldOf(changed.team, req.goal, { ...ctx, account: changed.account }).yield
      if (!isValid(after)) continue
      const gain: StepGain = { gainLog10: after.valueLog10 - base.valueLog10, ...(isDps ? { clearsBefore: base.clears, clearsAfter: after.clears } : {}) }
      if (best === null || gain.gainLog10 > best.gainLog10) best = gain
    }
    return best ?? UNMEASURABLE
  })
  const expShares = sharesOf(req.goal === 'exp' ? base : yieldOf(req.team, 'exp', ctx).yield)
  // The damage goal reads no kills (and is the closed form by construction): its share stays 0.
  return { base: { valueLog10: base.valueLog10, clears: base.clears, valid }, gains, manyHitsShare: manyHitsShareOf(isDps ? null : baseResult.kills), expShares }
}
