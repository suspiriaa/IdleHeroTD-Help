// The moves of the local search, each a new team one step from the current one:
// - a hero change: one slot gets another hero (it keeps its style when the new hero's rank unlocks it,
//   else it takes the hero's best style for the goal; it keeps the slot's range setting, and its Skill
//   Support setting when the new hero has that setting);
// - a style change: one slot gets another style its hero's rank unlocks;
// - a Skill Support toggle: one hero that has the setting switches it;
// - a plant: an owner from the goal analysis's best heroes with one of its synergies, its partners on the
//   slots nearest to it, which brings in a synergy the team holds none of in one move;
// - a swap: two slots trade what stands on them, settings included.
// The range setting is never changed: a hero change keeps the slot's, a copy or a swap carries its own.
// Two hero changes build on the synergies the team activates (the scorer's SynergyUse): an owner copy
// puts another copy of a hero that owns active synergies (each owner copy activates them again) on a slot
// that takes no part in one, as near the owner as such a slot stands; a completion puts the partners a
// team hero's synergy lacks on the slots nearest to it (a partner counts only within the owner's reach).
// The other hero changes draw mostly from what the goal analysis ranked best, from the synergy partners
// of the team's heroes and from the team itself, and sometimes from the whole space, so every team of
// the space stays reachable.
// No move leaves a hero with more copies than capOf(space, hero) (the copy cap, or with ownedOnly the
// account's cards of it). A move draws its heroes freely; when it puts a hero on more slots than its cap
// allows, the same move hands the excess back before the team is scored
// (propose): one of that hero's earlier copies, drawn, gives way to a hero drawn as a hero change draws,
// among those with a copy left. So a move can move a copy and change a hero in one step, a path a walk of
// single legal changes reaches only through a worse team in between. Measured at fixed evaluation counts
// (neutral account, the three reference cases), dropping such moves instead lost up to 0.9 log10 on Lava
// gold at the 30 s depth and 1.2 on Snow dps. An empty slot (copies.ts) is filled by a hero change, never
// made by one.
import type { EvalContext, OwnedSynergy } from '../team-eval/types'
import { findMap } from '../team-view'
import { pick } from '../team-sim/rng'
import type { Rng } from '../team-sim/rng'
import { capOf, copyCounts, isEmpty, withinCap } from './copies'
import type { SynergyUse } from './scorer'
import { bestStyle } from './seeds'
import type { GoalAnalysis } from './seeds'
import { allows, geneKey } from './space'
import type { Gene, Genome, SearchSpace } from './space'

export interface MoveTables {
  space: SearchSpace
  /** The goal analysis's best heroes, which most hero changes draw from. */
  shortlist: string[]
  /** All styles ranked for the goal; most style changes draw from the first of them. */
  styles: string[]
  /** For each hero, the heroes of the space it shares an owned synergy with that its owner's rank unlocks. */
  partners: Map<string, string[]>
  /** For each hero, its owned synergies that its rank unlocks and whose heroes are all in the space. */
  owned: Map<string, OwnedSynergy[]>
  /** For each genome position, every other position by ground distance, nearest first. */
  nearest: number[][]
}

/** Shares of the move kinds: plain hero change, plant, owner copy, completion, Skill Support toggle, style change; the rest (0.25) are swaps. */
const HERO_SHARE = 0.15
export const PLANT_SHARE = 0.05
const OWNER_COPY_SHARE = 0.1
const COMPLETE_SHARE = 0.1
const TOGGLE_SHARE = 0.1
const STYLE_SHARE = 0.25
/** Shares of where a plain hero change draws its hero: the shortlist, a synergy partner, another slot, the rest anywhere. */
const SHORTLIST_SHARE = 0.3
const PARTNER_SHARE = 0.2
const COPY_SHARE = 0.35
/** Share of style changes that draw from the best styles. */
const TOP_STYLE_SHARE = 0.6
/** How many of the analysis's best heroes and styles the drawing favours. */
const SHORTLIST_SIZE = 10
const TOP_STYLES = 6
/** An owner copy goes to one of this many free slots nearest the owner. */
const NEAR_SLOTS = 3

function unlockedSynergies(ctx: EvalContext, space: SearchSpace): OwnedSynergy[] {
  const inSpace = new Set(space.heroes)
  return ctx.gameData.ownedSynergies.filter((synergy) => {
    const owner = ctx.account.heroes[synergy.ownerHeroId]
    return owner !== undefined && owner.rank >= synergy.requiredRank && synergy.memberHeroIds.every((heroId) => inSpace.has(heroId))
  })
}

/** The heroes each hero of the space shares an unlocked owned synergy with, in space order. */
function synergyPartners(synergies: ReadonlyArray<OwnedSynergy>, space: SearchSpace): Map<string, string[]> {
  const linked = new Map<string, Set<string>>(space.heroes.map((heroId) => [heroId, new Set<string>()]))
  for (const synergy of synergies) {
    for (const heroId of synergy.memberHeroIds) {
      for (const other of synergy.memberHeroIds) if (other !== heroId) linked.get(heroId)?.add(other)
    }
  }
  return new Map(space.heroes.map((heroId) => [heroId, space.heroes.filter((other) => linked.get(heroId)?.has(other))]))
}

function nearestOrder(ctx: EvalContext, space: SearchSpace): number[][] {
  const { placements } = findMap(ctx.mapData, ctx.mapIndex)
  const at = space.slots.map((slot) => {
    const placement = placements.find((entry) => entry.num === slot)
    if (!placement) throw new RangeError(`map ${ctx.mapIndex} has no placement slot ${slot}`)
    return placement.world
  })
  const distance = (a: number, b: number): number => Math.hypot(at[a].x - at[b].x, at[a].z - at[b].z)
  return at.map((_, from) => at.map((__, to) => to).filter((to) => to !== from).sort((a, b) => distance(from, a) - distance(from, b) || a - b))
}

export function moveTables(ctx: EvalContext, space: SearchSpace, analysis: GoalAnalysis): MoveTables {
  const synergies = unlockedSynergies(ctx, space)
  const owned = new Map(space.heroes.map((heroId) => [heroId, synergies.filter((synergy) => synergy.ownerHeroId === heroId)]))
  return {
    space, shortlist: analysis.heroes.slice(0, SHORTLIST_SIZE), styles: analysis.styles,
    partners: synergyPartners(synergies, space), owned, nearest: nearestOrder(ctx, space),
  }
}

const draw = <T>(rng: Rng, list: ReadonlyArray<T>): T => list[pick(rng, list.length)]

/** The genome with one slot changed. */
function replaced(genome: Genome, at: number, gene: Gene): Gene[] {
  return genome.map((current, index) => (index === at ? gene : current))
}

/**
 * A hero put on a slot: with the slot's style when the hero's rank unlocks it, else (and on an empty slot)
 * its best style; with the slot's range setting, and the slot's Skill Support setting when the hero has
 * that setting.
 */
const onSlot = (tables: MoveTables, heroId: string, slot: Gene): Gene => ({
  heroId,
  style: !isEmpty(slot) && allows(tables.space, heroId, slot.style) ? slot.style : bestStyle(tables.space, heroId, tables.styles),
  skillSupport: slot.skillSupport && tables.space.support.has(heroId),
  rangeSlider: slot.rangeSlider,
})

/** Positions that own no active synergy and hold no hero an active synergy names as partner. */
const freePositions = (genome: Genome, use: SynergyUse): number[] =>
  genome.flatMap((gene, at) => (use.owned[at] === 0 && !use.partners.has(gene.heroId) ? [at] : []))

/** The heroes of the team, empty slots left out. */
const heroesOf = (genome: Genome): Gene[] => genome.filter((gene) => !isEmpty(gene))

/** The gene a plain hero change puts on a slot. */
function drawGene(genome: Genome, at: number, tables: MoveTables, rng: Rng): Gene {
  const roll = rng()
  if (roll < SHORTLIST_SHARE) return onSlot(tables, draw(rng, tables.shortlist), genome[at])
  if (roll < SHORTLIST_SHARE + PARTNER_SHARE) {
    const partners = tables.partners.get(draw(rng, heroesOf(genome)).heroId) ?? []
    return onSlot(tables, partners.length > 0 ? draw(rng, partners) : draw(rng, tables.shortlist), genome[at])
  }
  if (roll < SHORTLIST_SHARE + PARTNER_SHARE + COPY_SHARE) return draw(rng, heroesOf(genome))
  return onSlot(tables, draw(rng, tables.space.heroes), genome[at])
}

function heroChange(genome: Genome, tables: MoveTables, rng: Rng): Gene[] | null {
  const at = pick(rng, genome.length)
  const gene = drawGene(genome, at, tables, rng)
  return geneKey(gene) === geneKey(genome[at]) ? null : replaced(genome, at, gene)
}

/** Another copy of an owner of active synergies (drawn by how many it owns) on a free slot near it. */
export function ownerCopy(genome: Genome, tables: MoveTables, rng: Rng, use: SynergyUse): Gene[] | null {
  const owners = genome.flatMap((_, at) => Array.from({ length: use.owned[at] }, () => at))
  if (owners.length === 0) return null
  const source = draw(rng, owners)
  const free = new Set(freePositions(genome, use))
  const near = tables.nearest[source].filter((at) => free.has(at)).slice(0, NEAR_SLOTS)
  const target = near.length > 0 ? draw(rng, near) : draw(rng, tables.nearest[source])
  return geneKey(genome[target]) === geneKey(genome[source]) ? null : replaced(genome, target, genome[source])
}

/** The partners a synergy of the hero at `at` lacks in the team, one entry per missing copy. */
function missingPartners(synergy: OwnedSynergy, genome: Genome, at: number): string[] {
  const present = new Map<string, number>()
  genome.forEach((gene, index) => { if (index !== at) present.set(gene.heroId, (present.get(gene.heroId) ?? 0) + 1) })
  return synergy.memberHeroIds.slice(1).filter((heroId) => {
    const left = present.get(heroId) ?? 0
    present.set(heroId, left - 1)
    return left <= 0
  })
}

/** The partners a synergy of the hero at `at` lacks, on the free slots nearest to it (then the others); null when it lacks none. */
function withPartners(genome: Genome, at: number, synergy: OwnedSynergy, tables: MoveTables, use: SynergyUse): Gene[] | null {
  const missing = missingPartners(synergy, genome, at)
  if (missing.length === 0) return null
  const free = new Set(freePositions(genome, use))
  const order = tables.nearest[at]
  const targets = [...order.filter((index) => free.has(index)), ...order.filter((index) => !free.has(index))]
  const next = [...genome]
  missing.slice(0, targets.length).forEach((heroId, index) => { next[targets[index]] = onSlot(tables, heroId, next[targets[index]]) })
  return next
}

/** The partners one of a team hero's synergies lacks, on the free slots nearest to it (then the others). */
export function completion(genome: Genome, tables: MoveTables, rng: Rng, use: SynergyUse): Gene[] | null {
  const at = pick(rng, genome.length)
  const synergies = tables.owned.get(genome[at].heroId) ?? []
  if (synergies.length === 0) return null
  return withPartners(genome, at, draw(rng, synergies), tables, use)
}

/**
 * A synergy the team does not hold: an owner from the shortlist, with one of its synergies, on a free slot
 * (a slot when none is free), its partners on the free slots nearest to it. It takes two or more slots
 * at once, which a walk of single changes reaches only through a worse team in between.
 */
export function plant(genome: Genome, tables: MoveTables, rng: Rng, use: SynergyUse): Gene[] | null {
  const owners = tables.shortlist.filter((heroId) => (tables.owned.get(heroId) ?? []).length > 0)
  if (owners.length === 0) return null
  const owner = draw(rng, owners)
  const free = freePositions(genome, use)
  const at = free.length > 0 ? draw(rng, free) : pick(rng, genome.length)
  const placed = replaced(genome, at, onSlot(tables, owner, genome[at]))
  return withPartners(placed, at, draw(rng, tables.owned.get(owner) ?? []), tables, use) ?? (geneKey(placed[at]) === geneKey(genome[at]) ? null : placed)
}

/** One hero that has the Skill Support setting switches it. */
export function supportToggle(genome: Genome, tables: MoveTables, rng: Rng): Gene[] | null {
  const open = genome.flatMap((gene, at) => (tables.space.support.has(gene.heroId) ? [at] : []))
  if (open.length === 0) return null
  const at = draw(rng, open)
  return replaced(genome, at, { ...genome[at], skillSupport: !genome[at].skillSupport })
}

function styleChange(genome: Genome, tables: MoveTables, rng: Rng): Gene[] | null {
  const at = pick(rng, genome.length)
  if (isEmpty(genome[at])) return null
  const { heroId, style: current } = genome[at]
  const unlocked = tables.space.styles.get(heroId) ?? []
  const preferred = tables.styles.filter((style) => unlocked.includes(style)).slice(0, TOP_STYLES)
  const style = draw(rng, rng() < TOP_STYLE_SHARE && preferred.length > 0 ? preferred : unlocked)
  return style === current ? null : replaced(genome, at, { ...genome[at], style })
}

function swap(genome: Genome, rng: Rng): Gene[] | null {
  if (genome.length < 2) return null
  const a = pick(rng, genome.length)
  const other = pick(rng, genome.length - 1)
  const b = other >= a ? other + 1 : other
  if (geneKey(genome[a]) === geneKey(genome[b])) return null
  return genome.map((gene, index) => (index === a ? genome[b] : index === b ? genome[a] : gene))
}

/**
 * The team a move left over a cap, brought back within it: while a hero holds more copies than its cap, one of
 * its copies that stood in the team before the move (drawn; any copy when none did) gives way to a hero drawn
 * from the shortlist, the partners of that hero or the whole space (the hero change's shares), among those
 * with a copy left. Null when no hero has a copy left.
 */
export function backWithinCap(next: Genome, before: Genome, tables: MoveTables, rng: Rng): Gene[] | null {
  const { space } = tables
  let team: Gene[] = [...next]
  for (let rounds = 0; rounds < team.length; rounds += 1) {
    const counts = copyCounts(team)
    const over = [...counts].find(([heroId, count]) => count > capOf(space, heroId))
    if (!over) return team
    const [heroId] = over
    const earlier = team.flatMap((gene, at) => (gene.heroId === heroId && before[at]?.heroId === heroId ? [at] : []))
    const at = draw(rng, earlier.length > 0 ? earlier : team.flatMap((gene, index) => (gene.heroId === heroId ? [index] : [])))
    const room = (candidate: string): boolean => candidate !== heroId && (counts.get(candidate) ?? 0) < capOf(space, candidate)
    const roll = rng()
    const pool = roll < SHORTLIST_SHARE ? tables.shortlist : roll < SHORTLIST_SHARE + PARTNER_SHARE ? tables.partners.get(heroId) ?? [] : tables.space.heroes
    const fitting = pool.filter(room)
    const list = fitting.length > 0 ? fitting : tables.space.heroes.filter(room)
    if (list.length === 0) return null
    team = replaced(team, at, onSlot(tables, draw(rng, list), team[at]))
  }
  return withinCap(team, space) ? team : null
}

/** One move from the genome, brought back within the caps, or null when the drawn move would leave the team as it is. */
export function propose(genome: Genome, tables: MoveTables, rng: Rng, use: SynergyUse, plantShare: number = PLANT_SHARE): Gene[] | null {
  const next = drawMove(genome, tables, rng, use, plantShare)
  if (next === null) return null
  return withinCap(next, tables.space) ? next : backWithinCap(next, genome, tables, rng)
}

function drawMove(genome: Genome, tables: MoveTables, rng: Rng, use: SynergyUse, plantShare: number): Gene[] | null {
  const roll = rng()
  let edge = HERO_SHARE + PLANT_SHARE - plantShare
  if (roll < edge) return heroChange(genome, tables, rng)
  if (roll < (edge += plantShare)) return plant(genome, tables, rng, use)
  if (roll < (edge += OWNER_COPY_SHARE)) return ownerCopy(genome, tables, rng, use)
  if (roll < (edge += COMPLETE_SHARE)) return completion(genome, tables, rng, use)
  if (roll < (edge += TOGGLE_SHARE)) return supportToggle(genome, tables, rng)
  if (roll < edge + STYLE_SHARE) return styleChange(genome, tables, rng)
  return swap(genome, rng)
}
