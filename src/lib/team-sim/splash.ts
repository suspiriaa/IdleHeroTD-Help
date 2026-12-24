// Splash in the wave simulation (skills.json liveBuffs splash, by::zt IL_0BC1-IL_127F). An attack's projectile adds up
// its splash share at the hit, in float32 and in the game's order: its own skill while its active time is above 0 (the
// paladin, the warlord), the templar buff it holds (a buff field of the world, written by the templar's cast and
// cleared with its window), its style (styles.json splashDamage) and the map perk (goals-maps.json, 0.01 per point).
// The templar and paladin masteries and the spell are left out (the block's notModelled). The setting and the radius
// are the world's: bt.settingsSplashDmg of the account (a new account has it on) and goals.json splash (cl::bms(3)).
import { accountFlag, perkReadAt, perkValue } from '../team-eval/account'
import type { CoreEvaluation } from '../team-eval/core'
import { valueRange } from '../team-eval/cooldown-buffs'
import { add32, f32, mul32 } from '../team-eval/f32'
import { goalsValue, styleSpec, tablesOf } from '../team-eval/tables'
import type { TeamKills } from '../team-eval/team-kills'
import type { EvalContext } from '../team-eval/types'
import type { SimState } from './state'

/** The parts of skills.json liveBuffs splash the simulation reads. */
interface SplashTable {
  setting: { loads: string }
  self: { applies: string; heroes: Array<{ hero: string }> }
  templar: { caster: string; effect: { applies: string } }
  style: { effect: string }
  mapPerk: { reader: string; scale: number }
}

/** A hero's parts of the share (float32): its own skill's while that is active, its style's and the map perk's. */
export interface SimSplash {
  own: number
  style: number
  perk: number
}

/** The setting of the account (no splash while off) and the radius around the target, in scene units. */
export interface SimSplashRule {
  on: boolean
  radius: number
}

/** skills.json liveBuffs splash; a table without it is an error. */
function splashTable(ctx: EvalContext): SplashTable {
  const splash = (ctx.models.skills as unknown as { liveBuffs?: { splash?: SplashTable } }).liveBuffs?.splash
  if (!splash) throw new Error('skills.json has no liveBuffs splash')
  return splash
}

/** The account's setting (by::zt IL_11BE) and the radius (goals.json splash: cl::bms(3) squared, by::zt IL_11D8). */
export function splashRule(ctx: EvalContext): SimSplashRule {
  return { on: accountFlag(ctx.account, splashTable(ctx).setting.loads), radius: goalsValue(tablesOf(ctx.models), 'splash') }
}

/** The hero type whose cast writes a splash share on the heroes of its range (the templar), and the effect it writes. */
export function splashCaster(ctx: EvalContext): SplashTable['templar'] {
  return splashTable(ctx).templar
}

/** The templar's value at its skill power (skills-damage.json templar, a + b*sp), as its cast writes it. */
export function splashBuffValue(core: CoreEvaluation, kills: TeamKills, ctx: EvalContext, index: number): { lo: number; hi: number } {
  const { effect } = splashCaster(ctx)
  const spec = kills.envs[index].tables.skills.get(core.instances[index].heroId)
  const term = spec ? [spec.effect, ...(spec.effect.also ?? [])].find((entry) => entry.applies === effect.applies) : undefined
  if (!term) throw new Error(`skills.json liveBuffs splash: ${core.instances[index].heroId} has no ${effect.applies} effect`)
  return valueRange(term, core.heroes[index], kills.envs[index])
}

// The hero's own share while its skill is active (the self heroes of the block; their effects of skills-damage.json).
function ownShare(core: CoreEvaluation, kills: TeamKills, table: SplashTable, index: number): number {
  const { heroId } = core.instances[index]
  if (!table.self.heroes.some((entry) => entry.hero === heroId)) return 0
  const spec = kills.envs[index].tables.skills.get(heroId)
  const term = spec ? [spec.effect, ...(spec.effect.also ?? [])].find((entry) => entry.applies === table.self.applies) : undefined
  if (!term) throw new Error(`skills.json liveBuffs splash self ${heroId}: no ${table.self.applies} effect`)
  const { lo, hi } = valueRange(term, core.heroes[index], kills.envs[index])
  if (lo !== hi) throw new Error(`skills.json liveBuffs splash self ${heroId}: not one value`)
  return lo
}

/** A hero's parts of the splash share (by::zt IL_0C64-IL_0C7A, IL_0D65-IL_0D7B, IL_1140-IL_1156, IL_1158-IL_1181). */
export function splashOf(core: CoreEvaluation, kills: TeamKills, ctx: EvalContext, index: number): SimSplash {
  const table = splashTable(ctx)
  const tables = tablesOf(ctx.models)
  const inst = core.instances[index]
  const style = styleSpec(tables, inst.style).personal
    .filter((term) => term.effect === table.style.effect)
    .reduce((sum, term) => add32(sum, f32(term.value)), 0)
  const perk = perkReadAt(tables, table.mapPerk.reader)
  if (!perk) throw new Error(`goals-maps.json: no map perk read at ${table.mapPerk.reader}`)
  return { own: ownShare(core, kills, table, index), style, perk: mul32(perkValue(perk, ctx, tables), f32(table.mapPerk.scale)) }
}

/**
 * The splash share of a hero's hit now (by::zt IL_0214 num = 0, then its adds in order): its own skill's while its active
 * time is above 0, each buff it holds (the templar field; 0 once cleared), its style's and the map perk's. 0 with the
 * setting off.
 */
export function splashShare(state: SimState, hero: number): number {
  if (!state.world.splash.on) return 0
  const { splash } = state.world.heroes[hero]
  const timers = state.heroes[hero]
  let share = timers.active > 0 ? splash.own : 0
  for (const value of timers.buffSplash) share = add32(share, value)
  return add32(add32(share, splash.style), splash.perk)
}
