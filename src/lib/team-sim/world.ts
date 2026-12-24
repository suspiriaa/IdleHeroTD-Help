// The world of a simulation, built once per team, frame time and game speed from the team evaluator: the
// core (instances, stats), the closed-form kills (shooters, lanes, wave model, boss and shield factors),
// the damage of each hero's attack against each enemy kind under each shield scenario, and for every
// hero what the frames need: position, range, attack interval, projectile delay, hit, live crit roll,
// whether the overkill guard exempts it while its skill is ready, and its skill.
// Skills are played as skills-*.json state them where the simulation models the effect (skills.json
// vocabulary): marks and death-read auras tag enemies, the damage-taken aura multiplies hits, bursts add
// cast hits, the warlock and necromancer casts write their cooldown buffs (skill-timing.json cooldownSpeed).
// Every other skill only runs its timers (its effect is a buff the evaluator leaves out).
import { bigRoundLog10 } from '../team-eval/big'
import { cooldownBuffSources } from '../team-eval/cooldown-buffs'
import { evaluateCore } from '../team-eval/core'
import type { CoreEvaluation } from '../team-eval/core'
import { f32 } from '../team-eval/f32'
import { bySlot } from '../team-eval/team'
import type { Lane } from '../team-eval/lanes'
import { masteryOf } from '../team-eval/mastery'
import { accumulatorSpec, accumulatorTable } from '../team-eval/mastery-accumulator'
import { mul32 } from '../team-eval/f32'
import { effectValue } from '../team-eval/skill'
import { tablesOf } from '../team-eval/tables'
import type { SkillEffect } from '../team-eval/tables'
import { damageFactorsLog10, teamKills } from '../team-eval/team-kills'
import type { TeamKills } from '../team-eval/team-kills'
import type { CritStats, EvalContext, EvalTeam, GroundPosition } from '../team-eval/types'
import type { ShieldScenario, WaveEnemy } from '../team-eval/wave'
import { simRules, windUpSeconds } from './rules'
import type { SimRules } from './rules'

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
  /** Game seconds between attacks (cl.hes = 1 / attSpeed, float32). */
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
  /** The cooldown buff its cast writes (a warlock or necromancer); null for the others. */
  buffCast: SimBuffCast | null
}

/**
 * A cooldown buff of skill-timing.json cooldownSpeed as a cast writes it (cl::bmo): its field (the buff's place among
 * the table's buffs), its value (lo = hi, or a draw of [lo, hi] per target), the heroes of its range in team order,
 * itself included (cl.heroesInRange), and the instant chance share it writes (null: none).
 */
export interface SimBuffCast {
  field: number
  lo: number
  hi: number
  targets: number[]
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
  /** The cooldown buffs of skill-timing.json a hero can hold (HeroTimers buffValue, buffLeft, buffInstant). */
  buffFields: number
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
  const mastery = mode === 'mark' ? masteryOf(env, hero) : null
  const extra = (world.ctx.models.skillMastery as unknown as MasteryView).mastery[inst.heroId]?.also?.find((entry) => entry.applies === 'extraMarks')
  return {
    mode,
    activeTime: hero.skill.activeTime,
    cooldown: hero.skill.cooldown,
    instant: Math.min(1, Math.max(0, hero.skill.instantChance / env.tables.numbers.rollRange)),
    value: hero.skill.value,
    strikeValue: mode === 'strikes' && strike ? effectValue(strike, hero.skillPower, inst.heroId, env) : 1,
    spread: mode === 'strikes' ? effect?.spread?.value ?? 0 : 0,
    radius: mode === 'castShot' ? effect?.radius?.value ?? 0 : 0,
    markGroup: mode === 'mark' ? markTypes.indexOf(inst.heroId) : -1,
    extraMarks: mastery?.extraMarks ?? 0,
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
    crit: liveCrit(hero.crit, tablesOf(world.ctx.models).numbers.rollRange, rules.critRollExtra),
    critDamage: [hero.crit.damage, hero.crit.superDamage, hero.crit.ultraDamage, hero.crit.divineDamage],
    skill: skillOf(world, index, markTypes),
    buffCast,
  }
}

// The cooldown buff each hero's cast writes: on the heroes of its range, itself included (the game's cl.heroesInRange;
// the closed form leaves the caster out, cooldown-buffs.ts).
function buffCastsOf(core: CoreEvaluation, kills: TeamKills, fields: ReadonlyArray<string>): Array<SimBuffCast | null> {
  const casts: Array<SimBuffCast | null> = core.instances.map(() => null)
  for (const source of cooldownBuffSources(core.instances, core.heroes, kills.envs)) {
    const targets = [...source.targets, source.caster].sort((a, b) => a - b)
    casts[source.caster] = { field: fields.indexOf(source.field), lo: source.lo, hi: source.hi, targets, instant: source.instant }
  }
  return casts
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
  const buffFields = tables.skillTiming.cooldownSpeed.terms.filter((term) => term.buff).map((term) => term.id)
  const casts = buffCastsOf(core, kills, buffFields)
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
    buffFields: buffFields.length,
    auraHeroes: heroes.filter((hero) => hero.skill.mode === 'aura').map((hero) => hero.index),
    curseHeroes: heroes.filter((hero) => hero.skill.mode === 'curse').map((hero) => hero.index),
    accumulators: accumulatorsOf(core, ctx),
    step: dt * gameSpeed,
    dt,
    gameSpeed,
  }
}
