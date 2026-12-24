// The starting points of the search, each put on the search space (space.ts toGenome):
// - the old engine's pick (team-builder.ts selectBestRecommendation), placed by the placement engine as
//   the result screen places it;
// - the game's own example teams of the map (analysis/game-recommended-teams.json), as the game sets
//   them: its Skill Support and range settings kept;
// - the player's presets (the request's extraSeeds);
// - the teams an earlier answer found (the request's priorSeeds);
// - goal cores: the heroes whose skill touches the goal (the skill tables' `applies` goal), with the
//   styles the evaluator scores highest for the goal; when no other start and neither of those cores passes
//   the farm wave, the cores are built from the heroes the goal analysis ranks best instead (there, by the
//   clear test's margin: the heroes that come closest to clearing).
// Every start is a team within the space's caps: a start that holds more copies of a hero than capOf(space,
// hero) keeps the first ones in slot order and fills the other slots (space.ts completeGenome), the same way
// every time.
// The positions a base start's own members left open (an empty slot of a game team, a copy past the cap)
// are filled again after the goal analysis, one at a time, with the best of a few heroes the analysis ranks
// first in its first styles (walkStarts).
// The goal analysis ranks every style and every hero by the evaluator's own numbers (the search's
// objective, scorer.ts: the yield of a team that clears the farm wave; below every such team, the clear
// test's margin of one that does not): a style by the best base team with that style on every hero its
// rank unlocks it for; a hero by a team of as many copies of it as its cap allows spread over the slots, the
// other slots empty, and, for the first EXTRAPOLATED_HEROES of those, by that team's objective plus its gain
// from the last copy carried to every slot (heroValue).
import recommendedTeams from '../../../analysis/game-recommended-teams.json'
import { selectBestRecommendation } from '../team-builder'
import { LOG10_ZERO } from '../team-eval/log10'
import { tablesOf } from '../team-eval/tables'
import type { EvalContext, EvalMember, Goal } from '../team-eval/types'
import { findMap, placeBuild } from '../team-view'
import type { Scored, Scorer } from './scorer'
import { capOf, emptyGene } from './copies'
import { allows, completeGenome, genomeKey, plainGene, slotGenes, spaceFill, toGenome } from './space'
import type { Gene, Genome, SearchSpace } from './space'
import type { SearchRequest, StartSource } from './types'

export interface Start {
  label: string
  source: StartSource
  genome: Genome
  /** Positions the source's own members left without a gene (filled by completeGenome; walkStarts fills them again). */
  open?: number[]
}

/** A start from members: their genes within the cap, the rest filled (completeGenome), and which positions were filled. */
function startOf(label: string, source: StartSource, members: ReadonlyArray<EvalMember>, space: SearchSpace): Start {
  const genes = slotGenes(members, space)
  return { label, source, genome: completeGenome(genes, space, spaceFill(space)), open: genes.flatMap((gene, at) => (gene ? [] : [at])) }
}

interface ExampleTeam {
  key: string
  map: string
  placements: Array<{ placement: number; heroId: string; style: string; target: string; rangeSlider: number }>
}

/** The goal names of the skill tables (skills.json goals): the evaluator's `dps` is their `damage`. */
const SKILL_GOAL: Record<Goal, string> = { dps: 'damage', gold: 'gold', energy: 'energy', exp: 'exp' }
/** The target of an example team's hero set to Skill Support (extract-recommended-teams.py, targetSkillSupport). */
const SUPPORT_TARGET = 'support'
/** Heroes of the mixed goal core, taken round-robin over the slots. */
const MIXED_CORE_HEROES = 3

/** The old engine's pick at the highest rank of the space's heroes and the account's run level. */
function oldEngineStart(goal: Goal, ctx: EvalContext, space: SearchSpace): Start[] {
  const rank = Math.max(...space.heroes.map((heroId) => ctx.account.heroes[heroId].rank))
  const recommendation = selectBestRecommendation(ctx.gameData, rank, goal, ctx.account.runLevel, rank)
  if (!recommendation) return []
  const build = recommendation.recommendationPack.recommendation
  const styleOf = new Map(build.presetEntries.map((entry) => [entry.heroId, entry.combatStyle ?? space.fallback]))
  const members = placeBuild(build, ctx.gameData, ctx.mapData, ctx.mapIndex, goal)
    .map((hero) => ({ heroId: hero.heroId, slot: hero.num, style: styleOf.get(hero.heroId) ?? space.fallback }))
  return [startOf('old-engine', 'oldEngine', members, space)]
}

/** The game's example teams of the map, as the game sets them (a `support` target is Skill Support). */
function gameStarts(ctx: EvalContext, space: SearchSpace): Start[] {
  const { key } = findMap(ctx.mapData, ctx.mapIndex)
  return (recommendedTeams.teams as ExampleTeam[])
    .filter((team) => team.map === key)
    .map((team) => startOf(`game:${team.key}`, 'game', team.placements.map((place) => ({
      heroId: place.heroId, slot: place.placement, style: place.style, skillSupport: place.target === SUPPORT_TARGET, rangeSlider: place.rangeSlider,
    })), space))
}

/** The label of an extra seed: the request's name for it, else `extra-<n>`. */
export const extraLabel = (req: SearchRequest, at: number): string => req.extraSeedLabels?.[at] ?? `extra-${at + 1}`

/** The presets the context can read (`readable[at]`), each a start. */
function extraStarts(req: SearchRequest, space: SearchSpace, readable: ReadonlyArray<boolean>): Start[] {
  return (req.extraSeeds ?? []).flatMap((members, at) => (readable[at] ? [startOf(extraLabel(req, at), 'extra', members, space)] : []))
}

/** The prior teams the context can read (`readable[at]`), each a start labelled `prior-<n>`. */
function priorStarts(req: SearchRequest, space: SearchSpace, readable: ReadonlyArray<boolean>): Start[] {
  return (req.priorSeeds ?? []).flatMap((members, at) => (readable[at] ? [startOf(`prior-${at + 1}`, 'prior', members, space)] : []))
}

/**
 * The old engine's pick, the game's example teams of the map, and the presets and prior teams the context
 * can read (`readable`, `priorReadable`).
 */
export function baseStarts(
  req: SearchRequest, ctx: EvalContext, space: SearchSpace, readable: ReadonlyArray<boolean>, priorReadable: ReadonlyArray<boolean> = [],
): Start[] {
  return [...oldEngineStart(req.goal, ctx, space), ...gameStarts(ctx, space), ...extraStarts(req, space, readable), ...priorStarts(req, space, priorReadable)]
}

/** Styles and heroes ranked for the goal, best first; `skillHeroes` are the heroes whose skill touches the goal. */
export interface GoalAnalysis {
  styles: string[]
  heroes: string[]
  skillHeroes: string[]
}

/** True when an effect of the hero's skill (the main one or a further one) changes the goal. */
function skillTouches(heroId: string, goal: Goal, ctx: EvalContext): boolean {
  const applies = (ctx.models.skills as unknown as { applies: Record<string, { goal: string }> }).applies
  const goals = (ctx.models.skills as unknown as { goals: Record<string, string> }).goals
  if (!Object.hasOwn(goals, SKILL_GOAL[goal])) throw new Error(`skills.json has no goal ${SKILL_GOAL[goal]}`)
  const skill = tablesOf(ctx.models).skills.get(heroId)
  if (!skill) return false
  return [skill.effect, ...(skill.effect.also ?? [])].some((effect) => applies[effect.applies]?.goal === SKILL_GOAL[goal])
}

/** Sorts names by their score, best first; equal scores keep the given order. */
function ranked(names: string[], scoreOf: (name: string) => number): string[] {
  const scores = new Map(names.map((name) => [name, scoreOf(name)]))
  return [...names].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0))
}

/** The style of a hero from a ranked style list: the first its rank unlocks. */
export const bestStyle = (space: SearchSpace, heroId: string, styles: ReadonlyArray<string>): string =>
  styles.find((style) => allows(space, heroId, style)) ?? space.fallback

/** Every style on the base team (where a hero's rank unlocks it), then a team of copies of every hero. */
export function analyseGoal(goal: Goal, ctx: EvalContext, space: SearchSpace, scorer: Scorer, base: Genome): GoalAnalysis {
  const allStyles = [...new Set(space.heroes.flatMap((heroId) => space.styles.get(heroId) ?? []))]
  const enumOrder = Object.keys(tablesOf(ctx.models).styles.styles)
  allStyles.sort((a, b) => enumOrder.indexOf(a) - enumOrder.indexOf(b))
  const styles = ranked(allStyles, (style) => scorer.objective(base.map((gene) => (allows(space, gene.heroId, style) ? { ...gene, style } : gene))))
  const byCap = ranked(space.heroes, (heroId) => scorer.objective(copiesTeam(space, heroId, bestStyle(space, heroId, styles))))
  const top = byCap.slice(0, EXTRAPOLATED_HEROES)
  const heroes = [...ranked(top, (heroId) => heroValue(space, scorer, heroId, bestStyle(space, heroId, styles))), ...byCap.slice(EXTRAPOLATED_HEROES)]
  return { styles, heroes, skillHeroes: heroes.filter((heroId) => skillTouches(heroId, goal, ctx)) }
}

/**
 * Heroes of the goal analysis whose rank also weighs the gain of their last copy (heroValue); the others keep
 * the order of their cap team, after them. On the neutral account (Barren Desert exp, Lava gold, Snow dps)
 * this ranking shares 9 to 10 of its first ten heroes with a ranking by teams of copies on every slot, which
 * the cap does not allow, against 7 to 9 for the cap team alone. The last copy costs one more evaluation a
 * hero, which a search of 600 to 2000 evaluations (the 5 s depth) feels, so only the first heroes pay it. A
 * setting of the search, not a value of the game.
 */
const EXTRAPOLATED_HEROES = 20

/**
 * The gain of the last copy in the objective's own measure: the yield it adds when both teams clear the
 * farm wave and earn, the margin it adds when neither clears. Nothing across the clear test, from a nil
 * yield (LOG10_ZERO is no yield) or to or from a team with no valid yield.
 */
function lastCopyGain(full: Scored, fewer: Scored): number {
  if (!full.valid || !fewer.valid || full.clears !== fewer.clears) return 0
  if (full.clears && !(full.value > LOG10_ZERO && fewer.value > LOG10_ZERO)) return 0
  return full.objective - fewer.objective
}

/**
 * The value of a hero for the ranking: its cap team's objective plus the gain of the last copy (lastCopyGain),
 * times the slots the cap team leaves empty, as if each of them held one more copy. Every team scored is
 * within the hero's cap; a hero the account holds one card of ranks by its team of one.
 */
export function heroValue(space: SearchSpace, scorer: Pick<Scorer, 'scored'>, heroId: string, style: string): number {
  const copies = Math.min(capOf(space, heroId), space.slots.length)
  const full = scorer.scored(copiesTeam(space, heroId, style, copies))
  if (copies < 2) return full.objective
  return full.objective + (space.slots.length - copies) * lastCopyGain(full, scorer.scored(copiesTeam(space, heroId, style, copies - 1)))
}

/**
 * `count` copies of a hero (by default its cap, capOf; fewer on a map of fewer slots) spread evenly over the
 * slots in slot order (positions ⌊i × slots / copies⌋), the other slots empty: the same placement for every
 * hero, within its cap.
 */
export function copiesTeam(space: SearchSpace, heroId: string, style: string, count: number = capOf(space, heroId)): Gene[] {
  const copies = Math.min(count, space.slots.length)
  const on = new Set(Array.from({ length: copies }, (_, i) => Math.floor((i * space.slots.length) / copies)))
  return space.slots.map((_, at) => (on.has(at) ? plainGene(heroId, style) : emptyGene(space)))
}

/**
 * A team of copies of the first core hero (by default the best skill hero), and a round-robin of the first
 * three, each with its best style, both brought within the cap: the copies past it give way to the heroes
 * the analysis ranks best.
 */
export function goalStarts(space: SearchSpace, analysis: GoalAnalysis, coreHeroes: ReadonlyArray<string> = analysis.skillHeroes): Start[] {
  const core = coreHeroes.length > 0 ? coreHeroes : analysis.heroes
  const gene = (heroId: string): Gene => plainGene(heroId, bestStyle(space, heroId, analysis.styles))
  const fill = analysis.heroes.map(gene)
  const capped = (genes: Gene[]): Gene[] => completeGenome(genes, space, fill)
  const starts: Start[] = [{ label: 'goal-core', source: 'goal', genome: capped(space.slots.map(() => gene(core[0]))) }]
  const mixed = core.slice(0, MIXED_CORE_HEROES)
  if (mixed.length > 1) starts.push({ label: 'goal-mix', source: 'goal', genome: capped(space.slots.map((_, at) => gene(mixed[at % mixed.length]))) })
  return starts
}

/**
 * Heroes and styles tried on each open position of a base start: the first FILL_HEROES heroes of the
 * analysis with a copy left, each in its first FILL_STYLES styles its rank unlocks, at most 10 evaluations
 * an open position. A setting of the search, not a value of the game.
 */
const FILL_HEROES = 5
const FILL_STYLES = 2

/** The open positions of a start filled one at a time, in slot order, with the best candidate by the objective (the filled gene when none is better). */
function refilled(start: Start, analysis: GoalAnalysis, scorer: Scorer, space: SearchSpace): Start {
  let genome: Gene[] = [...start.genome]
  for (const at of start.open ?? []) {
    const counts = new Map<string, number>()
    for (const gene of genome) counts.set(gene.heroId, (counts.get(gene.heroId) ?? 0) + 1)
    const heroes = analysis.heroes.filter((heroId) => heroId === genome[at].heroId || (counts.get(heroId) ?? 0) < capOf(space, heroId)).slice(0, FILL_HEROES)
    let best = genome
    let bestValue = scorer.objective(genome)
    for (const heroId of heroes) {
      for (const style of analysis.styles.filter((name) => allows(space, heroId, name)).slice(0, FILL_STYLES)) {
        const next = genome.map((gene, index) => (index === at ? plainGene(heroId, style) : gene))
        const value = scorer.objective(next)
        if (value > bestValue) {
          best = next
          bestValue = value
        }
      }
    }
    genome = best
  }
  return { label: start.label, source: start.source, genome }
}

/**
 * The starts of the walk: the base starts with their open positions filled again for the goal, then the goal
 * cores. When none of them passes the farm wave, the objective of every start is the clear test's margin,
 * which the goal's skill heroes serve no better than others, and the cores are built from the heroes the
 * analysis ranks best instead. Measured near the wall (800 evaluations), Lava Dungeon gold at rank 3139 cleared in 19 of
 * 32 walks at wave 13600 (seeds 11-42), 31 of 32 at 13300 and 13 of 32 at 13800, against 13, 26 and 5 with
 * the skill-hero cores; Island Hideout energy at rank 1500 in 28 and 19 of 32 at waves 13300 and 13500,
 * against 27 and 17. Away from the wall a start passes, and the cores are the skill heroes'.
 */
export function walkStarts(base: ReadonlyArray<Start>, space: SearchSpace, analysis: GoalAnalysis, scorer: Scorer): Start[] {
  const starts = [...base.map((start) => refilled(start, analysis, scorer, space)), ...goalStarts(space, analysis)]
  if (starts.some((start) => scorer.scored(start.genome).clears)) return starts
  return [...starts.filter((start) => start.source !== 'goal'), ...goalStarts(space, analysis, analysis.heroes)]
}

/** The base team of the goal analysis: the best start by the objective, else the heroes of the space in order within the cap. */
export function analysisBase(starts: ReadonlyArray<Start>, scorer: Scorer, space: SearchSpace): Genome {
  let best: Genome = toGenome([], space)
  let bestValue = -Infinity
  for (const start of starts) {
    const value = scorer.objective(start.genome)
    if (value > bestValue) {
      best = start.genome
      bestValue = value
    }
  }
  return best
}

/** The starts in order of their objective, best first, one per distinct team. */
export function rankedStarts(starts: ReadonlyArray<Start>, scorer: Scorer): Genome[] {
  const byKey = new Map<string, Genome>()
  for (const start of starts) if (!byKey.has(genomeKey(start.genome))) byKey.set(genomeKey(start.genome), start.genome)
  return [...byKey.values()].sort((a, b) => scorer.objective(b) - scorer.objective(a))
}
