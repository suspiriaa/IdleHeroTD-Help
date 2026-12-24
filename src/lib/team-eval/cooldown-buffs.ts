// The cooldown buffs of the warlock and the necromancer (skill-timing.json cooldownSpeed buff and buffRule): at its
// cast a caster writes its value and its active time A on every hero of its cl.heroesInRange; a hero's cooldown
// runs at the product of the buffs it holds while its own active time is over; the latest writer of a buff
// overwrites the value and the window, two different buffs multiply. A warlock with mastery also writes an instant
// cooldown chance the target's instant roll adds while the window is open.
// The casts are periodic, so a buffed hero's cycle locks to its caster's: the closed form plays the timers of the
// casters and of the heroes they reach as events (cooldown-replay.ts, cooldownSpeed.modelChoice buffTiming), each
// hero waiting as long as the waves give it a live enemy in range (team-kills.ts measures it), and gives each hero its
// mean cooldown with the buffs played, which the uptime forms and the one-shot race take as r = C / mean cooldown.
import { cooldownTiming } from './cooldown-replay'
import type { CooldownBuffSource, CooldownTiming, ReplayOptions, TimerMember } from './cooldown-replay'
import { doubleExceptions, f32, mul32, skillCore } from './f32'
import { inReach } from './geometry'
import type { ReadEnv } from './reads'
import { bbp } from './tables'
import type { SkillEffect, SkillTerm, TableIndex } from './tables'
import type { HeroStats, Instance } from './types'

export { cooldownTiming } from './cooldown-replay'
export type { CooldownBuffSource, CooldownTiming, ReplayOptions, TimerMember } from './cooldown-replay'

interface MasteryView { mastery: Record<string, { applies: string; perLevel: number; form: string }> }

// The value a caster's effect writes: lo = hi for a + b*sp, the bounds of the draw for uniform(lo, a + b*sp).
export function valueRange(effect: SkillEffect, hero: HeroStats, env: ReadEnv): { lo: number; hi: number } {
  const core = skillCore(effect.a, effect.b, hero.skillPower, doubleExceptions(env.ctx.models).get(hero.heroId))
  if (effect.formula === 'a + b*sp') return { lo: core, hi: core }
  if (effect.formula === 'uniform(lo, a + b*sp)' && effect.lo) return { lo: f32(effect.lo.value), hi: core }
  throw new Error(`skill-timing.json cooldownSpeed: no rule for the buff form ${effect.formula}`)
}

// The instant chance a warlock with mastery writes: round(perLevel · mp · L) percent (skill-mastery.json), as a share.
function instantOf(term: SkillTerm, inst: Instance, hero: HeroStats, env: ReadEnv): number | null {
  if (!term.buff?.instant || inst.state.masteryLevel <= 0) return null
  const entry = (env.ctx.models.skillMastery as unknown as MasteryView).mastery[inst.heroId]
  if (entry?.form !== 'round(perLevel*mp*L)') throw new Error(`skill-mastery.json ${inst.heroId}: no rule for its instant chance`)
  return bbp(env.tables, mul32(mul32(f32(entry.perLevel), hero.skill.masteryPower), inst.state.masteryLevel)) / env.tables.numbers.rollRange
}

function buffEffect(term: SkillTerm, tables: TableIndex): SkillEffect {
  const spec = term.buff && tables.skills.get(term.buff.effect.hero)
  const effect = spec && [spec.effect, ...(spec.effect.also ?? [])].find((entry) => entry.applies === term.buff?.effect.applies)
  if (!effect) throw new Error(`skill-timing.json cooldownSpeed ${term.id}: no ${term.buff?.effect.applies} effect of ${term.buff?.effect.hero}`)
  return effect
}

/**
 * Whether a buff acts on anyone: it reaches another hero, or it writes an instant chance (the caster holds its own at its
 * own instant roll; its own value ends with its active time and never reaches its cooldown).
 */
export const acts = (source: CooldownBuffSource): boolean => source.targets.length > 0 || source.instant !== null

/** The buffs the casters of a team write (team order), each on the heroes of its reach, itself left out. */
export function cooldownBuffSources(instances: ReadonlyArray<Instance>, heroes: ReadonlyArray<HeroStats>, envs: ReadonlyArray<ReadEnv>): CooldownBuffSource[] {
  if (envs.length === 0) return []
  const terms = envs[0].tables.skillTiming.cooldownSpeed.terms.filter((term) => term.buff)
  return terms.flatMap((term) => {
    const effect = buffEffect(term, envs[0].tables)
    return instances.flatMap((inst, caster) => {
      if (inst.heroId !== term.buff?.caster) return []
      const hero = heroes[caster]
      const targets = instances.flatMap((other, index) => (index !== caster && inReach(inst.position, other.position, hero.rangeWorld) ? [index] : []))
      return [{ caster, field: term.id, ...valueRange(effect, hero, envs[caster]), targets, instant: instantOf(term, inst, hero, envs[caster]) }]
    })
  }).sort((a, b) => a.caster - b.caster)
}

// The replays by members and sources, bounded (a search scores many teams with the same casters and targets).
const replayCache = new Map<string, CooldownTiming>()
const CACHE_SIZE = 1024

function replayOptions(tables: TableIndex): ReplayOptions {
  const choice = tables.skillTiming.cooldownSpeed.modelChoice
  if (!choice || ![choice.seed, choice.cycles, choice.burnIn].every(Number.isInteger)) throw new Error('skill-timing.json cooldownSpeed has no buffTiming model choice')
  return { seed: choice.seed, cycles: choice.cycles, burnIn: choice.burnIn }
}

function timerOf(hero: HeroStats, env: ReadEnv, wait: number): TimerMember {
  const { skill } = hero
  return {
    activeTime: skill.activeTime,
    cooldown: skill.cooldown / skill.cooldownSpeed,
    instant: Math.min(1, Math.max(0, skill.instantChance / env.tables.numbers.rollRange)),
    wait,
  }
}

/**
 * The timing of a team's heroes with the buffs of `sources` played, each hero waiting `waitOf(index)` on average from
 * the end of its cooldown to its cast; null when no buff of a caster that casts reaches a hero that casts. A hero
 * with an infinite wait (no live enemy comes into its range) never casts: it writes no buff and its cooldown never
 * runs. Only the casters and the heroes they reach play; the others keep their own timing.
 */
export function teamCooldownTiming(
  sources: ReadonlyArray<CooldownBuffSource>, heroes: ReadonlyArray<HeroStats>, envs: ReadonlyArray<ReadEnv>, waitOf: (index: number) => number,
): CooldownTiming | null {
  const waits = new Map<number, number>()
  const casts = (index: number): boolean => {
    if (!waits.has(index)) waits.set(index, waitOf(index))
    return Number.isFinite(waits.get(index))
  }
  const live = sources.filter((source) => casts(source.caster)).map((source) => ({ ...source, targets: source.targets.filter(casts) })).filter(acts)
  if (live.length === 0) return null
  const involved = [...new Set(live.flatMap((source) => [source.caster, ...source.targets]))].sort((a, b) => a - b)
  const local = (index: number): number => involved.indexOf(index)
  const members = involved.map((index) => timerOf(heroes[index], envs[index], waits.get(index) as number))
  const localSources = live.map((source) => ({ ...source, caster: local(source.caster), targets: source.targets.map(local) }))
  const options = replayOptions(envs[0].tables)
  const key = JSON.stringify([members, localSources, options])
  let replay = replayCache.get(key)
  if (!replay) {
    if (replayCache.size >= CACHE_SIZE) replayCache.clear()
    replayCache.set(key, (replay = cooldownTiming(members, localSources, options)))
  }
  const played = replay
  const own = heroes.map((hero, index) => timerOf(hero, envs[index], 0))
  return {
    meanCooldown: own.map((member, index) => (local(index) >= 0 ? played.meanCooldown[local(index)] : member.cooldown)),
    speed: own.map((_, index) => (local(index) >= 0 ? played.speed[local(index)] : 1)),
    instant: own.map((member, index) => (local(index) >= 0 ? played.instant[local(index)] : member.instant)),
  }
}

/** The cooldown speed and instant chance (percentage points) of a hero with the team's buffs played. */
export function buffedSkill(hero: HeroStats, timing: CooldownTiming | null, index: number, rollRange: number): { cooldownSpeed: number; instantChance: number } {
  const { skill } = hero
  if (!timing) return { cooldownSpeed: skill.cooldownSpeed, instantChance: skill.instantChance }
  const own = Math.min(1, Math.max(0, skill.instantChance / rollRange))
  return { cooldownSpeed: skill.cooldownSpeed * timing.speed[index], instantChance: timing.instant[index] === own ? skill.instantChance : timing.instant[index] * rollRange }
}
