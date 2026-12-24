// The copy caps of the search space (space.caps): a team of the space holds at most capOf(space, hero)
// copies of a hero. That is the copy cap (aggregation.json activation.copyCap), the most the game lets a
// player build, or with the account's own heroes (ownedOnly) the cards the account holds of the hero when
// fewer (activation.copyCap.cards). A slot may also stand empty, as in the game, when no hero the team may
// use has a copy left (an account that owns fewer heroes than the slots need). The counts the moves and the
// scorer check the caps with.
import { FULL_RANGE } from '../team-eval/team'
import type { Gene, Genome, SearchSpace } from './space'

/** The hero id of an empty slot. */
export const NO_HERO = ''

export const isEmpty = (gene: Pick<Gene, 'heroId'>): boolean => gene.heroId === NO_HERO

/** A slot with no hero: it adds nothing to the team (membersOf leaves it out). */
export const emptyGene = (space: Pick<SearchSpace, 'fallback'>): Gene => ({ heroId: NO_HERO, style: space.fallback, skillSupport: false, rangeSlider: FULL_RANGE })

/** The copies of a hero a team of the space may hold; 0 for a hero outside the space. */
export const capOf = (space: Pick<SearchSpace, 'caps'>, heroId: string): number => space.caps.get(heroId) ?? 0

/** The copies of each hero a team holds; empty slots are not counted. */
export function copyCounts(genome: ReadonlyArray<Pick<Gene, 'heroId'> | null>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const gene of genome) if (gene && !isEmpty(gene)) counts.set(gene.heroId, (counts.get(gene.heroId) ?? 0) + 1)
  return counts
}

/** True when no hero of the team has more copies than the space allows it. */
export const withinCap = (genome: Genome, space: Pick<SearchSpace, 'caps'>): boolean =>
  [...copyCounts(genome)].every(([heroId, count]) => count <= capOf(space, heroId))
