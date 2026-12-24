// Checks of a search request: a worker receives it from another thread, so every field is checked
// before the search starts, with a message that names the field. A preset the context cannot read does
// not stop the search: it is left out and marked with the problem (presetProblems); a prior team the
// context cannot read (priorProblems) is left out.
import { copyCap } from '../team-eval/copies'
import { tablesOf } from '../team-eval/tables'
import type { EvalContext, EvalMember, Goal } from '../team-eval/types'
import { heldCards } from './space'
import type { PresetProblem, SearchRequest } from './types'

const GOALS: ReadonlyArray<Goal> = ['dps', 'gold', 'energy', 'exp']

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)

function checkPresetList(req: SearchRequest): void {
  if (req.extraSeeds !== undefined && !Array.isArray(req.extraSeeds)) throw new TypeError('extraSeeds must be a list of teams')
  const labels = req.extraSeedLabels
  if (labels !== undefined && (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string'))) {
    throw new TypeError('extraSeedLabels must be a list of names')
  }
  if (req.priorSeeds !== undefined && !Array.isArray(req.priorSeeds)) throw new TypeError('priorSeeds must be a list of teams')
  const flags = req.extraSeedOtherTargeting
  if (flags !== undefined && (!Array.isArray(flags) || flags.some((flag) => typeof flag !== 'boolean'))) {
    throw new TypeError('extraSeedOtherTargeting must be a list of true or false')
  }
}

/**
 * @throws TypeError or RangeError naming the first field of the request that is not valid
 */
export function checkRequest(req: SearchRequest, ctx: EvalContext): void {
  if (req === null || typeof req !== 'object') throw new TypeError('the search request is not an object')
  if (!GOALS.includes(req.goal)) throw new RangeError(`goal must be one of ${GOALS.join(', ')} (got ${String(req.goal)})`)
  if (!isWhole(req.mapIndex) || req.mapIndex !== ctx.mapIndex) {
    throw new RangeError(`mapIndex ${String(req.mapIndex)} is not the map of the context (${ctx.mapIndex})`)
  }
  if (!isWhole(req.seed)) throw new RangeError(`seed must be a whole number (got ${String(req.seed)})`)
  if (typeof req.timeBudgetMs !== 'number' || !(req.timeBudgetMs > 0) || !Number.isFinite(req.timeBudgetMs)) {
    throw new RangeError(`timeBudgetMs must be a positive number (got ${String(req.timeBudgetMs)})`)
  }
  if (req.maxEvaluations !== undefined && (!isWhole(req.maxEvaluations) || req.maxEvaluations < 1)) {
    throw new RangeError(`maxEvaluations must be a whole number from 1 (got ${String(req.maxEvaluations)})`)
  }
  if (typeof req.ownedOnly !== 'boolean') throw new TypeError('ownedOnly must be true or false')
  checkPresetList(req)
}

export interface PresetIssue {
  reason: PresetProblem
  member: number | null
}

/** What the context can read: its heroes, the styles of the tables and the map's slots. */
interface Known {
  heroes: Set<string>
  styles: Set<string>
  slots: Set<number>
  /** Heroes with a skill in the skill tables: those that have the Skill Support setting. */
  support: Set<string>
  /** The most copies of one hero a team may hold (aggregation.json activation.copyCap). */
  cap: number
  /** With ownedOnly, the cards the account holds of each of its heroes (activation.copyCap.cards); null without. */
  cards: Map<string, number> | null
}

function knownOf(ctx: EvalContext, ownedOnly: boolean): Known {
  const map = ctx.mapData.maps.find((entry) => entry.index === ctx.mapIndex)
  const heroes = ctx.gameData.heroes.map((hero) => hero.id).filter((heroId) => ctx.account.heroes[heroId] !== undefined)
  return {
    heroes: new Set(heroes),
    styles: new Set(Object.keys(tablesOf(ctx.models).styles.styles)),
    slots: new Set(map?.placements.map((placement) => placement.num) ?? []),
    support: new Set(tablesOf(ctx.models).skills.keys()),
    cap: copyCap(tablesOf(ctx.models)),
    cards: ownedOnly ? new Map(heroes.map((heroId) => [heroId, heldCards(ctx.account.heroes[heroId])])) : null,
  }
}

/** The problem of a member that is the `count`th copy of its hero: past the copy cap first, then past the account's cards. */
function copyProblem(heroId: string, count: number, known: Known): PresetProblem | null {
  if (count > known.cap) return 'tooManyCopies'
  if (known.cards && count > (known.cards.get(heroId) ?? 0)) return 'overCards'
  return null
}

const isRange = (value: unknown): boolean => value === undefined || (typeof value === 'number' && value >= 0 && value <= 1)

function hasShape(member: unknown): member is EvalMember {
  if (member === null || typeof member !== 'object') return false
  const { heroId, style, slot, skillSupport, rangeSlider } = member as Record<string, unknown>
  return typeof heroId === 'string' && typeof style === 'string' && isWhole(slot) && (skillSupport === undefined || typeof skillSupport === 'boolean') && isRange(rangeSlider)
}

/** The first problem of one member, or null. */
function memberProblem(member: unknown, known: Known, taken: Set<number>): PresetProblem | null {
  if (!hasShape(member)) return 'memberShape'
  if (!known.heroes.has(member.heroId)) return 'unknownHero'
  // The evaluator cannot read a hero without a skill in its tables: with Skill Support set, that is a
  // setting out of range (as a range above 1 is); without it, a hero the evaluator does not know.
  if (!known.support.has(member.heroId)) return member.skillSupport === true ? 'memberShape' : 'unknownHero'
  if (!known.styles.has(member.style)) return 'unknownStyle'
  if (!known.slots.has(member.slot)) return 'slotOffMap'
  if (taken.has(member.slot)) return 'duplicateSlot'
  taken.add(member.slot)
  return null
}

/**
 * For every preset, its first problem in member order, or null for a preset the context can read. A
 * member that is one copy more of a hero than the cap is tooManyCopies: the game cannot build that team.
 * With ownedOnly, a member that is one copy more of a hero than the account holds its cards is overCards:
 * the search keeps every team within the cards, so such a preset would not be compared on equal terms.
 * The game never saves one (cards only grow, and a preset stores a placed team), so it marks a save that
 * does not add up rather than a choice of the player.
 */
export function presetProblems(req: SearchRequest, ctx: EvalContext): Array<PresetIssue | null> {
  return teamProblems(req.extraSeeds ?? [], req.ownedOnly, ctx)
}

/** For every prior team (the request's priorSeeds), its first problem as presetProblems gives it, or null. */
export function priorProblems(req: SearchRequest, ctx: EvalContext): Array<PresetIssue | null> {
  return teamProblems(req.priorSeeds ?? [], req.ownedOnly, ctx)
}

function teamProblems(teams: ReadonlyArray<unknown>, ownedOnly: boolean, ctx: EvalContext): Array<PresetIssue | null> {
  const known = knownOf(ctx, ownedOnly)
  return teams.map((preset: unknown) => {
    if (!Array.isArray(preset) || preset.length === 0) return { reason: 'notATeam', member: null }
    const taken = new Set<number>()
    const copies = new Map<string, number>()
    for (const [at, member] of preset.entries()) {
      const reason = memberProblem(member, known, taken)
      if (reason) return { reason, member: at }
      const { heroId } = member as EvalMember
      copies.set(heroId, (copies.get(heroId) ?? 0) + 1)
      const copyReason = copyProblem(heroId, copies.get(heroId) ?? 0, known)
      if (copyReason) return { reason: copyReason, member: at }
    }
    return null
  })
}
