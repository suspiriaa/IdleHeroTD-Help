// The core of the team evaluator: one pass over a team builds its instances, the synergies it
// activates, its aggregates and the stats of every hero.
import { teamBase, withSynergies } from './aggregate'
import { statsOfInstance } from './hero-stats'
import { activeSynergiesOf } from './synergies'
import type { ActiveSynergy, Aggregates, EvalContext, EvalTeam, HeroStats, Instance } from './types'

export interface CoreEvaluation {
  instances: Instance[]
  active: ActiveSynergy[]
  aggregates: Aggregates
  heroes: HeroStats[]
}

/** Instances, active synergies, aggregates and hero stats of a team, each built once. */
export function evaluateCore(team: EvalTeam, ctx: EvalContext): CoreEvaluation {
  const base = teamBase(team, ctx)
  const active = activeSynergiesOf(base, ctx)
  const aggregates = withSynergies(base.aggregates, active, ctx)
  const heroes = base.instances.map((inst) => statsOfInstance(inst, aggregates, ctx))
  return { instances: base.instances, active, aggregates, heroes }
}
