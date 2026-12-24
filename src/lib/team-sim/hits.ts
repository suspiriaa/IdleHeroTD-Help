// The hits of the simulation (by::zt): a hit on an enemy that is dead or gone does nothing (a projectile
// that lands on one is wasted); otherwise crit is rolled on impact (crit, then super, then ultra), the
// damage-taken aura of the enemy's last aura evaluation multiplies it, the result is rounded by
// BigDouble::cfc, and the hero whose hit takes the HP to 0 gets the kill. futureHp follows the HP down.
// At the death the enemy's tags are evaluated once more: the death-read auras active with the enemy in
// range, and the marks it carries. Casts that replace the attack (area and strikes) and the cast shot's
// neighbours hit the way skills-damage.json states. A projectile also splashes (skills.json liveBuffs splash):
// with a share above 0 every other living enemy within the radius of the target takes share x the hit with the
// same crit, and the target takes share x the hit when that is more.
import { bigRoundValue } from '../team-eval/big'
import { add32 } from '../team-eval/f32'
import { inReach } from '../team-eval/geometry'
import type { RealizedTags } from '../team-eval/kill-share'
import { splashShare } from './splash'
import { ALIVE, DEAD, DEAD_SHARE } from './state'
import type { Enemy, HitEvent, SimState } from './state'

export const EMPTY_TAGS: RealizedTags = Object.freeze({ auras: Object.freeze([]), marks: Object.freeze([]) })

/** The crit factor of one hit: rolled crit, super, ultra and divine (each only after the one before). */
export function critFactor(state: Pick<SimState, 'rng' | 'world'>, hero: number): number {
  const { crit, critDamage } = state.world.heroes[hero]
  if (!(crit[0] > 0) || state.rng() >= crit[0]) return 1
  if (!(crit[1] > 0) || state.rng() >= crit[1]) return critDamage[0]
  if (!(crit[2] > 0) || state.rng() >= crit[2]) return critDamage[0] * critDamage[1]
  if (!(crit[3] > 0) || state.rng() >= crit[3]) return critDamage[0] * critDamage[1] * critDamage[2]
  return critDamage[0] * critDamage[1] * critDamage[2] * critDamage[3]
}

const inAura = (state: SimState, index: number, enemy: Enemy): boolean => {
  const hero = state.world.heroes[index]
  return state.heroes[index].active > 0 && inReach(hero.position, enemy.position, state.heroes[index].range)
}

/** skills.json duplicateRules max: the largest damage-taken factor among the active auras over the enemy now. */
export function curseFactor(state: SimState, enemy: Enemy): number {
  let factor = 1
  for (const index of state.world.curseHeroes) if (inAura(state, index, enemy)) factor = Math.max(factor, state.world.heroes[index].skill.value)
  return factor
}

/**
 * The mastery accumulators at a death (by::bag, then by::zt IL_31B2-IL_3423): the enemy reads the largest
 * accumulator of the active copies covering it; then each of those copies adds the step while below
 * step × cap (float32). A copy that is inactive or whose range does not cover the death is skipped
 * (by::zt IL_323C-IL_325A). Leaves the tags as they are on a team without one.
 */
function readAndGrow(state: SimState, tags: RealizedTags): RealizedTags {
  if (state.world.accumulators.length === 0 || tags === EMPTY_TAGS) return tags
  const mastery: Record<string, number> = {}
  for (const acc of state.world.accumulators) {
    const covering = acc.copies.filter((index) => tags.auras.includes(index))
    mastery[acc.heroId] = covering.reduce((largest, index) => Math.max(largest, state.heroes[index].accumulator), 0)
    for (const index of covering) {
      const timers = state.heroes[index]
      if (timers.accumulator < acc.limit) timers.accumulator = add32(timers.accumulator, acc.step)
    }
  }
  return { ...tags, mastery }
}

function realizedTags(state: SimState, enemy: Enemy): RealizedTags {
  const auras = state.world.auraHeroes.filter((index) => inAura(state, index, enemy))
  const marks = enemy.marks.filter((marker) => marker >= 0)
  return readAndGrow(state, auras.length === 0 && marks.length === 0 ? EMPTY_TAGS : { auras, marks })
}

function kill(state: SimState, enemy: Enemy, hero: number, oneShot: boolean): void {
  enemy.state = DEAD
  state.pending -= 1
  state.records.push({
    id: enemy.id, wave: enemy.wave, kind: state.world.kinds[enemy.kind].id, lane: enemy.lane, spawnedAt: enemy.spawnedAt, endedAt: state.now,
    killer: hero, arc: enemy.arc, point: { x: enemy.position.x, z: enemy.position.z }, oneShot, realized: realizedTags(state, enemy),
  })
}

/**
 * BigDouble::cfc of a hit given as a share of the HP of enemy kind `kind`, back as a share. The rounding
 * works on the plain value (share × HP); a hit of 1e17 or more, or beyond the double range, is kept.
 */
export function roundHit(state: Pick<SimState, 'world'>, kind: number, share: number): number {
  if (!(share > 0) || share === Infinity) return share
  const scale = 10 ** state.world.kinds[kind].hpLog10
  const absolute = share * scale
  if (!Number.isFinite(absolute)) return share
  const rounded = bigRoundValue(absolute)
  return rounded === absolute ? share : rounded / scale
}

/**
 * One hit of `damage` (a share of the enemy's HP before crit) by team index `hero`; `rolled` is the crit
 * factor when it was already rolled for this impact. Returns the crit factor used, or 0 when the enemy
 * was not there to hit.
 */
export function land(state: SimState, hero: number, enemy: Enemy, damage: number, rolled?: number): number {
  if (enemy.state !== ALIVE) return 0
  const crit = rolled ?? critFactor(state, hero)
  const full = enemy.hp === 1
  enemy.hp -= roundHit(state, enemy.kind, damage * crit * enemy.curse)
  if (enemy.hp < enemy.futureHp) enemy.futureHp = enemy.hp
  if (enemy.hp <= DEAD_SHARE) kill(state, enemy, hero, full)
  return crit
}

/** The spawned living enemies inside a hero's live range. */
export function enemiesInRange(state: SimState, hero: number): Enemy[] {
  const { position } = state.world.heroes[hero]
  const { range } = state.heroes[hero]
  return state.enemies.filter((enemy) => enemy.state === ALIVE && inReach(position, enemy.position, range))
}

// The other living enemies within `radius` of the target.
const around = (state: SimState, target: Enemy, radius: number): Enemy[] =>
  state.enemies.filter((enemy) => enemy !== target && enemy.state === ALIVE && inReach(target.position, enemy.position, radius))

// A projectile: wasted on an enemy that is gone; a cast shot also hits the enemies near its target with the same
// damage (rescaled to their HP) and the same crit; then the splash (by::zt IL_11B1-IL_127A): share x the hit on the
// enemies within the splash radius, the same crit, and on the target when that is more (IL_1216-IL_1222).
function landShot(state: SimState, event: Extract<HitEvent, { type: 'shot' }>): void {
  const { target } = event
  if (target.state !== ALIVE) {
    state.wasted += 1
    return
  }
  const hit = event.damage * event.multiplier
  const share = splashShare(state, event.hero)
  const near = event.radius > 0 ? around(state, target, event.radius) : []
  const splashed = share > 0 ? around(state, target, state.world.splash.radius) : []
  const crit = land(state, event.hero, target, share > 1 ? hit * share : hit)
  const { hpRatio } = state.world
  for (const enemy of near) land(state, event.hero, enemy, hit * hpRatio[target.kind][enemy.kind], crit)
  for (const enemy of splashed) land(state, event.hero, enemy, hit * share * hpRatio[target.kind][enemy.kind], crit)
}

function landStrike(state: SimState, event: Extract<HitEvent, { type: 'strike' }>): void {
  const { skill } = state.world.heroes[event.hero]
  const targets = event.targets ?? enemiesInRange(state, event.hero)
  if (targets.length === 0) return
  const enemy = targets[Math.floor(state.rng() * targets.length)]
  // A strike reads the hero's live hit when it lands (cl.damage, with the live buffs it holds then).
  const hit = state.damage[event.hero][event.fromKind] * state.heroes[event.hero].damageFactor
  land(state, event.hero, enemy, hit * skill.strikeValue * state.world.hpRatio[event.fromKind][enemy.kind])
  if (event.left > 1) queue(state, { ...event, at: event.at + skill.spread / skill.value, seq: state.seq++, targets, left: event.left - 1 })
}

function landEvent(state: SimState, event: HitEvent): void {
  if (event.type === 'shot') landShot(state, event)
  else if (event.type === 'strike') landStrike(state, event)
  else {
    const { skill } = state.world.heroes[event.hero]
    const base = state.damage[event.hero][event.fromKind] * state.heroes[event.hero].damageFactor * skill.value
    for (const enemy of enemiesInRange(state, event.hero)) land(state, event.hero, enemy, base * state.world.hpRatio[event.fromKind][enemy.kind])
  }
}

/** Adds a hit to the queue; `seq` orders hits due at the same time. */
export function queue(state: SimState, event: HitEvent): void {
  state.events.push(event)
}

/** Lands every hit due by now, earliest first (queue order on a tie). */
export function landDue(state: SimState): void {
  for (;;) {
    let next = -1
    for (let i = 0; i < state.events.length; i += 1) {
      const event = state.events[i]
      if (event.at > state.now) continue
      if (next < 0 || event.at < state.events[next].at || (event.at === state.events[next].at && event.seq < state.events[next].seq)) next = i
    }
    if (next < 0) return
    const [event] = state.events.splice(next, 1)
    landEvent(state, event)
  }
}

/** After the last wave: the projectiles still flying land on enemies that are gone. */
export function drain(state: SimState): void {
  for (const event of state.events) if (event.type === 'shot' && event.target.state !== ALIVE) state.wasted += 1
  state.events = []
}
