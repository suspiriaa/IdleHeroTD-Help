// An Immortal Boss attempt played frame by frame (pipeline/team-model/goals-pvp-boss.json). The heroes are the
// wave simulation's (team-sim world.ts, heroes.ts: their hits, timers, buffs and targeting); the boss is one
// more enemy kind of that world, of class pvpBoss, so its damage factors are the evaluator's (team-kills.ts
// damageFactorsLog10: the shield of the run and the factor of the special classes). A frame of dt game seconds:
// the boss evaluates its auras and walks its lane at its speed, each hero that can hit it in the event steps,
// then the hits due land and each is scored (rules.ts). The attempt ends at the lane's end, at the master timer
// or at a kill.
// Model choices (goals-pvp-boss.json modelChoice noWaves): the boss is alone on the board; its lane is drawn
// uniformly (goals-waves.json lanes) and the run's shield scenario by weight, one each per attempt. The boss's
// futureHp is never reserved (cl::bmo IL_19C2-IL_19DE), so a hero never turns from it. Its hit points are
// scaled far above every hit, so the share-based hits of the wave simulation never spend it; each hit is read
// back on its own scale. A cast shot (a projectile with a cast multiplier or splash radius, or the forester's), an
// area and a strike are skill hits; a plain projectile is not.
// The controls (control.ts) slow, stop, confuse and teleport it, each within its limit: a control lands with the
// skill hit that carries it (goals-pvp-boss.json modelChoice controlTiming); the cast shot of a sorcerer, an
// elementalist or a skymage is told by its cooldown starting again in the frame it is fired.
// The bleeds of the forester and the militia tick as hits of their own (bleed.ts).
// Not played yet: spells, the spawn delay, the reduce-enemy-speed setting.
import { bigRoundLog10 } from '../team-eval/big'
import { inReach } from '../team-eval/geometry'
import { damageFactorsLog10 } from '../team-eval/team-kills'
import type { EvalContext, EvalTeam } from '../team-eval/types'
import type { WaveEnemy } from '../team-eval/wave'
import { startTimers, stepHero } from '../team-sim/heroes'
import { curseFactor, enemiesInRange } from '../team-sim/hits'
import { createRng } from '../team-sim/rng'
import { DEFAULT_DT } from '../team-sim/simulate'
import { ALIVE, WAITING } from '../team-sim/state'
import type { Enemy, HitEvent, SimState } from '../team-sim/state'
import { buildWorld } from '../team-sim/world'
import type { SimWorld } from '../team-sim/world'
import { bleedRoleOf, bleedSpec, newBleeds, setForesterBleed, setMilitiaBleed, tickBleeds } from './bleed'
import type { BleedHero, BleedSpec, BleedState } from './bleed'
import { applyControl, auraSlow, bossSpeed, controlSpec, newControl, roleOf, tickControl } from './control'
import type { ControlHero, ControlSpec, ControlState } from './control'
import { addHit, canHit, halved, hitValue, newTally, skillsOnly, TIER } from './rules'
import type { BossEvent, Tally, Tier } from './rules'
import { bossRules } from './table'
import type { BossRules } from './table'

/** Orders of magnitude the boss's scaled hit points stand above the strongest hit. A setting of this model. */
const HP_MARGIN_LOG10 = 20
/** Game seconds after which an attempt that has not ended is an error (an attempt that cannot end). */
const MAX_SECONDS = 3600
/** The class of the boss in the evaluator's enemy kinds (goals-waves.json enemyClasses). */
const BOSS_CLASS = 'pvpBoss'

export interface BossWorld {
  /** The wave simulation's world with the boss as its last enemy kind. */
  sim: SimWorld
  bossKind: number
  /** log10 of the boss's scaled hit points: a hit's share × 10^hpLog10 is its damage. */
  hpLog10: number
  table: BossRules
  /** The hero class of each team index (HeroClass: 0 melee, 1 mage, 2 range). */
  heroClass: number[]
  control: ControlSpec
  /** The control each team index brings (role, skill power, mastery level, active time). */
  controlHeroes: ControlHero[]
  bleed: BleedSpec
  bleedHeroes: BleedHero[]
}

/** The boss as an enemy kind of the world: class pvpBoss, at its speed, with hit points far above every hit. */
function bossKindOf(sim: SimWorld, table: BossRules): WaveEnemy {
  const probe: WaveEnemy = { id: BOSS_CLASS, enemyClass: BOSS_CLASS, golden: false, perWave: 0, hpLog10: 0, speed: table.movement.speed.value }
  const strongest = sim.kills.wave.scenarios.flatMap((scenario) => {
    const factors = damageFactorsLog10(sim.kills, probe, scenario)
    return sim.heroes.map((hero) => hero.hitLog10 + factors[hero.index])
  }).filter((value) => Number.isFinite(value))
  return { ...probe, hpLog10: Math.max(0, ...strongest) + HP_MARGIN_LOG10 }
}

/** A world of the team in the context with the boss added as its last enemy kind (shares of its scaled hit points). */
export function buildBossWorld(team: EvalTeam, ctx: EvalContext, dt: number = DEFAULT_DT): BossWorld {
  const table = bossRules(ctx.models)
  const base = buildWorld(team, ctx, dt, 1)
  const boss = bossKindOf(base, table)
  const kinds = [...base.kinds, boss]
  const shareOf = (scenario: number): number[] => {
    const factors = damageFactorsLog10(base.kills, boss, base.kills.wave.scenarios[scenario])
    return base.heroes.map((hero) => {
      if (hero.hitLog10 === -Infinity) return 0
      const rounded = bigRoundLog10(hero.hitLog10 + factors[hero.index])
      return rounded === -Infinity ? 0 : 10 ** (rounded - boss.hpLog10)
    })
  }
  const sim: SimWorld = {
    ...base,
    kinds,
    damage: base.damage.map((rows, scenario) => {
      const shares = shareOf(scenario)
      return rows.map((row, hero) => [...row, shares[hero]])
    }),
    hpRatio: kinds.map((a) => kinds.map((b) => 10 ** (a.hpLog10 - b.hpLog10))),
  }
  const controlHeroes = base.heroes.map((hero, index): ControlHero => ({
    role: roleOf(hero.heroId), power: base.core.heroes[index].skillPower, mastery: base.core.instances[index].state.masteryLevel, active: hero.skill.activeTime,
  }))
  return {
    sim, bossKind: kinds.length - 1, hpLog10: boss.hpLog10, table, heroClass: base.kills.instances.map((inst) => inst.hero.heroClassIndex),
    control: controlSpec(ctx.models, ctx.account, table), controlHeroes,
    bleed: bleedSpec(ctx.models, table),
    bleedHeroes: base.heroes.map((hero, index): BleedHero => ({
      role: bleedRoleOf(hero.heroId), power: base.core.heroes[index].skillPower, mastery: base.core.instances[index].state.masteryLevel,
      masteryPower: base.core.heroes[index].skill.masteryPower,
    })),
  }
}

export interface BossRun {
  event: BossEvent
  seed: number
  /** The lane to walk; drawn uniformly when not given. */
  lane?: number
}

export type BossEnd = 'path' | 'timer' | 'kill'

export interface BossResult {
  score: number
  hits: number
  /** Game seconds from the spawn to the end. */
  seconds: number
  crits: Tally['crits']
  killed: boolean
  ended: BossEnd
  /** The controls that worked: stun and confusion seconds given, teleports, and the counters by kind. */
  control: ControlState['applied'] & { counters: ControlState['counters'] }
  lane: number
  scenario: number
}

interface Attempt {
  state: SimState
  world: BossWorld
  boss: Enemy
  tally: Tally
  allowed: boolean[]
  half: boolean[]
  onlySkills: boolean
  control: ControlState
  /** The point of the lane the boss walks toward (by.onPathNum). */
  target: number
  /** The seq of the cast shots of control and bleed heroes, landed with their control or bleed. */
  castShots: Set<number>
  bleeds: BleedState
}

// The run's shield pair, drawn by weight (as the wave simulation draws a wave's).
function drawScenario(world: SimWorld, rng: () => number): number {
  const { scenarios } = world.kills.wave
  if (scenarios.length === 1) return 0
  let draw = rng()
  for (let i = 0; i < scenarios.length - 1; i += 1) {
    draw -= scenarios[i].weight
    if (draw < 0) return i
  }
  return scenarios.length - 1
}

function newAttempt(world: BossWorld, run: BossRun): Attempt {
  const { sim, table } = world
  const rng = createRng(run.seed)
  const scenario = drawScenario(sim, rng)
  const lane = run.lane ?? (sim.lanes.length > 1 ? Math.floor(rng() * sim.lanes.length) : 0)
  if (!Number.isInteger(lane) || lane < 0 || lane >= sim.lanes.length) throw new RangeError(`lane ${lane} is not on the map`)
  const { points, length } = sim.lanes[lane]
  const boss: Enemy = {
    id: 0, wave: 0, kind: world.bossKind, lane, delay: 0, state: ALIVE, spawnedAt: 0, arc: 0, segment: 1,
    position: { x: points[0].x, z: points[0].z }, hp: 1, futureHp: 1, futureWait: sim.rules.futureHpReset,
    auraClock: 0, curse: 1, distance: length, refresh: 0, marks: new Array<number>(sim.markGroups).fill(-1),
  }
  const state: SimState = {
    world: sim, rng, now: 0, enemies: [boss], pending: 1, heroes: [], events: [], seq: 0, damage: sim.damage[scenario],
    records: [], nextId: 1, spawned: 1, wasted: 0, trace: null,
  }
  state.heroes = startTimers(state)
  return {
    state, world, boss, tally: newTally(table),
    allowed: world.heroClass.map((cls) => canHit(table, run.event, cls)),
    half: world.heroClass.map((cls) => halved(table, run.event, cls)),
    onlySkills: skillsOnly(table, run.event),
    control: newControl(), target: 1, castShots: new Set(), bleeds: newBleeds(),
  }
}

/** The highest crit tier of a hit, rolled as the wave simulation rolls crit (hits.ts critFactor). */
function rollTier(attempt: Attempt, hero: number): Tier {
  const { crit } = attempt.world.sim.heroes[hero]
  const { rng } = attempt.state
  if (!(crit[0] > 0) || rng() >= crit[0]) return TIER.none
  if (!(crit[1] > 0) || rng() >= crit[1]) return TIER.normal
  if (!(crit[2] > 0) || rng() >= crit[2]) return TIER.super
  if (!(crit[3] > 0) || rng() >= crit[3]) return TIER.ultra
  return TIER.divine
}

/** log10 of the crit damage of a tier: the crit factor, then super, ultra and divine on top. */
function critLog10(attempt: Attempt, hero: number, tier: Tier): number {
  const { critDamage } = attempt.world.sim.heroes[hero]
  let sum = 0
  for (let i = 0; i < tier; i += 1) sum += Math.log10(critDamage[i])
  return sum
}

/**
 * One hit on the boss of `share` (of its scaled hit points, before crit) by a hero; a skill hit or not, crit allowed
 * or not. Returns the share it landed with its crit (0 when it did not land).
 */
function hitBoss(attempt: Attempt, hero: number, share: number, skillHit: boolean, canCrit = true): number {
  if (!(share > 0) || !attempt.allowed[hero] || (attempt.onlySkills && !skillHit) || attempt.boss.state !== ALIVE) return 0
  const tier = canCrit ? rollTier(attempt, hero) : TIER.none
  const crit = critLog10(attempt, hero, tier)
  const hitLog10 = Math.log10(share) + attempt.world.hpLog10 + crit + Math.log10(attempt.boss.curse)
  addHit(attempt.tally, hitValue(attempt.world.table, hitLog10, tier, attempt.half[hero]), tier)
  return share * 10 ** crit
}

/** The control a skill hit of a hero carries onto the boss; a teleport sends it back to its path's start. */
function controlOnHit(attempt: Attempt, hero: number): void {
  const { world, control, boss } = attempt
  if (!attempt.allowed[hero] || boss.state !== ALIVE) return
  if (applyControl(world.control, control, world.controlHeroes[hero]) !== 'teleport') return
  const { points } = world.sim.lanes[boss.lane]
  boss.arc = 0
  boss.segment = 1
  attempt.target = 1
  boss.position.x = points[0].x
  boss.position.z = points[0].z
  boss.state = WAITING
}

function landEvent(attempt: Attempt, event: HitEvent): void {
  const { state, boss } = attempt
  const hero = state.world.heroes[event.hero]
  const timers = state.heroes[event.hero]
  if (event.type === 'shot') {
    if (event.target !== boss) return
    const cast = attempt.castShots.delete(event.seq)
    // The forester's cast hit is a skill hit (goals-pvp-boss.json bleeds.forester: by::zt turns its flag f on), and
    // its bleed takes the hit before its crit.
    const bleeder = cast && attempt.world.bleedHeroes[event.hero].role === 'forester'
    const share = event.damage * event.multiplier
    const landed = hitBoss(attempt, event.hero, share, bleeder || event.multiplier !== 1 || event.radius > 0)
    if (!cast) return
    controlOnHit(attempt, event.hero)
    if (bleeder && landed > 0) setForesterBleed(attempt.world.bleed, attempt.bleeds, event.hero, attempt.world.bleedHeroes[event.hero], share)
    return
  }
  const base = state.damage[event.hero][event.fromKind] * timers.damageFactor
  if (event.type === 'area') {
    if (!inReach(hero.position, boss.position, hero.range)) return
    const landed = hitBoss(attempt, event.hero, base * hero.skill.value, true)
    controlOnHit(attempt, event.hero)
    // The militia's bleed takes the hit with its crit (goals-pvp-boss.json bleeds.militia).
    if (landed > 0 && attempt.world.bleedHeroes[event.hero].role === 'militia') {
      setMilitiaBleed(attempt.world.bleed, attempt.bleeds, event.hero, attempt.world.bleedHeroes[event.hero], landed)
    }
    return
  }
  const targets = event.targets ?? enemiesInRange(state, event.hero)
  if (targets.length === 0) return
  const target = targets[Math.floor(state.rng() * targets.length)]
  if (target === boss) {
    hitBoss(attempt, event.hero, base * hero.skill.strikeValue, true)
    controlOnHit(attempt, event.hero)
  }
  if (event.left > 1) state.events.push({ ...event, at: event.at + hero.skill.spread / hero.skill.value, seq: state.seq++, targets, left: event.left - 1 })
}

/** Lands every hit due by now, earliest first (queue order on a tie), as the wave simulation does. */
function landDue(attempt: Attempt): void {
  const { state } = attempt
  for (;;) {
    let next = -1
    for (let i = 0; i < state.events.length; i += 1) {
      const event = state.events[i]
      if (event.at > state.now) continue
      if (next < 0 || event.at < state.events[next].at || (event.at === state.events[next].at && event.seq < state.events[next].seq)) next = i
    }
    if (next < 0) return
    const [event] = state.events.splice(next, 1)
    landEvent(attempt, event)
  }
}

/** The boss's position at an arc of its lane. */
function placeAt(attempt: Attempt): void {
  const { boss } = attempt
  const { points, cumulative } = attempt.world.sim.lanes[boss.lane]
  let segment = 1
  while (segment < points.length - 1 && cumulative[segment] < boss.arc) segment += 1
  const start = cumulative[segment - 1]
  const span = cumulative[segment] - start
  const t = span > 0 ? (boss.arc - start) / span : 0
  boss.segment = segment
  boss.position.x = points[segment - 1].x + t * (points[segment].x - points[segment - 1].x)
  boss.position.z = points[segment - 1].z + t * (points[segment].z - points[segment - 1].z)
}

/**
 * One frame of the boss: its auras (every auraRefresh real seconds: the damage-taken aura and the apprentice's slow),
 * its control timers, and its walk toward its target point at the speed the controls leave; at the point it turns to
 * the one before while confused (below the first, to the second), else to the next. True once it reaches the end.
 */
function stepBoss(attempt: Attempt): boolean {
  const { state, boss, world, control } = attempt
  const { rules, step, dt, lanes } = state.world
  boss.auraClock += dt
  if (boss.auraClock >= rules.auraRefresh) {
    boss.auraClock = 0
    boss.curse = curseFactor(state, boss)
    const covering = world.controlHeroes.filter((_hero, index) =>
      attempt.allowed[index] && state.heroes[index].active > 0 && inReach(state.world.heroes[index].position, boss.position, state.world.heroes[index].range))
    control.aura = auraSlow(world.control, covering)
  }
  tickControl(control, step)
  const { cumulative } = lanes[boss.lane]
  let left = bossSpeed(world.control, control, world.table.movement.speed.value) * rules.walkFactor * step
  while (left > 0) {
    const goal = cumulative[attempt.target]
    const gap = Math.abs(goal - boss.arc)
    if (gap > left) {
      boss.arc += Math.sign(goal - boss.arc) * left
      break
    }
    boss.arc = goal
    left = 0
    if (control.confuse > 0) attempt.target = attempt.target - 1 < 0 ? 1 : attempt.target - 1
    else attempt.target += 1
    if (attempt.target >= cumulative.length) return true
  }
  placeAt(attempt)
  // The bleeds tick after the walk (by::Update IL_057C-IL_076B, after the waypoint step at IL_0577).
  tickBleeds(world.bleed, attempt.bleeds, world.bleedHeroes, step, (index) => state.heroes[index].active > 0,
    (index, share, crit) => { hitBoss(attempt, index, share, true, crit) })
  boss.refresh += step
  if (boss.refresh >= rules.distanceRefresh) {
    boss.refresh = 0
    boss.distance = lanes[boss.lane].length - boss.arc
  }
  return false
}

/** Steps the heroes that can hit the boss, and keeps the cast shot of each control hero that cast in this frame. */
function stepHeroes(attempt: Attempt): void {
  const { state, world } = attempt
  for (const hero of state.world.heroes) {
    if (!attempt.allowed[hero.index]) continue
    const timers = state.heroes[hero.index]
    const before = { cooldown: timers.cooldown, seq: state.seq }
    stepHero(state, hero)
    const role = world.controlHeroes[hero.index].role
    const marked = role === 'sorcerer' || role === 'elementalist' || role === 'skymage' || world.bleedHeroes[hero.index].role === 'forester'
    if (timers.cooldown <= before.cooldown || !marked) continue
    const shot = state.events.find((event) => event.type === 'shot' && event.hero === hero.index && event.seq >= before.seq)
    if (shot) attempt.castShots.add(shot.seq)
  }
}

/** Plays one attempt of the world's team in an event. */
export function simulateBoss(world: BossWorld, run: BossRun): BossResult {
  if (!Number.isInteger(run.seed)) throw new RangeError(`seed must be a whole number, got ${run.seed}`)
  const attempt = newAttempt(world, run)
  const { state, boss, tally, control } = attempt
  const { table } = world
  const timer = run.event.league >= table.duration.masterTimer.league ? table.duration.masterTimer.value : Infinity
  let seconds = 0
  let ended: BossEnd | null = null
  while (ended === null) {
    state.now += state.world.step
    if (boss.state === WAITING) {
      // A teleported boss waits off the board: no walk, no hit, no seconds (by::Update IL_0119-IL_039B).
      tickControl(control, state.world.step)
      if (control.respawn <= 0) boss.state = ALIVE
      for (const hero of state.world.heroes) if (attempt.allowed[hero.index]) stepHero(state, hero)
      landDue(attempt)
      continue
    }
    seconds += state.world.step
    if (stepBoss(attempt)) {
      ended = 'path'
      break
    }
    stepHeroes(attempt)
    boss.futureHp = 1
    landDue(attempt)
    if (tally.killed) ended = 'kill'
    else if (seconds >= timer - 1e-9) ended = 'timer'
    else if (seconds > MAX_SECONDS) throw new Error(`the attempt did not end within ${MAX_SECONDS} game seconds`)
  }
  return {
    score: tally.score, hits: tally.hits, seconds, crits: { ...tally.crits }, killed: tally.killed, ended,
    lane: boss.lane, scenario: state.world.damage.indexOf(state.damage),
    control: { ...control.applied, counters: { ...control.counters } },
  }
}

export interface BossMean {
  /** Means over the runs. */
  score: number
  hits: number
  seconds: number
  /** Lowest and highest score of a run. */
  range: [number, number]
  runs: BossResult[]
}

/** Plays one attempt per seed and averages them. */
export function simulateBossMean(team: EvalTeam, ctx: EvalContext, options: { event: BossEvent; seeds: number[]; dt?: number }): BossMean {
  if (options.seeds.length === 0) throw new RangeError('at least one seed')
  const world = buildBossWorld(team, ctx, options.dt ?? DEFAULT_DT)
  const runs = options.seeds.map((seed) => simulateBoss(world, { event: options.event, seed }))
  const mean = (pick: (run: BossResult) => number): number => runs.reduce((sum, run) => sum + pick(run), 0) / runs.length
  const scores = runs.map((run) => run.score)
  return { score: mean((run) => run.score), hits: mean((run) => run.hits), seconds: mean((run) => run.seconds), range: [Math.min(...scores), Math.max(...scores)], runs }
}
