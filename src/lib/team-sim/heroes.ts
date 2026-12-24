// The heroes of the simulation, frame by frame as cl.Update runs them:
// - skill timers (skill-timing.json timerOrder): the active time counts down first; when it ends the
//   instant cooldown roll is made once (with the warlock mastery chance the hero holds); the cooldown
//   counts down whenever no active time is left, from the frame the active time ends, at the product of
//   the cooldown buffs the hero holds (skill-timing.json cooldownSpeed buffRule: a warlock or necromancer
//   cast writes its buff on the heroes of its range, itself included; the latest writer overwrites; each
//   window counts down after the tick and clears its buff at 0); a druid, wizard or necromancer cast also writes its
//   live hit and attack speed buffs (skills.json liveBuffs), and the hero's live hit and attack interval are
//   recomputed at the write and when the window ends (cl::bkm), the attack speed before its cap, the excess raising
//   the hit (cap); a viking, warlord, warden or deadeye adds its own hit, attack speed and range buffs while its own
//   skill is active (skills.json liveBuffs self), recomputed at its cast and at the end of its active time; a templar
//   cast writes its splash share the same way (skills.json liveBuffs splash), read at the hit and cleared with its window;
// - targeting (goals-waves.json enemy.targeting): the retarget timer runs to gameSpeedEffect, and a
//   hero also retargets when its target is gone; it takes the eligible enemy with the smallest
//   distanceToTower (the leading one, first spawned on a tie). Eligible (cl::bml): alive, spawned, in
//   range; while a hero type of skillReady has its skill ready (cl::bmn), a mark hero only skips an enemy
//   carrying its mark whose futureHp is spent; every other hero skips any enemy whose futureHp is spent
//   (by::zp, the overkill guard); in Skill Support mode a hero also skips an enemy carrying its mark;
// - attacks: the attack timer adds the frame's game time while the hero has a target and fires while it
//   holds a whole interval (1 / attSpeed); after a frame in which it reached one the leftover is dropped,
//   so the interval is in effect rounded up to whole frames (frame time × game speed), and a timer that
//   fills while the target is spent and no other enemy is eligible starts again from 0. A Skill Support
//   hero only runs it while its skill is ready, and its attacks deal 0;
// - casts (skill-timing.json castRule): on an attack once the cooldown is spent, unless a mark hero's
//   target already carries its mark; a cast sets the active time and the cooldown, a mark falls on the
//   target (and the mastery's extra marks near it), an area or strikes cast replaces the attack and
//   lands after the wind-up, a cast shot multiplies the attack's hit. An attack lowers the target's
//   futureHp by its damage at once.
import { inReach } from '../team-eval/geometry'
import { f32, mul32, sub32 } from '../team-eval/f32'
import { queue } from './hits'
import { ALIVE, spent } from './state'
import type { Enemy, HeroTimers, SimState } from './state'
import type { SimHero, SimWorld } from './world'

/**
 * The starting skill state: a uniform point of the cycle active time + cooldown (the steady state), no buff held; a
 * hero that starts inside its own active time holds its own buffs.
 */
export function startTimers(state: SimState): HeroTimers[] {
  return state.world.heroes.map((hero) => {
    const { activeTime, cooldown } = hero.skill
    const at = state.rng() * (activeTime + cooldown)
    const active = at < activeTime ? activeTime - at : 0
    const timers: HeroTimers = {
      attack: 0, retarget: 0, target: null, active, cooldown: at < activeTime ? cooldown : activeTime + cooldown - at, accumulator: 0,
      buffValue: [], buffLeft: [], buffInstant: [], buffDamage: [], buffSpeed: [], buffSplash: [], damageFactor: 1, interval: hero.interval, range: hero.range,
    }
    if (hero.self && active > 0) liveStats(state.world, hero, timers)
    return timers
  })
}

// A hero holds its buff fields only while a window is open: a cast gives it them, the end of its last window takes
// them away, so the frames of a hero that holds no buff skip them. The fields taken away are kept for the hero's
// next cast: every value and chance in them is 0 by then and every window closed (at most 0), as fresh ones.
interface BuffFields { value: number[]; left: number[]; instant: number[]; damage: number[]; speed: number[]; splash: number[] }
const keptBuffs = new WeakMap<HeroTimers, BuffFields>()

function holdBuffs(timers: HeroTimers, fields: number): void {
  if (timers.buffLeft.length > 0) return
  let kept = keptBuffs.get(timers)
  if (!kept || kept.left.length !== fields) {
    const zeros = (): number[] => Array.from({ length: fields }, () => 0)
    kept = { value: zeros(), left: zeros(), instant: zeros(), damage: zeros(), speed: zeros(), splash: zeros() }
    keptBuffs.set(timers, kept)
  }
  timers.buffValue = kept.value
  timers.buffLeft = kept.left
  timers.buffInstant = kept.instant
  timers.buffDamage = kept.damage
  timers.buffSpeed = kept.speed
  timers.buffSplash = kept.splash
}

/**
 * cl::bkm (cl::bkj for a range): the live hit over the hit without buffs, the attack interval and the range, from the
 * hero's own buffs while its own active time is above 0 (first, as the gates of cl::bkr and cl::bkt come first) and
 * the team buffs it holds (each while above 0, in field order: the order of their reads in cl::bkr and cl::bkt). The
 * attack speed buffs multiply before the cap; the hit grows by the overflow step per point above it (cl::bkr
 * IL_02CD-IL_030E), the hit without buffs carrying the overflow of the speed without them.
 */
export function liveStats(world: Pick<SimWorld, 'overflowStep'>, hero: Pick<SimHero, 'speed' | 'interval' | 'range' | 'self'>, timers: HeroTimers): void {
  const own = hero.self && timers.active > 0 ? hero.self : null
  let damage = own ? own.damage : 1
  let speed = own ? mul32(hero.speed.uncapped, own.attackSpeed) : hero.speed.uncapped
  let buffed = own !== null
  timers.range = own?.range ?? hero.range
  for (let field = 0; field < timers.buffDamage.length; field += 1) {
    if (timers.buffDamage[field] > 0) {
      damage *= timers.buffDamage[field]
      buffed = true
    }
    if (timers.buffSpeed[field] > 0) {
      speed = mul32(speed, timers.buffSpeed[field])
      buffed = true
    }
  }
  if (!buffed) {
    timers.damageFactor = 1
    timers.interval = hero.interval
    return
  }
  const { cap } = hero.speed
  const overflow = (value: number): number => (value > cap ? f32(1 + mul32(sub32(value, cap), world.overflowStep)) : 1)
  timers.damageFactor = (damage * overflow(speed)) / overflow(hero.speed.uncapped)
  timers.interval = f32(1 / Math.min(speed, cap))
}

// cl::Update IL_0820-IL_084C: the product of the cooldown buffs the hero holds, each only while above 0.
function buffRate(timers: HeroTimers): number {
  const values = timers.buffValue
  let rate = 1
  for (let field = 0; field < values.length; field += 1) if (values[field] > 0) rate *= values[field]
  return rate
}

// The instant chance shares the hero holds (cl.warlockMasteryInstantCdChance while its window is open).
function heldChance(timers: HeroTimers): number {
  const chances = timers.buffInstant
  let chance = 0
  for (let field = 0; field < chances.length; field += 1) chance += chances[field]
  return chance
}

// After the tick: each open window counts down and clears its values and chance at 0, a live buff recomputing the live
// hit and attack interval (cl::Update IL_0917-IL_0AF4).
function countDownBuffs(world: SimWorld, hero: SimHero, timers: HeroTimers): void {
  const left = timers.buffLeft
  let open = 0
  let live = false
  for (let field = 0; field < left.length; field += 1) {
    if (!(left[field] > 0)) continue
    left[field] -= world.step
    if (left[field] > 0) {
      open += 1
      continue
    }
    live ||= timers.buffDamage[field] > 0 || timers.buffSpeed[field] > 0
    timers.buffValue[field] = 0
    timers.buffInstant[field] = 0
    timers.buffDamage[field] = 0
    timers.buffSpeed[field] = 0
    timers.buffSplash[field] = 0
  }
  if (live) liveStats(world, hero, timers)
  if (open > 0) return
  timers.buffValue = NO_BUFFS
  timers.buffLeft = NO_BUFFS
  timers.buffInstant = NO_BUFFS
  timers.buffDamage = NO_BUFFS
  timers.buffSpeed = NO_BUFFS
  timers.buffSplash = NO_BUFFS
}

/** The fields of a hero that holds no buff: empty, and never written (holdBuffs gives a hero its own before a cast writes). */
const NO_BUFFS: number[] = []

/**
 * One frame of a hero's skill timers (skill-timing.json timerOrder, cooldownSpeed buffRule): the active time; at its
 * end the instant roll with the chances the hero holds (cl::Update IL_03F9); the cooldown at the product of its
 * buffs once the active time is over; then each buff window counts down and clears its value and chance at 0
 * (cl::Update IL_0A32-IL_0AEE).
 */
export function runSkillTimers(state: SimState, hero: SimHero, timers: HeroTimers): void {
  const { step } = state.world
  if (timers.active > 0) {
    timers.active -= step
    if (timers.active <= 0) {
      timers.active = 0
      // cl::Update IL_018F, IL_0284, IL_037E, IL_03A1: the end of the active time recomputes the hero's own buffs.
      if (hero.self) liveStats(state.world, hero, timers)
      // cl::Update: the mastery accumulator is reset when the copy's own active time ends.
      timers.accumulator = 0
      const chance = timers.buffInstant.length > 0 ? hero.skill.instant + heldChance(timers) : hero.skill.instant
      if (chance > 0 && state.rng() < chance) timers.cooldown = 0
    }
  }
  // A hero that holds no buff has no buff fields (holdBuffs): its frames skip them.
  if (timers.buffLeft.length === 0) {
    if (timers.active <= 0 && timers.cooldown > 0) timers.cooldown -= step
    return
  }
  if (timers.active <= 0 && timers.cooldown > 0) timers.cooldown -= step * buffRate(timers)
  countDownBuffs(state.world, hero, timers)
}

/**
 * cl::bmo: the cast of a buff caster writes its buffs on every hero of its range, itself included, in team order: the
 * window (the caster's active time, just set), each value in the cast's order (a draw of [lo, hi] per target for the
 * necromancer), with the warlock's mastery the instant chance, and then the target's live hit and attack interval are
 * recomputed (cl::bkm).
 */
export function castBuffs(state: SimState, hero: SimHero): void {
  const cast = hero.buffCast
  if (!cast) return
  const window = state.heroes[hero.index].active
  for (const target of cast.targets) {
    const timers = state.heroes[target]
    holdBuffs(timers, state.world.buffFields)
    timers.buffLeft[cast.field] = window
    for (const value of cast.values) {
      const drawn = value.lo === value.hi ? value.lo : f32(value.lo + (value.hi - value.lo) * state.rng())
      if (value.stat === 'cooldown') timers.buffValue[cast.field] = drawn
      else if (value.stat === 'damage') timers.buffDamage[cast.field] = drawn
      else if (value.stat === 'splash') timers.buffSplash[cast.field] = drawn
      else timers.buffSpeed[cast.field] = drawn
    }
    if (cast.instant !== null) timers.buffInstant[cast.field] = cast.instant
    if (cast.live) liveStats(state.world, state.world.heroes[target], timers)
  }
}

const marked = (hero: SimHero, enemy: Enemy): boolean => hero.skill.markGroup >= 0 && enemy.marks[hero.skill.markGroup] >= 0

/** cl::bml: the enemy can be this hero's target. */
export function eligible(hero: SimHero, timers: HeroTimers, enemy: Enemy): boolean {
  if (enemy.state !== ALIVE || !inReach(hero.position, enemy.position, timers.range)) return false
  if (hero.skillHero && timers.cooldown <= 0) {
    if (marked(hero, enemy) && spent(enemy)) return false
  } else if (spent(enemy)) return false
  return !(hero.support && marked(hero, enemy))
}

/** cl::bmg with targetPriority 0: the eligible enemy with the smallest distanceToTower. */
function pickTarget(state: SimState, hero: SimHero, timers: HeroTimers): Enemy | null {
  let best: Enemy | null = null
  for (const enemy of state.enemies) {
    if ((best === null || enemy.distance < best.distance) && eligible(hero, timers, enemy)) best = enemy
  }
  if (best) timers.retarget = 0
  return best
}

// The mark of a cast on the target and on up to extraMarks unmarked enemies near it (list order).
function mark(state: SimState, hero: SimHero, target: Enemy): void {
  const group = hero.skill.markGroup
  target.marks[group] = hero.index
  let extra = hero.skill.extraMarks
  for (const enemy of state.enemies) {
    if (extra <= 0) return
    if (enemy === target || enemy.state !== ALIVE || enemy.marks[group] >= 0 || !inReach(target.position, enemy.position, hero.skill.extraRadius)) continue
    enemy.marks[group] = hero.index
    extra -= 1
  }
}

// An area or strikes cast: it lands after the wind-up, in place of the attack.
function castInstead(state: SimState, hero: SimHero, target: Enemy, damage: number): void {
  if (!(damage > 0)) return
  const base = { at: state.now + hero.delay, seq: state.seq++, hero: hero.index, fromKind: target.kind }
  queue(state, hero.skill.mode === 'area' ? { type: 'area', ...base } : { type: 'strike', ...base, targets: null, left: hero.skill.value })
}

// cl::bmo: one attack on the target, with the cast when the skill is ready.
function attack(state: SimState, hero: SimHero, timers: HeroTimers, target: Enemy): void {
  const { skill } = hero
  const damage = state.damage[hero.index][target.kind] * timers.damageFactor
  const before = { futureHp: target.futureHp, marked: marked(hero, target), ready: timers.cooldown <= 0 }
  const cast = before.ready && !before.marked
  const record = state.trace ? { index: hero.index, enemy: target.id, firedAt: state.now, landsAt: null as number | null, damage, cast, ...before } : null
  if (record) state.trace?.shots.push(record)
  if (cast) {
    timers.active = skill.activeTime
    timers.cooldown = skill.cooldown
    castBuffs(state, hero)
    // cl::bmo IL_0341, IL_0446, IL_1418, IL_1464: the cast recomputes the hero's own buffs.
    if (hero.self) liveStats(state.world, hero, timers)
    state.trace?.casts.push({ index: hero.index, at: state.now, enemy: target.id })
    if (skill.mode === 'mark') mark(state, hero, target)
    if (skill.mode === 'area' || skill.mode === 'strikes') return castInstead(state, hero, target, damage)
  }
  target.futureHp -= damage
  if (!(damage > 0)) return
  const distance = Math.hypot(target.position.x - hero.position.x, target.position.z - hero.position.z)
  const at = state.now + hero.delay + (distance / state.world.rules.projectileSpeed) * state.world.rules.speedEffect
  const castShot = cast && skill.mode === 'castShot'
  queue(state, { type: 'shot', at, seq: state.seq++, hero: hero.index, target, damage, multiplier: castShot ? skill.value : 1, radius: castShot ? skill.radius : 0 })
  if (record) record.landsAt = at
}

/** One frame of one hero. */
export function stepHero(state: SimState, hero: SimHero): void {
  const timers = state.heroes[hero.index]
  const { step, rules } = state.world
  runSkillTimers(state, hero, timers)
  timers.retarget += step
  let target = timers.target
  if (timers.retarget >= rules.speedEffect || target === null || target.state !== ALIVE) {
    timers.retarget = 0
    target = pickTarget(state, hero, timers)
    timers.target = target
    if (target === null) return
  }
  if (hero.support && timers.cooldown > 0) return
  timers.attack += step
  let fired = false
  while (timers.attack >= timers.interval) {
    fired = true
    timers.attack -= timers.interval
    if (!eligible(hero, timers, target)) {
      target = pickTarget(state, hero, timers)
      timers.target = target
      if (target === null) break
    }
    attack(state, hero, timers, target)
  }
  if (fired) timers.attack = 0
}
