// The world of a simulation, built once per team, frame time and game speed from the team evaluator: the
// core (instances, stats), the closed-form kills (shooters, lanes, wave model, boss and shield factors),
// the damage of each hero's attack against each enemy kind under each shield scenario, and for every
// hero what the frames need: position, range, attack interval, projectile delay, hit, live crit roll (the
// mastery terms of live hits included, HeroStats liveCrit), whether the overkill guard exempts it while its
// skill is ready, and its skill.
// Skills are played as skills-*.json state them where the simulation models the effect (skills.json
// vocabulary): marks and death-read auras tag enemies, the damage-taken aura multiplies hits, bursts add
// cast hits (a cast shot with the scout mastery's multiplier and radius), the warlock and necromancer casts
// write their cooldown buffs (skill-timing.json cooldownSpeed), the live buffs act on the live hit, attack speed
// and range (skills.json liveBuffs), and the splash share of each hero is built here (splash.ts). Every other
// skill only runs its timers (its effect is a buff the evaluator leaves out).
import { bigRoundLog10 } from '../team-eval/big'
import { cooldownBuffSources, valueRange } from '../team-eval/cooldown-buffs'
import { evaluateCore } from '../team-eval/core'
import type { CoreEvaluation } from '../team-eval/core'
import { f32 } from '../team-eval/f32'
import { baseRange, inReach, rangeSum } from '../team-eval/geometry'
import { bySlot } from '../team-eval/team'
import type { Lane } from '../team-eval/lanes'
import { masteryOf } from '../team-eval/mastery'
import { accumulatorSpec, accumulatorTable } from '../team-eval/mastery-accumulator'
import { add32, mul32 } from '../team-eval/f32'
import { effectValue } from '../team-eval/skill'
import { goalsValue, tablesOf } from '../team-eval/tables'
import type { SkillEffect } from '../team-eval/tables'
import { damageFactorsLog10, teamKills } from '../team-eval/team-kills'
import type { TeamKills } from '../team-eval/team-kills'
import type { CritStats, EvalContext, EvalTeam, GroundPosition } from '../team-eval/types'
import type { ShieldScenario, WaveEnemy } from '../team-eval/wave'
import { simRules, windUpSeconds } from './rules'
import type { SimRules } from './rules'
import { splashBuffValue, splashCaster, splashOf, splashRule } from './splash'
import type { SimSplash, SimSplashRule } from './splash'

/** What a cast does in the simulation. */
export type SkillMode = 'none' | 'mark' | 'aura' | 'curse' | 'area' | 'strikes' | 'castShot'

export interface SimSkill {
  mode: SkillMode
  /** Active time A and cooldown C of a cast, game seconds. */
  activeTime: number
  cooldown: number
  /** Share of the instant cooldown roll made when the active time ends. */
  instant: number
  /** curse: damage taken multiplier; area and castShot: hit multiplier; strikes: number of strikes. */
  value: number
  /** strikes: hit multiplier of each strike, and the game seconds the strikes are spread over. */
  strikeValue: number
  spread: number
  /** castShot: radius around the target its hit also reaches (0: the target only). */
  radius: number
  /** mark: index of the hero type among the mark hero types of the team. */
  markGroup: number
  /** mark: further enemies marked near the target per cast, and the radius they are taken in. */
  extraMarks: number
  extraRadius: number
}

export interface SimHero {
  index: number
  slot: number
  heroId: string
  position: GroundPosition
  range: number
  /** Game seconds between attacks (cl.hhd = 1 / attSpeed, float32). */
  interval: number
  /** Game seconds from an attack to its hit leaving the hero: the wind-up × gameSpeedEffect. */
  delay: number
  support: boolean
  /** cl::bmn: its type is exempt from the overkill guard while its skill is ready. */
  skillHero: boolean
  /** log10 of the hit (cl::bkr, rounded); -Infinity when the attacks deal 0. */
  hitLog10: number
  /** Shares of the live crit, super, ultra and divine rolls (goals.json critRoll). */
  crit: [number, number, number, number]
  /** Damage of a crit, then the super, ultra and divine factors on top. */
  critDamage: [number, number, number, number]
  skill: SimSkill
  /** The attack speed before the cap and the cap (HeroStats): the live attack speed buffs multiply before the cap. */
  speed: { uncapped: number; cap: number }
  /** Its own skill's buffs while its active time is above 0 (skills.json liveBuffs self); null for a hero without. */
  self: SimSelfBuff | null
  /** The buffs its cast writes (a warlock, necromancer, druid, wizard or templar); null for the others. */
  buffCast: SimBuffCast | null
  /** Its parts of the splash share of its hits (skills.json liveBuffs splash). */
  splash: SimSplash
}

/**
 * A hero's own skill buffs (skills.json liveBuffs self): the hit and attack speed multipliers (1 for none) and the
 * range in scene units while its skill is active (null: unchanged).
 */
export interface SimSelfBuff {
  damage: number
  attackSpeed: number
  range: number | null
}

/** What a buff value multiplies or adds to: the live hit, the live attack speed, the cooldown tick, or the splash share. */
export type BuffStat = 'damage' | 'attackSpeed' | 'cooldown' | 'splash'

/**
 * The buffs of a caster as its cast writes them (cl::bmo): its field (the caster type's place among the buff casters),
 * the heroes of its range in team order, itself included (cl.heroesInRange), its values in the order the cast draws
 * them (skills.json liveBuffs effects, then the cooldown buff of skill-timing.json; lo = hi, or a draw of [lo, hi] per
 * target), whether a value changes the live hit or attack speed, and the instant chance share it writes (null: none).
 */
export interface SimBuffCast {
  field: number
  targets: number[]
  values: Array<{ stat: BuffStat; lo: number; hi: number }>
  live: boolean
  instant: number | null
}

/** The mastery accumulator of a hero type on the team (skill-mastery.json accumulator), at a mastery level above 0. */
export interface SimAccumulator {
  heroId: string
  /** perLevel × mp × L, float32, and the bound step × cap the adds stay below. */
  step: number
  limit: number
  /** Team indices of the copies. */
  copies: number[]
}

export interface SimWorld {
  ctx: EvalContext
  core: CoreEvaluation
  kills: TeamKills
  lanes: Lane[]
  rules: SimRules
  heroes: SimHero[]
  /** Enemy kinds of the wave model. */
  kinds: WaveEnemy[]
  /** Damage of one attack as a share of the HP, [scenario][hero][kind]. */
  damage: number[][][]
  /** 10^(hp of kind a − hp of kind b): rescales a hit made against kind a to kind b. */
  hpRatio: number[][]
  markGroups: number
  /** The buff fields a hero can hold, one per caster type (HeroTimers buffValue, buffDamage, buffSpeed, buffLeft, buffInstant). */
  buffFields: number
  /** goals.json attackSpeedOverflow: the hit grows by this per point of attack speed above the cap (cl::bkr IL_02FD). */
  overflowStep: number
  /** The splash setting of the account and the radius around the target (skills.json liveBuffs splash). */
  splash: SimSplashRule
  /** Team indices of the heroes whose skill tags at death, and of those that raise the damage taken. */
  auraHeroes: number[]
  curseHeroes: number[]
  accumulators: SimAccumulator[]
  /** Game seconds per frame, real seconds per frame, and the game speed. */
  step: number
  dt: number
  gameSpeed: number
}

type EffectEntry = SkillEffect & { target?: string; radius?: { value: number }; spread?: { value: number }; also?: EffectEntry[] }
interface AppliesView { applies: Record<string, { goal: string; op: string; readAt: string }> }
interface MasteryView { mastery: Record<string, { also?: Array<{ applies: string; radius?: { value: number } }> }> }

function modeOf(effect: EffectEntry, applies: AppliesView['applies']): SkillMode {
  const entry = applies[effect.applies]
  if (!entry) return 'none'
  if (effect.kind === 'mark' && entry.readAt === 'death') return 'mark'
  if (effect.kind === 'aura') {
    if (entry.readAt === 'death') return 'aura'
    return entry.readAt === 'hit' && entry.goal === 'damage' && entry.op === 'mul' ? 'curse' : 'none'
  }
  if (effect.kind !== 'burst' || entry.goal !== 'damage') return 'none'
  if (effect.target === 'enemiesInRangeAtCast') return entry.op === 'count' ? 'strikes' : 'area'
  return entry.op === 'mul' ? 'castShot' : 'none'
}

function skillOf(world: Pick<SimWorld, 'ctx' | 'core' | 'kills'>, index: number, markTypes: string[]): SimSkill {
  const inst = world.core.instances[index]
  const hero = world.core.heroes[index]
  const env = world.kills.envs[index]
  const effect = env.tables.skills.get(inst.heroId)?.effect as EffectEntry | undefined
  const applies = (world.ctx.models.skills as unknown as AppliesView).applies
  const mode = effect ? modeOf(effect, applies) : 'none'
  const strike = effect?.also?.find((entry) => applies[entry.applies]?.goal === 'damage' && applies[entry.applies]?.op === 'mul')
  const mastery = masteryOf(env, hero)
  const extra = (world.ctx.models.skillMastery as unknown as MasteryView).mastery[inst.heroId]?.also?.find((entry) => entry.applies === 'extraMarks')
  const castShot = mode === 'castShot'
  return {
    mode,
    activeTime: hero.skill.activeTime,
    cooldown: hero.skill.cooldown,
    instant: Math.min(1, Math.max(0, hero.skill.instantChance / env.tables.numbers.rollRange)),
    // A cast shot takes the mastery's multiplier and radius (the scout: skill-mastery.json castHitMultiplier).
    value: castShot ? hero.skill.value * mastery.castFactor : hero.skill.value,
    strikeValue: mode === 'strikes' && strike ? effectValue(strike, hero.skillPower, inst.heroId, env) : 1,
    spread: mode === 'strikes' ? effect?.spread?.value ?? 0 : 0,
    radius: castShot ? (mastery.castRadius > 0 ? mastery.castRadius : effect?.radius?.value ?? 0) : 0,
    markGroup: mode === 'mark' ? markTypes.indexOf(inst.heroId) : -1,
    extraMarks: mode === 'mark' ? mastery.extraMarks : 0,
    extraRadius: extra?.radius?.value ?? 0,
  }
}

/** The shares of the live rolls (goals.json critRoll): the plain crit with its extra outcome, then super, ultra and divine. */
function liveCrit(crit: CritStats, rollRange: number, extra: number): [number, number, number, number] {
  const share = (chance: number): number => Math.min(1, Math.max(0, chance / rollRange))
  return [share(crit.chance + extra), share(crit.superChance), share(crit.ultraChance), share(crit.divineChance)]
}

function heroOf(world: Pick<SimWorld, 'ctx' | 'core' | 'kills' | 'rules'>, index: number, markTypes: string[], gameSpeed: number, buffCast: SimBuffCast | null): SimHero {
  const inst = world.core.instances[index]
  const hero = world.core.heroes[index]
  const shooter = world.kills.shooters.find((entry) => entry.index === index)
  const { rules } = world
  // A live hit rolls the crit of cl::bko: with the mastery terms of live hits (HeroStats liveCrit).
  const crit = hero.liveCrit ?? hero.crit
  return {
    index,
    slot: inst.slot,
    heroId: inst.heroId,
    position: inst.position,
    range: hero.rangeWorld,
    interval: f32(1 / hero.attackSpeed),
    delay: windUpSeconds(rules.windUp, hero.attackSpeed, gameSpeed) * rules.speedEffect,
    support: inst.skillSupport,
    skillHero: rules.skillHeroes.has(inst.heroId),
    hitLog10: shooter ? shooter.hitLog10 : -Infinity,
    crit: liveCrit(crit, tablesOf(world.ctx.models).numbers.rollRange, rules.critRollExtra),
    critDamage: [crit.damage, crit.superDamage, crit.ultraDamage, crit.divineDamage],
    skill: skillOf(world, index, markTypes),
    speed: { uncapped: hero.attackSpeedUncapped, cap: hero.attackSpeedCap },
    self: selfOf(world.core, world.kills, world.ctx, index),
    buffCast,
    splash: splashOf(world.core, world.kills, world.ctx, index),
  }
}

// The cooldown buff each hero's cast writes: on the heroes of its range, itself included (the game's cl.heroesInRange;
// the closed form leaves the caster out, cooldown-buffs.ts).
interface LiveBuffsView {
  liveBuffs?: { buffs: Array<{ caster: string; effects: Array<{ applies: string }> }>; self: { heroes: Array<{ hero: string; effects: string[] }> } }
}

/** skills.json liveBuffs: the team buffs live hits read; a table without them is an error. */
function liveBuffsOf(ctx: EvalContext): NonNullable<LiveBuffsView['liveBuffs']>['buffs'] {
  const live = (ctx.models.skills as unknown as LiveBuffsView).liveBuffs
  if (!live) throw new Error('skills.json has no liveBuffs')
  return live.buffs
}

/**
 * A hero's own buffs (skills.json liveBuffs self): its effects' values at its skill power (a + b*sp), the range one
 * added to the range sum it is the last term of (styles.json rangeRule skillRangeHero35) before the base range and
 * the range setting (cl::bkk IL_045B-IL_046D).
 */
function selfOf(core: CoreEvaluation, kills: TeamKills, ctx: EvalContext, index: number): SimSelfBuff | null {
  const inst = core.instances[index]
  const entry = (ctx.models.skills as unknown as Required<LiveBuffsView>).liveBuffs.self.heroes.find((hero) => hero.hero === inst.heroId)
  if (!entry) return null
  const env = kills.envs[index]
  const spec = env.tables.skills.get(inst.heroId)
  const effects = spec ? [spec.effect, ...(spec.effect.also ?? [])] : []
  const valueOf = (applies: string): number | null => {
    if (!entry.effects.includes(applies)) return null
    const effect = effects.find((term) => term.applies === applies)
    if (!effect) throw new Error(`skills.json liveBuffs self ${inst.heroId}: no ${applies} effect`)
    const { lo, hi } = valueRange(effect, core.heroes[index], env)
    if (lo !== hi) throw new Error(`skills.json liveBuffs self ${inst.heroId}: ${applies} is not one value`)
    return lo
  }
  const range = valueOf('range')
  return {
    damage: valueOf('damage') ?? 1,
    attackSpeed: valueOf('attackSpeed') ?? 1,
    range: range === null ? null : mul32(mul32(baseRange(inst, ctx), add32(rangeSum(inst, core.aggregates, ctx), range)), f32(inst.rangeSlider)),
  }
}

/**
 * The buff casters' types in field order: those of skills.json liveBuffs first (the order of their reads in cl::bkr
 * and cl::bkt: druid, then necromancer, for the hit; wizard, then necromancer, for the attack speed), then the splash
 * caster (the templar: its field is read at the hit, by::zt IL_1120), then the cooldown casters of skill-timing.json that
 * write no live buff (the warlock).
 */
function buffCasters(ctx: EvalContext): string[] {
  const cooldown = tablesOf(ctx.models).skillTiming.cooldownSpeed.terms.flatMap((term) => (term.buff ? [term.buff.caster] : []))
  return [...new Set([...liveBuffsOf(ctx).map((buff) => buff.caster), splashCaster(ctx).caster, ...cooldown])]
}

function buffCastsOf(core: CoreEvaluation, kills: TeamKills, ctx: EvalContext, casters: ReadonlyArray<string>): Array<SimBuffCast | null> {
  const live = liveBuffsOf(ctx)
  const cooldown = cooldownBuffSources(core.instances, core.heroes, kills.envs)
  return core.instances.map((inst, index) => {
    const field = casters.indexOf(inst.heroId)
    if (field < 0) return null
    const hero = core.heroes[index]
    const env = kills.envs[index]
    const effects = [env.tables.skills.get(inst.heroId)?.effect, ...(env.tables.skills.get(inst.heroId)?.effect.also ?? [])]
    const values: SimBuffCast['values'] = (live.find((buff) => buff.caster === inst.heroId)?.effects ?? []).map((buff) => {
      const effect = effects.find((entry) => entry?.applies === buff.applies)
      if (!effect || (buff.applies !== 'damage' && buff.applies !== 'attackSpeed')) throw new Error(`skills.json liveBuffs ${inst.heroId}: no ${buff.applies} effect`)
      return { stat: buff.applies, ...valueRange(effect, hero, env) }
    })
    if (inst.heroId === splashCaster(ctx).caster) values.push({ stat: 'splash', ...splashBuffValue(core, kills, ctx, index) })
    const source = cooldown.find((entry) => entry.caster === index)
    if (source) values.push({ stat: 'cooldown', lo: source.lo, hi: source.hi })
    const targets = core.instances.flatMap((other, at) => (at === index || inReach(inst.position, other.position, hero.rangeWorld) ? [at] : []))
    const recomputes = values.some((value) => value.stat === 'damage' || value.stat === 'attackSpeed')
    return { field, targets, values, live: recomputes, instant: source?.instant ?? null }
  })
}

/**
 * The damage of one attack of each hero against each enemy kind under a shield scenario, as a share of
 * the enemy's HP: the hit × the shield and class factors, rounded by BigDouble::cfc as cl::bmo does,
 * over the HP; 0 for a hero without a hit (a Skill Support hero: the evaluator gives it DPS 0). Indexed
 * [hero][kind].
 */
export function damageTable(world: Pick<SimWorld, 'heroes' | 'kinds' | 'kills'>, scenario: ShieldScenario): number[][] {
  const factors = world.kinds.map((kind) => damageFactorsLog10(world.kills, kind, scenario))
  return world.heroes.map((hero) => world.kinds.map((kind, k) => {
    if (hero.hitLog10 === -Infinity) return 0
    const rounded = bigRoundLog10(hero.hitLog10 + factors[k][hero.index])
    return rounded === -Infinity ? 0 : 10 ** (rounded - kind.hpLog10)
  }))
}

// The accumulator hero types of the team whose type mastery level is above 0 (by::zt gate).
function accumulatorsOf(core: CoreEvaluation, ctx: EvalContext): SimAccumulator[] {
  const types = [...new Set(core.instances.map((inst) => inst.heroId))]
  return types.flatMap((heroId) => {
    const table = accumulatorTable(ctx.models, heroId)
    if (!table) return []
    const copies = core.instances.flatMap((inst, index) => (inst.heroId === heroId ? [index] : []))
    const spec = accumulatorSpec(table.perLevel, core.heroes[copies[0]].skill.masteryPower, core.instances[copies[0]].state.masteryLevel, table.capSteps)
    return spec.steps > 0 ? [{ heroId, step: spec.step, limit: mul32(spec.step, table.capSteps), copies }] : []
  })
}

/**
 * The world of a team in a context, at a frame time (real seconds) and game speed. The members are taken
 * in slot order (bySlot), so the heroes step in that order in every frame whatever order the team is given in.
 */
export function buildWorld(team: EvalTeam, ctx: EvalContext, dt: number, gameSpeed: number): SimWorld {
  if (!(dt > 0)) throw new RangeError(`frame time must be above 0, got ${dt}`)
  const core = evaluateCore(bySlot(team), ctx)
  const kills = teamKills(core, ctx)
  const rules = simRules(ctx.models, gameSpeed)
  const base = { ctx, core, kills, rules }
  const tables = tablesOf(ctx.models)
  const markTypes = [...new Set(core.instances.map((inst) => inst.heroId).filter((heroId) => tables.skills.get(heroId)?.effect.kind === 'mark'))]
  const casters = buffCasters(ctx)
  const casts = buffCastsOf(core, kills, ctx, casters)
  const heroes = core.instances.map((_, index) => heroOf(base, index, markTypes, gameSpeed, casts[index]))
  const kinds = kills.wave.enemies
  return {
    ...base,
    lanes: kills.lanes,
    heroes,
    kinds,
    damage: kills.wave.scenarios.map((scenario) => damageTable({ heroes, kinds, kills }, scenario)),
    hpRatio: kinds.map((a) => kinds.map((b) => 10 ** (a.hpLog10 - b.hpLog10))),
    markGroups: markTypes.length,
    buffFields: casters.length,
    splash: splashRule(ctx),
    overflowStep: f32(goalsValue(tables, 'attackSpeedOverflow')),
    auraHeroes: heroes.filter((hero) => hero.skill.mode === 'aura').map((hero) => hero.index),
    curseHeroes: heroes.filter((hero) => hero.skill.mode === 'curse').map((hero) => hero.index),
    accumulators: accumulatorsOf(core, ctx),
    step: dt * gameSpeed,
    dt,
    gameSpeed,
  }
}
