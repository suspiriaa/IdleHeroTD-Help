// The evaluation of a team for a goal: the core (instances, active synergies, aggregates, hero stats),
// the kills at the reference wave, the goal yield and the "why" factors.
import { teamFactors } from './factors'
import type { Factor } from './factors'
import { copyCap, overCapHeroes } from './copies'
import { dpsYield, goalYield, overCapYield, overflowYield } from './goals'
import type { GoalOptions, GoalYield } from './goals'
import { evaluateCore } from './core'
import type { CoreEvaluation } from './core'
import { overflowOf } from './overflow'
import { tablesOf } from './tables'
import { bySlot } from './team'
import { teamKills } from './team-kills'
import type { TeamKills } from './team-kills'
import type { ActiveSynergy, EvalContext, EvalMember, Goal } from './types'
import { waveModel } from './wave'

export interface TeamEvaluation {
  members: EvalMember[]
  goal: Goal
  yield: GoalYield
  activeSynergies: ActiveSynergy[]
  factors: Factor[]
}

export interface EvaluateOptions {
  /** false leaves the factors out (they re-evaluate the team a few times); default true. */
  factors?: boolean
  /** Parts the yield leaves out. */
  yield?: GoalOptions
}

/**
 * The core, the kills and the yield of a team, without factors. The kills are null when the yield reads
 * none: the dps goal without info lines, a team over the copy cap (copies.ts) and a team whose aggregates
 * overflow (overflow.ts).
 */
export interface TeamResult {
  core: CoreEvaluation
  kills: TeamKills | null
  yield: GoalYield
}

/** The core, kills and yield of a team, its members taken in slot order (bySlot); throws for an empty team. */
export function teamResult(team: ReadonlyArray<EvalMember>, goal: Goal, ctx: EvalContext, options: GoalOptions = {}): TeamResult {
  if (team.length === 0) throw new RangeError('evaluateTeam: the team has no hero')
  const members = bySlot(team)
  const core = evaluateCore(members, ctx)
  const overCap = overCapHeroes(members, copyCap(tablesOf(ctx.models)))
  if (overCap.length > 0) return { core, kills: null, yield: overCapYield(goal, core.heroes, overCap) }
  const overflow = overflowOf(core.aggregates)
  if (overflow.length > 0) return { core, kills: null, yield: overflowYield(goal, core.heroes, overflow) }
  if (goal === 'dps' && options.info === false) {
    const env = { inst: core.instances[0], aggregates: core.aggregates, ctx, tables: tablesOf(ctx.models) }
    return { core, kills: null, yield: dpsYield(core.heroes, waveModel(env).baseHpLog10, ctx) }
  }
  const kills = teamKills(core, ctx)
  return { core, kills, yield: goalYield(goal, core.heroes, core.aggregates, kills, ctx, options) }
}

/**
 * The yield of a team for a goal at the account's reference wave, with the factors that explain it. The
 * members are taken, and returned, in slot order (bySlot). A team over the copy cap, or whose aggregates
 * overflow, has the lowest yield and one factor that says why.
 */
export function evaluateTeam(team: ReadonlyArray<EvalMember>, goal: Goal, ctx: EvalContext, options: EvaluateOptions = {}): TeamEvaluation {
  const members = bySlot(team)
  const result = teamResult(members, goal, ctx, options.yield)
  const { overflow, overCap } = result.yield
  const factors = (): Factor[] => {
    if (overCap) return [{ id: 'overCap', params: { heroes: overCap.join(' '), cap: copyCap(tablesOf(ctx.models)) }, impactLog10: 0 }]
    if (overflow) return [{ id: 'overflow', params: { fields: overflow.join(' ') }, impactLog10: 0 }]
    return teamFactors(members, goal, ctx, { ...result, kills: result.kills ?? teamKills(result.core, ctx) })
  }
  return {
    members,
    goal,
    yield: result.yield,
    activeSynergies: result.core.active,
    factors: options.factors === false ? [] : factors(),
  }
}
