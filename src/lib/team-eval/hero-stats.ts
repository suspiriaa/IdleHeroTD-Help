// The stats of one hero instance of a team, read from the team's aggregates: range, expected DPS,
// crit, the killer's gold and exp terms with the super and ultra procs, and its skill.
import { heroRange } from './geometry'
import type { ReadEnv } from './reads'
import { skillStats } from './skill'
import { attackSpeedOf, critStats, dpsOf, expStats, goldStats } from './stats'
import { tablesOf } from './tables'
import { resolveTeam } from './team'
import type { Aggregates, EvalContext, EvalMember, HeroStats, Instance } from './types'

/** The stats of a resolved instance; its slot must be one of the aggregates' slots. */
export function statsOfInstance(inst: Instance, aggregates: Aggregates, ctx: EvalContext): HeroStats {
  if (!aggregates.personal[inst.slot]) throw new RangeError(`the aggregates have no hero on slot ${inst.slot}`)
  const env: ReadEnv = { inst, aggregates, ctx, tables: tablesOf(ctx.models) }
  const speed = attackSpeedOf(env)
  const crit = critStats(env)
  return {
    slot: inst.slot,
    heroId: inst.heroId,
    style: inst.style,
    rangeWorld: heroRange(inst, aggregates, ctx),
    dps: dpsOf(env, speed, crit),
    attackSpeed: speed.capped,
    crit,
    ...goldStats(env),
    ...expStats(env),
    ...skillStats(env, speed.capped),
  }
}

/** The stats of a team member, from the aggregates of its team (see aggregate). */
export function heroStats(member: EvalMember, aggregates: Aggregates, ctx: EvalContext): HeroStats {
  return statsOfInstance(resolveTeam([member], ctx)[0], aggregates, ctx)
}
