// The search space of a map: on each placement slot of the map one hero with its combat style, its Skill
// Support setting and its range setting (the evaluator's EvalMember skillSupport and rangeSlider). The
// heroes are those of the game data that the account has (with ownedOnly, only those of rank above 0 of
// which it holds a card); a hero's styles are those its rank unlocks (game-data combatStyleUnlockRanks), so
// no team of the search carries a style the game would replace. Skill Support is open to the heroes that
// have a skill in the evaluator's skill tables: the setting keeps a hero casting its skill while its attacks
// deal 0, and the game's targeting panel offers it on whichever hero it shows (da::clickedExtrasButton, setting 2), which
// today is every hero, each having a skill. A team holds at most capOf(space, hero) copies of a hero
// (copies.ts): the copy cap, or with ownedOnly the account's cards of the hero when fewer; a slot stands
// empty only when no hero the team may use has a copy left.
import type { HeroState, TeamMember } from '../team-account/types'
import { copyCap } from '../team-eval/copies'
import { tablesOf } from '../team-eval/tables'
import { fallbackStyle, FULL_RANGE } from '../team-eval/team'
import type { EvalContext, EvalMember } from '../team-eval/types'
import { capOf, emptyGene, isEmpty } from './copies'

export { capOf, FULL_RANGE }

/** What stands on one placement slot. */
export interface Gene {
  heroId: string
  style: string
  skillSupport: boolean
  /** The range setting, 0 to 1. */
  rangeSlider: number
}

/** A team of the space: genome[i] stands on the space's slots[i]. */
export type Genome = ReadonlyArray<Gene>

export interface SearchSpace {
  /** The map's placement slots, ascending. */
  slots: number[]
  /** The heroes a team may use, in game-data order. */
  heroes: string[]
  /** The styles each hero's rank unlocks, by enum value. */
  styles: Map<string, string[]>
  /** The heroes of the space that have the Skill Support setting. */
  support: Set<string>
  /** The style a locked style falls back to in the game (enum value 0). */
  fallback: string
  /**
   * The game's copy cap (aggregation.json activation.copyCap), the highest entry `caps` can hold. Nothing
   * decides by it alone: a hero's own limit is capOf(space, hero), which counts the account's cards.
   */
  cap: number
  /**
   * By hero of the space, the copies of it a team may hold (read with capOf): the cap, or with ownedOnly the
   * cards the account holds of the hero when fewer (activation.copyCap.cards).
   */
  caps: ReadonlyMap<string, number>
}

function mapSlots(ctx: EvalContext): number[] {
  const map = ctx.mapData.maps.find((entry) => entry.index === ctx.mapIndex)
  if (!map) throw new RangeError(`map-data has no map ${ctx.mapIndex}`)
  const slots = map.placements.map((placement) => placement.num).sort((a, b) => a - b)
  if (slots.length === 0) throw new RangeError(`map ${ctx.mapIndex} has no placement slot`)
  return slots
}

/** Style names by enum value, each with its unlock rank from the game data. */
function unlockTable(ctx: EvalContext): Array<{ style: string; rank: number }> {
  const tables = tablesOf(ctx.models)
  return Object.entries(tables.styles.styles)
    .sort((a, b) => a[1].enumValue - b[1].enumValue)
    .map(([style]) => {
      const rank = ctx.gameData.combatStyleUnlockRanks[style]
      if (rank === undefined) throw new Error(`game-data has no unlock rank for the style ${style}`)
      return { style, rank }
    })
}

/**
 * The cards the account holds of a hero.
 * @throws RangeError when the hero's state carries no whole card count from 0
 */
export function heldCards(state: Pick<HeroState, 'heroId' | 'cards'>): number {
  if (!Number.isInteger(state.cards) || state.cards < 0) throw new RangeError(`the account holds no card count of ${state.heroId}`)
  return state.cards
}

/**
 * The heroes a team may use: those of the game data the account has, with ownedOnly only those of rank
 * above 0 of which it holds a card.
 * @throws RangeError with ownedOnly, for an account hero without a card count
 */
export function spaceHeroes(ctx: EvalContext, ownedOnly: boolean): string[] {
  return ctx.gameData.heroes
    .map((hero) => hero.id)
    .filter((heroId) => {
      const state = ctx.account.heroes[heroId]
      return state !== undefined && (!ownedOnly || (state.rank > 0 && heldCards(state) > 0))
    })
}

/**
 * The space of the context's map and account.
 * @throws RangeError for a map without slots, or an account without a usable hero
 */
export function buildSpace(ctx: EvalContext, ownedOnly: boolean): SearchSpace {
  const unlocks = unlockTable(ctx)
  const heroes = spaceHeroes(ctx, ownedOnly)
  if (heroes.length === 0) throw new RangeError(ownedOnly ? 'the account owns no hero' : 'the account has no hero of the game data')
  const styles = new Map(heroes.map((heroId) => {
    const rank = ctx.account.heroes[heroId].rank
    return [heroId, unlocks.filter((entry) => entry.rank <= rank).map((entry) => entry.style)]
  }))
  const tables = tablesOf(ctx.models)
  const support = new Set(heroes.filter((heroId) => tables.skills.has(heroId)))
  const cap = copyCap(tables)
  const caps = new Map(heroes.map((heroId) => [heroId, ownedOnly ? Math.min(cap, heldCards(ctx.account.heroes[heroId])) : cap]))
  return { slots: mapSlots(ctx), heroes, styles, support, fallback: fallbackStyle(tables), cap, caps }
}

/** True when the hero is in the space and its rank unlocks the style. */
export const allows = (space: SearchSpace, heroId: string, style: string): boolean => space.styles.get(heroId)?.includes(style) ?? false

/** The style a hero gets for a wanted style: the wanted one when unlocked, else the fallback. */
export const styleFor = (space: SearchSpace, heroId: string, style: string): string => (allows(space, heroId, style) ? style : space.fallback)

/** The key of an empty slot: it sorts after every hero, so a tie between teams never favours one with an empty slot. */
const EMPTY_KEY = '~'

export const geneKey = (gene: Gene): string =>
  (isEmpty(gene) ? EMPTY_KEY : `${gene.heroId}/${gene.style}/${gene.skillSupport ? 'support' : 'attack'}/${gene.rangeSlider}`)

/** A text key of a genome; two genomes are the same team exactly when their keys are equal. */
export const genomeKey = (genome: Genome): string => genome.map(geneKey).join(',')

/** The team members of a genome, in slot order, with both settings given; an empty slot gives none. */
export const membersOf = (genome: Genome, space: SearchSpace): EvalMember[] =>
  genome.flatMap((gene, at) => (isEmpty(gene) ? [] : [{ heroId: gene.heroId, style: gene.style, slot: space.slots[at], skillSupport: gene.skillSupport, rangeSlider: gene.rangeSlider }]))

/** The key of a team given as members: the key of its genome when every slot of the space holds one member. */
export function membersKey(members: ReadonlyArray<EvalMember>): string {
  return [...members].sort((a, b) => a.slot - b.slot)
    .map((member) => `${member.slot}:${geneKey({ heroId: member.heroId, style: member.style, skillSupport: member.skillSupport ?? false, rangeSlider: member.rangeSlider ?? FULL_RANGE })}`)
    .join(',')
}

/** A hero with a style, attacking at the full range. */
export const plainGene = (heroId: string, style: string): Gene => ({ heroId, style, skillSupport: false, rangeSlider: FULL_RANGE })

/** The genes a team holds, the one it holds most often first (ties by slot order), then the extra genes it does not hold. */
function candidates(genes: ReadonlyArray<Gene | null>, extra: ReadonlyArray<Gene>): Gene[] {
  const held = new Map<string, { gene: Gene; count: number; first: number }>()
  genes.forEach((gene, at) => {
    if (!gene || isEmpty(gene)) return
    const known = held.get(geneKey(gene))
    if (known) known.count += 1
    else held.set(geneKey(gene), { gene, count: 1, first: at })
  })
  const own = [...held.values()].sort((a, b) => b.count - a.count || a.first - b.first).map((entry) => entry.gene)
  return [...own, ...extra.filter((gene) => !held.has(geneKey(gene)))]
}

/**
 * A team on the space within its caps, from a gene for each slot (null for a slot without one). In slot
 * order, the first capOf(space, hero) genes of a hero stay and its further genes are dropped; every slot
 * left without a gene then takes, in slot order, the first candidate that still has a copy left: the genes
 * the team holds, the one it holds most often first (ties by slot order), then the extra genes. A slot no
 * candidate fits stays empty. The same genes always give the same team.
 */
export function completeGenome(genes: ReadonlyArray<Gene | null>, space: SearchSpace, extra: ReadonlyArray<Gene>): Gene[] {
  const counts = new Map<string, number>()
  const hasRoom = (heroId: string): boolean => (counts.get(heroId) ?? 0) < capOf(space, heroId)
  const kept = genes.map((gene) => {
    if (!gene || isEmpty(gene) || !hasRoom(gene.heroId)) return null
    counts.set(gene.heroId, (counts.get(gene.heroId) ?? 0) + 1)
    return gene
  })
  const pool = candidates(genes, extra)
  return kept.map((gene) => {
    if (gene) return gene
    const fill = pool.find((candidate) => hasRoom(candidate.heroId))
    if (!fill) return emptyGene(space)
    counts.set(fill.heroId, (counts.get(fill.heroId) ?? 0) + 1)
    return fill
  })
}

/** The heroes of the space in order, each attacking with the fallback style: what a team fills with last. */
export const spaceFill = (space: SearchSpace): Gene[] => space.heroes.map((heroId) => plainGene(heroId, space.fallback))

/** A member on the space: its style, or the fallback when locked; its settings, Skill Support only where the hero has it. */
function geneOf(member: TeamMember & Pick<EvalMember, 'skillSupport' | 'rangeSlider'>, space: SearchSpace): Gene {
  return {
    heroId: member.heroId,
    style: styleFor(space, member.heroId, member.style),
    skillSupport: (member.skillSupport ?? false) && space.support.has(member.heroId),
    rangeSlider: member.rangeSlider ?? FULL_RANGE,
  }
}

/**
 * A team on the space, within the cap (completeGenome of slotGenes). A member on a slot the map lacks, or on
 * a slot taken by an earlier member, is left out; a locked style becomes the fallback; a hero outside the
 * space, an empty slot and a copy past the cap take the gene the kept members hold most often that has a copy
 * left, then the extra genes (by default the heroes of the space in order, with the fallback style). Each member keeps
 * its Skill Support and range settings; its level is not kept: every team of the space has the account's levels.
 */
export function toGenome(members: ReadonlyArray<EvalMember>, space: SearchSpace, extra: ReadonlyArray<Gene> = spaceFill(space)): Gene[] {
  return completeGenome(slotGenes(members, space), space, extra)
}

/**
 * The gene each slot of the space takes from the members, null where the members give none: a slot no
 * member stands on (or one taken by an earlier member), a hero outside the space, or a copy past the hero's
 * cap in slot order. completeGenome fills the nulls.
 */
export function slotGenes(members: ReadonlyArray<EvalMember>, space: SearchSpace): Array<Gene | null> {
  const bySlot = new Map<number, EvalMember>()
  for (const member of members) if (space.slots.includes(member.slot) && !bySlot.has(member.slot)) bySlot.set(member.slot, member)
  const counts = new Map<string, number>()
  return space.slots.map((slot) => {
    const member = bySlot.get(slot)
    if (!member || !space.styles.has(member.heroId) || (counts.get(member.heroId) ?? 0) >= capOf(space, member.heroId)) return null
    counts.set(member.heroId, (counts.get(member.heroId) ?? 0) + 1)
    return geneOf(member, space)
  })
}
