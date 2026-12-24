// The heroes of a team as the one-shot race (one-shot-race.ts) plays them: position, attack speed, lane
// coverage, the Skill Support setting and the skill cycle (active time, cooldown at its speed, instant
// roll, the cl::bmn exemption of goals-waves.json targeting skillReady, the mark hero type and the
// mastery's extra marks and radius, skill-mastery.json), and how a cast hits: a damage burst on the
// enemies in range at the cast is an area (or strikes when it counts them), a burst on the cast target a
// cast shot (skills-damage.json, skills.json applies) with the scout mastery's multiplier and radius
// (skill-mastery.json castHitMultiplier), as the wave simulation reads them.
import { buffedSkill } from './cooldown-buffs'
import type { CooldownTiming } from './cooldown-buffs'
import { coverIntervals } from './lanes'
import type { Interval, Lane } from './lanes'
import { masteryOf } from './mastery'
import type { MasteryTerms } from './mastery'
import type { RaceSkill } from './one-shot-race'
import { effectValue } from './skill'
import type { SkillEffect } from './tables'
import type { ReadEnv } from './reads'
import type { GroundPosition, HeroStats, Instance } from './types'

/** A hero of the team for the race; `skill` is null for a hero without a skill the race plays. */
export interface RaceMember {
  index: number
  attackSpeed: number
  position: GroundPosition
  /** Range in scene units; `intervals` are the lanes it covers from its position. */
  rangeWorld: number
  intervals: Interval[][]
  support: boolean
  skill: RaceSkill | null
  /** The hit of a cast over a plain hit (1 for a plain cast). */
  castMultiplier: number
}

interface TargetingView { enemy: { targeting: Array<{ term: string; heroes?: Array<{ hero: string }> }> } }
type EffectEntry = SkillEffect & { target?: string; radius?: { value: number }; spread?: { value: number }; also?: EffectEntry[] }
interface AppliesView { applies: Record<string, { goal: string; op: string }> }
interface MasteryView { mastery: Record<string, { also?: Array<{ applies: string; radius?: { value: number } }> }> }

/** The hero types cl::bmn exempts from the overkill guard while their skill is ready. */
function exemptTypes(env: ReadEnv): Set<string> {
  const term = (env.ctx.models.goalsWaves as unknown as TargetingView).enemy.targeting.find((entry) => entry.term === 'skillReady')
  if (!term?.heroes) throw new Error('goals-waves.json skillReady lists no hero')
  return new Set(term.heroes.map((entry) => entry.hero))
}

// How a cast hits, with its multiplier, strikes, spread and radius. A cast shot takes the mastery's multiplier
// and radius (the scout: skill-mastery.json castHitMultiplier).
function castOf(env: ReadEnv, hero: HeroStats, heroId: string, mastery: MasteryTerms): Pick<RaceSkill, 'mode' | 'strikes' | 'spread' | 'radius'> & { multiplier: number } {
  const plain = { mode: 'plain' as const, strikes: 0, spread: 0, radius: 0, multiplier: 1 }
  const effect = env.tables.skills.get(heroId)?.effect as EffectEntry | undefined
  const applies = (env.ctx.models.skills as unknown as AppliesView).applies
  const entry = effect ? applies[effect.applies] : undefined
  if (!effect || effect.kind !== 'burst' || entry?.goal !== 'damage') return plain
  if (effect.target === 'enemiesInRangeAtCast') {
    if (entry.op !== 'count') return { ...plain, mode: 'area', multiplier: hero.skill.value }
    const strike = effect.also?.find((other) => applies[other.applies]?.goal === 'damage' && applies[other.applies]?.op === 'mul')
    const multiplier = strike ? effectValue(strike, hero.skillPower, heroId, env) : 1
    return { mode: 'strikes', strikes: hero.skill.value, spread: effect.spread?.value ?? 0, radius: 0, multiplier }
  }
  if (entry.op !== 'mul') return plain
  const radius = mastery.castRadius > 0 ? mastery.castRadius : effect.radius?.value ?? 0
  return { ...plain, mode: 'castShot', radius, multiplier: hero.skill.value * mastery.castFactor }
}

/**
 * The race members of a team (every instance, in team order). `buffs` gives each hero's cooldown speed and
 * instant chance with the team's cooldown buffs played (cooldown-buffs.ts); without it every hero keeps its own.
 */
export function raceMembers(
  instances: ReadonlyArray<Instance>, heroes: ReadonlyArray<HeroStats>, envs: ReadonlyArray<ReadEnv>, lanes: ReadonlyArray<Lane>, buffs: CooldownTiming | null = null,
): RaceMember[] {
  if (envs.length === 0) return []
  const exempt = exemptTypes(envs[0])
  const markTypes = [...new Set(instances.map((inst) => inst.heroId).filter((heroId) => envs[0].tables.skills.get(heroId)?.effect.kind === 'mark'))]
  return instances.map((inst, index) => {
    const hero = heroes[index]
    const env = envs[index]
    const { skill } = hero
    const markGroup = markTypes.indexOf(inst.heroId)
    const mastery = masteryOf(env, hero)
    const radius = (env.ctx.models.skillMastery as unknown as MasteryView).mastery[inst.heroId]?.also?.find((entry) => entry.applies === 'extraMarks')?.radius?.value ?? 0
    const { multiplier, ...cast } = castOf(env, hero, inst.heroId, mastery)
    const { cooldownSpeed, instantChance } = buffedSkill(hero, buffs, index, env.tables.numbers.rollRange)
    const raceSkill: RaceSkill = {
      ...cast,
      activeTime: skill.activeTime,
      cooldown: skill.cooldown / cooldownSpeed,
      instant: Math.min(1, Math.max(0, instantChance / env.tables.numbers.rollRange)),
      exempt: exempt.has(inst.heroId),
      markGroup,
      extraMarks: markGroup >= 0 ? mastery.extraMarks : 0,
      extraRadius: radius,
    }
    return {
      index,
      attackSpeed: hero.attackSpeed,
      position: inst.position,
      rangeWorld: hero.rangeWorld,
      intervals: lanes.map((lane) => coverIntervals(lane, inst.position, hero.rangeWorld)),
      support: inst.skillSupport,
      skill: raceSkill.exempt || markGroup >= 0 || cast.mode !== 'plain' ? raceSkill : null,
      castMultiplier: multiplier,
    }
  })
}
