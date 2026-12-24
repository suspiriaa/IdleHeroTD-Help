// A team resolved against the data: each member's hero record and account state, the combat style in
// effect (styles.json unlockRule), the level its milestones count against and the ground position of
// its placement slot (src/data/map-data.json). The level is the member's own (a saved preset stores
// one per hero), else the account's level for the hero, which the account layer already resolves
// (the hero's run level when it is active, otherwise the account's runLevel).
import { levelDpsAt, levelDpsFromLog10 } from './level-dps'
import type { LevelDps } from './level-dps'
import type { EvalContext, EvalMember, EvalTeam, GroundPosition, Instance } from './types'
import type { HeroState } from '../team-account/types'
import { styleSpec, tablesOf } from './tables'
import type { TableIndex } from './tables'

/** The range setting (cp.rangeSlider) of a member that gives none: the full range. */
export const FULL_RANGE = 1

/**
 * The members of a team in placement slot order (goals.json killRules.killShare.memberOrder, a model
 * choice): the evaluator and the simulation take a team in this order whatever order it is given in, so
 * the race's and the frames' same-instant events resolve the same way for every order of the same team.
 */
export const bySlot = <T extends { slot: number }>(team: ReadonlyArray<T>): T[] => [...team].sort((a, b) => a.slot - b.slot)

/** The style a style falls back to below its unlock rank: the one with enum value 0 (cq::bob). */
export function fallbackStyle(tables: TableIndex): string {
  const entry = Object.entries(tables.styles.styles).find(([, spec]) => spec.enumValue === 0)
  if (!entry) throw new Error('styles.json has no style with enum value 0')
  return entry[0]
}

function effectiveStyle(style: string, rank: number, ctx: EvalContext, tables: TableIndex): string {
  styleSpec(tables, style)
  const unlockRank = ctx.gameData.combatStyleUnlockRanks[style]
  if (unlockRank === undefined) throw new Error(`game-data has no unlock rank for the style ${style}`)
  return rank >= unlockRank ? style : fallbackStyle(tables)
}

/** The X/Z position of a placement slot of the map. */
export function slotPosition(ctx: EvalContext, slot: number): GroundPosition {
  const map = ctx.mapData.maps.find((entry) => entry.index === ctx.mapIndex)
  if (!map) throw new RangeError(`map-data has no map ${ctx.mapIndex}`)
  const placement = map.placements.find((entry) => entry.num === slot)
  if (!placement) throw new RangeError(`map ${ctx.mapIndex} has no placement slot ${slot}`)
  return { x: placement.world.x, z: placement.world.z }
}

/**
 * The level damage of an instance: the member's own value; else the account's saved value for the hero
 * when the instance is at the saved level; else the level damage of its level.
 */
function levelDpsOf(member: EvalMember, state: HeroState, level: number, tables: TableIndex): LevelDps {
  if (member.levelDpsLog10 !== undefined) return levelDpsFromLog10(member.levelDpsLog10)
  if (state.levelDpsLog10 !== undefined && level === state.level) return levelDpsFromLog10(state.levelDpsLog10)
  return levelDpsAt(level, tables.levelDps)
}

function checkSlots(team: EvalTeam): void {
  const seen = new Set<number>()
  for (const member of team) {
    if (seen.has(member.slot)) throw new RangeError(`two heroes on placement slot ${member.slot}`)
    seen.add(member.slot)
  }
}

/**
 * The instances of a team in team order (teamResult, evaluateTeam and the simulation's world hand it the
 * members in slot order, bySlot). Throws for a hero, style or slot the data lacks, and for two
 * heroes on one slot.
 */
export function resolveTeam(team: EvalTeam, ctx: EvalContext): Instance[] {
  checkSlots(team)
  const tables = tablesOf(ctx.models)
  return team.map((member, index) => {
    const hero = ctx.gameData.heroes.find((entry) => entry.id === member.heroId)
    if (!hero) throw new RangeError(`game-data has no hero ${member.heroId}`)
    const state = ctx.account.heroes[member.heroId]
    if (!state) throw new RangeError(`the account has no hero ${member.heroId}`)
    const level = member.level ?? state.level
    return {
      index,
      slot: member.slot,
      heroId: member.heroId,
      hero,
      state,
      requestedStyle: member.style,
      style: effectiveStyle(member.style, state.rank, ctx, tables),
      level,
      position: slotPosition(ctx, member.slot),
      rangeSlider: member.rangeSlider ?? FULL_RANGE,
      skillSupport: member.skillSupport ?? false,
      levelDps: levelDpsOf(member, state, level, tables),
    }
  })
}

/** An attribute level of the instance's hero type (hero-attributes.json name); 0 when absent. */
export const attributeLevel = (inst: Instance, attribute: string): number => inst.state.attributes[attribute] ?? 0
