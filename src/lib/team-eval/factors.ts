// The "why" of a yield: the 3 to 5 inputs that move it most, each measured by turning it off and
// evaluating again (impactLog10 = yield − yield without it; positive when it helps). Candidates:
// - `skill:<heroId>`: the aura or mark of a hero type (the yield without its tags);
// - `superProc` / `ultraProc`: the super or ultra roll of the goal;
// - `style:<style>`: a combat style, its members set to the fallback style;
// - `synergy:<id>`: an active synergy with all its owner copies;
// - `automation`: the automation boost of the goal (its function taken out of the slots).
// The tag and proc candidates only redo the yield; the style and synergy ones redo the hero stats, so
// at most MAX_FULL of them are tried, synergies and styles in turn (the synergies of the goal first).
import { teamBase, withSynergies } from './aggregate'
import { automationStateOf, withoutBoost } from './automation'
import type { AutomationGoal } from './automation'
import { statsOfInstance } from './hero-stats'
import { goalYield } from './goals'
import type { GoalOptions, GoalYield } from './goals'
import { tablesOf } from './tables'
import { fallbackStyle } from './team'
import { teamKills } from './team-kills'
import type { TeamKills } from './team-kills'
import { tagModel } from './tags'
import { waveEnergy } from './goal-energy'
import type { ActiveSynergy, EvalContext, EvalMember, Goal, ProcStats } from './types'
import type { CoreEvaluation } from './core'
import { evaluateCore } from './core'

export interface Factor {
  id: string
  params: Record<string, number | string>
  impactLog10: number
}

interface BaseResult {
  core: CoreEvaluation
  kills: TeamKills
  yield: GoalYield
}

/** At most this many candidates that redo the hero stats. */
const MAX_FULL = 5
/** At most this many factors are kept, and at least this many while there are that many candidates. */
const MAX_FACTORS = 5
const MIN_FACTORS = 3
/** Puts the synergies of the goal ahead of the others in the order they are tried. */
const GOAL_PRIOR = 1e9
/** Impacts below this (log10) are no reason. */
const MIN_IMPACT_LOG10 = 1e-6

/** Words of an effect name that tie a synergy to a goal. */
const GOAL_WORDS: Readonly<Record<Goal, RegExp>> = {
  dps: /damage|attSpeed|crit/i,
  gold: /gold/i,
  energy: /energy/i,
  exp: /exp/i,
}

const impactOf = (base: GoalYield, off: GoalYield): number => base.valueLog10 - off.valueLog10

function yieldWithout(goal: Goal, base: BaseResult, ctx: EvalContext, options: GoalOptions): GoalYield {
  return goalYield(goal, base.core.heroes, base.core.aggregates, base.kills, ctx, { ...options, info: false })
}

function tagFactors(goal: Goal, base: BaseResult, ctx: EvalContext): Factor[] {
  if (goal === 'dps') return []
  const model = tagModel(base.kills, goal, goal === 'energy' ? waveEnergy(base.kills.envs[0]) : undefined)
  const sources = [...model.auras.flat(), ...model.marks.flatMap((group) => group.sources)]
  const heroIds = [...new Set(sources.map((source) => source.heroId))]
  return heroIds.map((heroId) => {
    const first = sources.find((source) => source.heroId === heroId)
    return {
      id: `skill:${heroId}`,
      params: { heroId, kind: first?.kind ?? '', value: first?.rank ?? 0, uptime: first?.uptime ?? 0, copies: sources.filter((source) => source.heroId === heroId).length },
      impactLog10: impactOf(base.yield, yieldWithout(goal, base, ctx, { withoutTags: [heroId] })),
    }
  })
}

type ProcPick = (index: number) => ProcStats

// The chance and amount a proc factor names: the kill-weighted mean over the killers for exp and gold,
// the team-level roll of a new wave for energy.
function procParams(goal: Exclude<Goal, 'dps'>, base: BaseResult, which: 'super' | 'ultra'): { chance: number; amount: number } {
  if (goal === 'energy') {
    const wave = waveEnergy(base.kills.envs[0])
    return which === 'super' ? { chance: wave.superChance, amount: wave.superAmount } : { chance: wave.ultraChance, amount: wave.ultraAmount }
  }
  const heroes = base.core.heroes
  const picks: Record<'exp' | 'gold', Record<'super' | 'ultra', ProcPick>> = {
    exp: { super: (index) => heroes[index].superExp, ultra: (index) => heroes[index].ultraExp },
    gold: { super: (index) => heroes[index].superGold, ultra: (index) => heroes[index].ultraGold },
  }
  const pick = picks[goal][which]
  const weights = base.yield.perHero.map((hero) => hero.shareOfKills)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const mean = (value: (proc: ProcStats) => number): number =>
    (total > 0 ? weights.reduce((sum, weight, index) => sum + weight * value(pick(index)), 0) / total : 0)
  return { chance: mean((proc) => proc.chance), amount: mean((proc) => proc.amount) }
}

// The two procs measured without overlap: ultra = the yield over the yield without ultra procs; super =
// the yield without ultra procs over the yield without any (an ultra roll needs a super proc first).
// The two impacts add up to the whole proc impact.
function procFactors(goal: Goal, base: BaseResult, ctx: EvalContext): Factor[] {
  if (goal === 'dps') return []
  const noUltra = yieldWithout(goal, base, ctx, { ultraProcs: false })
  const noProcs = yieldWithout(goal, base, ctx, { superProcs: false })
  const impacts = { super: impactOf(noUltra, noProcs), ultra: impactOf(base.yield, noUltra) }
  return (['super', 'ultra'] as const).map((which) => ({
    id: `${which}Proc`,
    params: { goal, ...procParams(goal, base, which), meanMultiplier: 10 ** impacts[which] },
    impactLog10: impacts[which],
  }))
}

function rerun(goal: Goal, core: CoreEvaluation, ctx: EvalContext): GoalYield {
  return goalYield(goal, core.heroes, core.aggregates, teamKills(core, ctx), ctx, { info: false })
}

/** The automation boost of each goal (goals-account-other.json automation boosts[].goal). */
const BOOST_OF_GOAL: Readonly<Record<Goal, AutomationGoal>> = { dps: 'damage', gold: 'gold', energy: 'energy', exp: 'exp' }

// The goal's own automation boost while it changes a value: measured by taking its function out of the
// slots, which redoes the hero stats. Only the goal's boost is named; the damage boost also moves the
// kills of the other goals, but the factor line speaks of the goal's own boost.
function automationFactors(members: ReadonlyArray<EvalMember>, goal: Goal, base: BaseResult, ctx: EvalContext): Factor[] {
  const tables = tablesOf(ctx.models)
  const state = automationStateOf(ctx.account, tables)
  const boost = state.boosts[BOOST_OF_GOAL[goal]]
  const neutral = boost.amount === 1 && boost.superAmount === 1 && boost.superChance === 0
  if (!state.on || !boost.equipped || neutral) return []
  const offCtx = { ...ctx, account: withoutBoost(ctx.account, BOOST_OF_GOAL[goal], tables) }
  const off = rerun(goal, evaluateCore(members, offCtx), offCtx)
  const { level, amount, superAmount, superChance } = boost
  return [{ id: 'automation', params: { goal, level, amount, superAmount, superChance }, impactLog10: impactOf(base.yield, off) }]
}

interface Candidate {
  /** The order a candidate is tried in: higher first. */
  prior: number
  run: () => Factor
}

function styleCandidates(members: ReadonlyArray<EvalMember>, base: BaseResult, ctx: EvalContext): Candidate[] {
  const fallback = fallbackStyle(tablesOf(ctx.models))
  const styles = [...new Set(base.core.instances.map((inst) => inst.style))].filter((style) => style !== fallback)
  return styles.map((style) => {
    const count = base.core.instances.filter((inst) => inst.style === style).length
    const run = (): Factor => {
      const changed = members.map((member, index) => (base.core.instances[index].style === style ? { ...member, style: fallback } : member))
      const heroIds = [...new Set(base.core.instances.filter((inst) => inst.style === style).map((inst) => inst.heroId))]
      const off = rerun(base.yield.goal, evaluateCore(changed, ctx), ctx)
      const params: Record<string, number | string> = { style, count }
      if (heroIds.length === 1) params.heroId = heroIds[0]
      return { id: `style:${style}`, params, impactLog10: impactOf(base.yield, off) }
    }
    return { prior: count, run }
  })
}

function synergyCandidates(members: ReadonlyArray<EvalMember>, goal: Goal, base: BaseResult, ctx: EvalContext): Candidate[] {
  const groups = new Map<string, ActiveSynergy[]>()
  for (const entry of base.core.active) groups.set(entry.synergyId, [...(groups.get(entry.synergyId) ?? []), entry])
  let baseAggregates: CoreEvaluation['aggregates'] | null = null
  return [...groups.entries()].map(([synergyId, entries]) => {
    const run = (): Factor => {
      baseAggregates ??= teamBase(members, ctx).aggregates
      const active = base.core.active.filter((entry) => entry.synergyId !== synergyId)
      const aggregates = withSynergies(baseAggregates, active, ctx)
      const heroes = base.core.instances.map((inst) => statsOfInstance(inst, aggregates, ctx))
      const off = rerun(goal, { instances: base.core.instances, active, aggregates, heroes }, ctx)
      return {
        id: `synergy:${synergyId}`,
        params: { synergyId, effectName: entries[0].effectName, amount: entries[0].amount, count: entries.length },
        impactLog10: impactOf(base.yield, off),
      }
    }
    // The synergies of the goal first, then by their activations times their amount.
    const prior = (GOAL_WORDS[goal].test(entries[0].effectName) ? GOAL_PRIOR : 0) + entries.length * entries[0].amount
    return { prior, run }
  })
}

// Synergies and styles take turns, each list in its own order, so neither crowds out the other.
function interleave(first: Candidate[], second: Candidate[]): Candidate[] {
  const a = [...first].sort((x, y) => y.prior - x.prior)
  const b = [...second].sort((x, y) => y.prior - x.prior)
  return Array.from({ length: Math.max(a.length, b.length) }, (_, at) => [a[at], b[at]])
    .flat()
    .filter((entry): entry is Candidate => entry !== undefined)
}

/**
 * The factors with the largest |impactLog10|, in that order: those above MIN_IMPACT_LOG10, at most
 * MAX_FACTORS, and at least MIN_FACTORS while there are that many candidates.
 */
export function teamFactors(members: ReadonlyArray<EvalMember>, goal: Goal, ctx: EvalContext, base: BaseResult): Factor[] {
  const full = interleave(synergyCandidates(members, goal, base, ctx), styleCandidates(members, base, ctx)).slice(0, MAX_FULL)
  const factors = [
    ...tagFactors(goal, base, ctx), ...procFactors(goal, base, ctx), ...automationFactors(members, goal, base, ctx), ...full.map((candidate) => candidate.run()),
  ]
    .sort((a, b) => Math.abs(b.impactLog10) - Math.abs(a.impactLog10) || a.id.localeCompare(b.id))
  const strong = factors.filter((factor) => Math.abs(factor.impactLog10) > MIN_IMPACT_LOG10).length
  return factors.slice(0, Math.min(MAX_FACTORS, Math.max(MIN_FACTORS, strong)))
}
