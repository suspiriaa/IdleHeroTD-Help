// The objective of the search, in three tiers by the farm wave, from the closed form of a team for the goal
// (the evaluator's teamResult with info off: no info lines and no factors; for dps it builds the core alone
// and leaves the kills out, as the dps yield reads none):
// - a team that passes the farm wave by the game's offline clear test (`clears`) ranks by its yield (log10);
// - a team that does not ranks below every one that does, by the margin of the same test (its damage
//   against the wave's HP, `clearRatioLog10`), whether it earns or not: near a wall, where the teams that
//   earn are not the ones closest to clearing (energy pays every wave, gold and exp pay some kills), the walk
//   climbs toward a team that passes;
// - a team with no valid yield (its aggregates overflow, or it is over the copy cap) ranks below every
//   other, whatever their margins.
// Equal objectives rank by the yield (two teams that do not clear and deal the same damage), then by key.
// The raw yield is kept for everything that is shown or compared with a simulated score. Each team is
// evaluated once; the count of evaluations is what the request's maxEvaluations bounds, so it does not
// depend on the machine. With the yield it keeps which slots own active synergies and which heroes fill
// their roles, for the moves that build on them. The starts and the moves keep every team within the space's
// caps (the copy cap, or with ownedOnly the account's cards of a hero); a team over one is never evaluated.
import { teamResult } from '../team-eval/evaluate'
import type { GoalYield } from '../team-eval/goals'
import type { ActiveSynergy, EvalContext, EvalMember, Goal, OwnedSynergy } from '../team-eval/types'
import { withinCap } from './copies'
import { genomeKey, membersOf } from './space'
import type { Genome, SearchSpace } from './space'

/** The synergies a team activates, by genome position. */
export interface SynergyUse {
  /** Active synergies owned by the hero at each position (0 for none). */
  owned: number[]
  /** Heroes named as partners of an active synergy of the team. */
  partners: Set<string>
}

/**
 * How far below 0 the margin of a team that does not clear the farm wave is put. Yields are log10 from
 * LOG10_ZERO (about -323.3) to a few thousand at the farm wave limit (wave 1,000,000: enemy HP near
 * 1e8600), so the offset is larger than the whole span, and an objective near -1e6 still tells margins
 * apart to about 1e-10. A setting of the search, not a value of the game.
 */
export const NO_CLEAR_OFFSET = 1e6

/**
 * The lowest margin the objective tells apart, far below any farm wave of the page (a margin of about
 * -8500 at wave 1,000,000), so the tier of the teams that do not clear stays above INVALID_OBJECTIVE
 * whatever their margin. A setting of the search, not a value of the game.
 */
const MARGIN_FLOOR = -NO_CLEAR_OFFSET / 2

/** The objective of a team with no valid yield (overflow, over the copy cap): below every other team. */
export const INVALID_OBJECTIVE = -2 * NO_CLEAR_OFFSET

/** What the objective reads of a team's yield. */
export type Standing = Pick<GoalYield, 'valueLog10' | 'clears' | 'clearRatioLog10' | 'overflow' | 'overCap'>

/** Whether a yield is valid: its aggregates stay in the float range and the team is within the copy cap. */
export const isValidYield = (standing: Pick<Standing, 'overflow' | 'overCap'>): boolean => standing.overflow === undefined && standing.overCap === undefined

/**
 * The objective of a yield: the yield when the team clears the farm wave; else its clear-test margin (not
 * above 0) NO_CLEAR_OFFSET below 0, the closer to clearing the higher, whatever it earns; INVALID_OBJECTIVE
 * for a yield that is not valid. Near the wall, teams that earn without clearing hold a walk that ranks
 * them by their yield away from clearing. Measured with this objective alone (the starts and the goal
 * analysis as they are for a yield; 800 evaluations, seeds 11-18): Island Hideout energy at rank 1500 clears
 * in 8 and 7 of 8 walks at waves 12900 and 13100 (0 and 0 by the yield), Lava Dungeon gold at rank 3139 in
 * 8, 8 and 3 of 8 at waves 13000, 13300 and 13600 (5, 4 and 3 by the yield). A setting of the search, not a
 * value of the game.
 */
export function objectiveOf(standing: Standing): number {
  if (!isValidYield(standing)) return INVALID_OBJECTIVE
  if (standing.clears) return standing.valueLog10
  return Math.max(MARGIN_FLOOR, Math.min(0, standing.clearRatioLog10)) - NO_CLEAR_OFFSET
}

export interface Scored {
  key: string
  genome: Genome
  /** The closed-form yield, log10. */
  value: number
  /** The team passes the farm wave by the offline clear test. */
  clears: boolean
  /** objectiveOf the yield: what the search ranks by. */
  objective: number
  /** The yield is valid (isValidYield). */
  valid: boolean
  use: SynergyUse
}

export interface Scorer {
  /** The yield of a team (raw, log10), evaluated on first use. */
  score: (genome: Genome) => number
  /** The objective of a team: its yield, tiered by the clear test (objectiveOf). */
  objective: (genome: Genome) => number
  /** Everything kept of a team, evaluating it on first use. */
  scored: (genome: Genome) => Scored
  /** The synergy use of a team, evaluating it on first use. */
  use: (genome: Genome) => SynergyUse
  /** Formula evaluations made so far. */
  evaluations: () => number
  /** Milliseconds the evaluations took. */
  elapsedMs: () => number
  /** The k best distinct teams scored so far, best first (byValue). */
  top: (k: number) => Scored[]
}

/**
 * Best objective first; equal objectives by the higher yield, then by key, so the order never depends on the
 * order of scoring.
 */
export const byValue = (a: Pick<Scored, 'key' | 'objective' | 'value'>, b: Pick<Scored, 'key' | 'objective' | 'value'>): number =>
  b.objective - a.objective || b.value - a.value || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function useOf(active: ReadonlyArray<ActiveSynergy>, space: SearchSpace, records: Map<string, OwnedSynergy>): SynergyUse {
  const owned = space.slots.map(() => 0)
  const partners = new Set<string>()
  for (const entry of active) {
    owned[space.slots.indexOf(entry.ownerSlot)] += 1
    for (const heroId of records.get(entry.synergyId)?.memberHeroIds.slice(1) ?? []) partners.add(heroId)
  }
  return { owned, partners }
}

/** The closed-form yield of a team, with its clear test, and the synergies it activates. */
function evaluated(members: EvalMember[], goal: Goal, ctx: EvalContext): { standing: Standing; active: ActiveSynergy[] } {
  const result = teamResult(members, goal, ctx, { info: false })
  return { standing: result.yield, active: result.core.active }
}

/**
 * @param now the clock the evaluation times are read on (default performance.now)
 * The scorer throws a RangeError for a team over a cap of the space: the search never builds one.
 */
export function createScorer(goal: Goal, ctx: EvalContext, space: SearchSpace, now: () => number = () => performance.now()): Scorer {
  const records = new Map(ctx.gameData.ownedSynergies.map((record) => [record.id, record]))
  const seen = new Map<string, Scored>()
  let spent = 0
  const scored = (genome: Genome): Scored => {
    const key = genomeKey(genome)
    const known = seen.get(key)
    if (known) return known
    if (!withinCap(genome, space)) throw new RangeError(`a team over the copies a hero may hold reached the scorer: ${key}`)
    const started = now()
    const { standing, active } = evaluated(membersOf(genome, space), goal, ctx)
    spent += now() - started
    const entry = {
      key, genome, value: standing.valueLog10, clears: standing.clears, objective: objectiveOf(standing), valid: isValidYield(standing), use: useOf(active, space, records),
    }
    seen.set(key, entry)
    return entry
  }
  return {
    score: (genome) => scored(genome).value,
    objective: (genome) => scored(genome).objective,
    scored,
    use: (genome) => scored(genome).use,
    evaluations: () => seen.size,
    elapsedMs: () => spent,
    top: (k) => [...seen.values()].sort(byValue).slice(0, k),
  }
}
