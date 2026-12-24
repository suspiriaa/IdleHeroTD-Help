// The one-shot race (goals.json killRules.killShare, a modelChoice): the heroes whose single hit kills an
// enemy, and the mark heroes, played on a stream of such enemies by the game's attack, targeting and skill
// rules, in continuous time:
// - a hero's attack timer runs only while it has a target (cl::Update IL_0F2A-IL_0F49: no target, return;
//   IL_1044 timer += time); when it reaches the interval the hero attacks its target if that is still
//   eligible, else the eligible enemy cl::bmg picks, else none; either way the timer starts again from 0
//   (IL_105D-IL_10BC, IL_10CF-IL_10D8; goals-waves.json targeting attackTimer);
// - eligible (cl::bml, goals-waves.json targeting eligible): alive and in range; a hero of the cl::bmn
//   types with its skill ready skips only an enemy carrying its type's mark whose futureHp is spent; every
//   other hero skips any enemy whose futureHp is spent (by::zp); a Skill Support hero also skips an enemy
//   carrying its mark, and runs its timer only while its skill is ready;
// - an attack of a one-shot hero spends futureHp at once (cl::bmo IL_19D9) and its hit lands one flight
//   later (cl::bmp); a spent futureHp comes back futureHpReset game seconds after it was spent while the
//   enemy lives, and spending it again meanwhile does not restart that count (by::Update IL_035F-IL_03CD,
//   by.cs:3767-3779: hbn counts down only while futureHp is spent); the first hit to land kills;
// - with its skill ready an attack casts (skill-timing.json castRule), unless the hero marks and the
//   target carries its type's mark: a mark falls on the target and on up to the mastery's extra marks of
//   the unmarked live enemies near it; the skill is ready again after the active time and the cooldown
//   (skipped by the instant roll), and each hero starts at a point of that cycle drawn from the seed;
// - cl::bmg takes the eligible enemy with the smallest distanceToTower (refreshed once per distanceRefresh
//   game seconds), or none; it runs when the target dies and every gameSpeedEffect seconds, and a hero
//   with no target takes the first eligible enemy as soon as there is one;
// - a wave starts when the board is empty; its spawns, extra boss and lanes are those of race-waves.ts,
//   drawn from a fixed seed, so the race is deterministic. Every attack timer starts at 0, and the first
//   waves (the burn-in) are played but not counted, so that a hero that takes the kills over from another
//   early on counts as the one that keeps them;
// - the game updates in frames: with a frame time every event happens at the first frame boundary at or
//   after its time, and a hero's timer counts the frames in which it has a target during its update.
// - a cast that replaces the attack (skills-damage.json burst on enemiesInRangeAtCast, as the wave
//   simulation plays it) spends no futureHp and sends no projectile: an area hits every enemy in range
//   one wind-up later, strikes hit enemies drawn from those in range one by one; a cast shot that also
//   reaches the enemies near its target hits them where it lands.
// Left out: the hits of heroes that do not kill in one (the enemies of the race die to one-shot hits).
import { createRng } from '../rng'
import { pointAt } from './lanes'
import type { Lane } from './lanes'
import { CAST, ENTER, FILL, LAND, LEAK, READY, RETARGET, SPAWN, UNSPEND } from './race-queue'
import type { LaneRace, RaceActor, RaceEnemy as Enemy, RaceEvent, RaceHero as Hero, RaceOutcome, RaceRules, RaceSkill, RaceStream } from './race-queue'
import { RaceState } from './race-state'
import { waveSpawns } from './race-waves'

export type { LaneRace, RaceActor, RaceOutcome, RaceRules, RaceSkill, RaceStream } from './race-queue'

type Event = RaceEvent<Enemy, Hero>

// The event budget of a race (Race.budget): a race plays about three events per spawn and hero; the budget
// allows EVENTS_PER_SPAWN_HERO of them, and EVENTS_PER_HERO_STEP (a FILL and a RETARGET) per hero and step
// of the clock (a frame, or CONTINUOUS_STEP game seconds without one) over the longest the waves can last.
const EVENTS_PER_SPAWN_HERO = 1000
const EVENTS_PER_HERO_STEP = 2
const CONTINUOUS_STEP = 0.01

class Race extends RaceState {
  readonly heroes: Hero[]
  readonly result: Array<{ enemies: number; leaks: number; outcomes: Map<string, RaceOutcome> }>
  private wave = 0
  private left = 0
  private spawned = 0
  private readonly laneOf: ReadonlyArray<number>
  private readonly offsets: ReadonlyArray<ReadonlyArray<number>>
  private readonly rng: () => number
  private readonly groups: number

  constructor(actors: ReadonlyArray<RaceActor>, lanes: ReadonlyArray<Lane>, stream: RaceStream, rules: RaceRules) {
    super(lanes, stream, rules)
    const spawns = waveSpawns(stream, lanes.length, rules.frame)
    this.laneOf = spawns.lanes
    this.offsets = spawns.offsets
    this.rng = createRng(stream.seed + 1)
    this.groups = Math.max(0, ...actors.map((actor) => (actor.skill ? actor.skill.markGroup + 1 : 0)))
    this.heroes = actors.map((actor, place) => ({
      actor, place, exempt: actor.skill?.exempt ?? false, support: actor.support, group: actor.skill?.markGroup ?? -1,
      struck: [], timer: 0, since: 0, target: null, lastPick: 0, ready: false, readyVersion: 0,
      fillVersion: 0, fillAt: -1, retargetVersion: 0, retargetAt: -1, enterVersion: 0, enterAt: -1,
      times: actor.intervals.map((list) => list.map(([from, to]): [number, number] => [from / stream.speed, to / stream.speed])),
    }))
    this.result = lanes.map(() => ({ enemies: 0, leaks: 0, outcomes: new Map() }))
    for (const hero of this.heroes) {
      const { skill } = hero.actor
      if (skill) this.push((skill.activeTime + skill.cooldown) * (1 - this.rng()), READY, { hero, version: hero.readyVersion })
    }
  }

  startWave(at: number): void {
    const offsets = this.offsets[this.wave]
    for (const offset of offsets) {
      const lane = this.laneOf[this.spawned]
      const spawn = this.snap(at + offset)
      const enemy: Enemy = {
        wave: this.wave, lane, spawn, alive: false, spent: false, spentVersion: 0, marks: new Array<number>(this.groups).fill(-1),
      }
      this.spawned += 1
      this.push(enemy.spawn, SPAWN, { enemy })
    }
    this.left = offsets.length
  }

  // The hero's fill (while its timer runs) and retarget, each pushed again only when its time changes.
  schedule(hero: Hero, at: number): void {
    const fillAt = this.running(hero) ? this.snap(Math.max(at, hero.since + hero.actor.interval - hero.timer)) : -1
    if (fillAt !== hero.fillAt) {
      hero.fillVersion += 1
      hero.fillAt = fillAt
      if (fillAt >= 0) this.push(fillAt, FILL, { hero, version: hero.fillVersion }, hero.actor.index)
    }
    const retargetAt = hero.target ? this.snap(hero.lastPick + this.rules.retarget) : -1
    if (retargetAt !== hero.retargetAt) {
      hero.retargetVersion += 1
      hero.retargetAt = retargetAt
      if (retargetAt >= 0) this.push(retargetAt, RETARGET, { hero, version: hero.retargetVersion }, hero.actor.index)
    }
  }

  setTarget(hero: Hero, target: Enemy | null, at: number, hits = false): void {
    this.accrue(hero, this.counted(at, hits))
    hero.target = target
    hero.lastPick = at
    this.schedule(hero, at)
    if (!target) this.queueEnter(hero)
  }

  // Queues the next entry; with `only`, of that enemy, when it comes before the pending one.
  queueEnter(hero: Hero, only: Enemy | null = null): void {
    const at = this.nextEntry(hero, only)
    if (at === Infinity || (only && hero.enterAt >= 0 && at >= hero.enterAt)) return
    hero.enterVersion += 1
    hero.enterAt = at
    this.push(at, ENTER, { hero, version: hero.enterVersion })
  }

  // An idle hero has no eligible enemy: every change that can make one eligible (a spawn or entry into its
  // range, UNSPEND, its READY) offers it at once, so a death or a hit leaves the idle heroes idle.
  offer(enemy: Enemy, at: number): void {
    for (const hero of this.heroes) if (!hero.target && this.eligible(hero, enemy, at)) this.setTarget(hero, enemy, at)
  }

  // The mark of a cast on the target and on unmarked live enemies within the radius, in spawn order.
  mark(hero: Hero, target: Enemy, group: number, at: number): void {
    target.marks[group] = hero.actor.index
    let extra = hero.actor.skill?.extraMarks ?? 0
    if (extra <= 0) return
    const center = pointAt(this.lanes[target.lane], this.arcOf(target, at))
    const radius = hero.actor.skill?.extraRadius ?? 0
    for (const enemy of this.alive) {
      if (extra <= 0) return
      if (enemy === target || enemy.marks[group] >= 0) continue
      const point = pointAt(this.lanes[enemy.lane], this.arcOf(enemy, at))
      if (Math.hypot(point.x - center.x, point.z - center.z) > radius) continue
      enemy.marks[group] = hero.actor.index
      extra -= 1
    }
  }

  // An attack: a cast when the skill is ready, then the shot of a hero whose hit kills. Its futureHp comes
  // back only when the hit lands no sooner than the reset (else the hit kills it first).
  attack(hero: Hero, enemy: Enemy, at: number): void {
    const { skill } = hero.actor
    let cast = false
    if (skill && hero.ready && !this.marked(hero, enemy)) {
      this.accrue(hero, at)
      hero.ready = false
      cast = true
      const cooldown = this.rng() < skill.instant ? 0 : skill.cooldown
      hero.readyVersion += 1
      this.push(at + skill.activeTime + cooldown, READY, { hero, version: hero.readyVersion })
      if (skill.markGroup >= 0) this.mark(hero, enemy, skill.markGroup, at)
      if (skill.mode === 'area' || skill.mode === 'strikes') {
        hero.struck = []
        this.push(at + hero.actor.flight(0), CAST, { hero, version: skill.mode === 'area' ? 0 : skill.strikes })
        return
      }
    }
    if (!(cast && skill?.mode === 'castShot' ? hero.actor.castKills : hero.actor.kills)) return
    const point = pointAt(this.lanes[enemy.lane], this.arcOf(enemy, at))
    const lands = this.snap(at + hero.actor.flight(Math.hypot(hero.actor.position.x - point.x, hero.actor.position.z - point.z)))
    this.push(lands, LAND, { enemy, hero, version: cast && skill?.mode === 'castShot' ? 1 : 0 })
    if (enemy.spent) return
    enemy.spent = true
    enemy.spentVersion += 1
    const back = this.snap(at + this.rules.futureHpReset)
    if (lands >= back) this.push(back, UNSPEND, { enemy, version: enemy.spentVersion })
  }

  // The hits of a cast that replaces the attack: an area on every enemy in range, or one strike on an enemy
  // drawn from those in range at the first strike, the next one spread / strikes later.
  castHits(hero: Hero, at: number, left: number): void {
    const skill = hero.actor.skill as RaceSkill
    if (skill.mode === 'area') {
      if (hero.actor.castKills) for (const enemy of this.alive.filter((each) => this.inRange(hero, each, at))) this.end(enemy, at, hero, true)
      return
    }
    if (hero.struck.length === 0) hero.struck = this.alive.filter((each) => this.inRange(hero, each, at))
    if (hero.struck.length === 0) return
    const enemy = hero.struck[Math.floor(this.rng() * hero.struck.length)]
    if (enemy.alive && hero.actor.castKills) this.end(enemy, at, hero, true)
    if (left > 1) this.push(at + skill.spread / skill.strikes, CAST, { hero, version: left - 1 })
  }

  // A cast shot that reaches the enemies near its target hits them too, where it lands.
  splash(hero: Hero, target: Enemy, at: number): void {
    const radius = hero.actor.skill?.radius ?? 0
    if (radius <= 0 || !hero.actor.castKills) return
    const center = pointAt(this.lanes[target.lane], this.arcOf(target, at))
    for (const enemy of this.alive.filter((each) => each !== target)) {
      const point = pointAt(this.lanes[enemy.lane], this.arcOf(enemy, at))
      if (Math.hypot(point.x - center.x, point.z - center.z) <= radius) this.end(enemy, at, hero, true)
    }
  }

  fill(hero: Hero, at: number): void {
    this.accrue(hero, at)
    let target = hero.target
    if (target && !this.eligible(hero, target, at)) {
      target = this.pick(hero, at)
      if (target) hero.lastPick = at
    }
    hero.timer = 0
    hero.target = target
    if (target) this.attack(hero, target, at)
    this.schedule(hero, at)
    if (!hero.target) this.queueEnter(hero)
  }

  end(enemy: Enemy, at: number, killer: Hero | null, hits: boolean): void {
    enemy.alive = false
    this.alive.splice(this.alive.indexOf(enemy), 1)
    const lane = enemy.wave >= this.stream.burnIn ? this.result[enemy.lane] : null
    if (!lane) {
      // a wave before the burn-in ends: played, not counted
    } else if (killer) {
      lane.enemies += 1
      const marks = enemy.marks.filter((holder) => holder >= 0)
      const key = `${killer.actor.index}|${marks.join(',')}`
      const known = lane.outcomes.get(key) ?? { killer: killer.actor.index, marks, kills: 0, arc: 0 }
      known.kills += 1
      known.arc += this.arcOf(enemy, at)
      lane.outcomes.set(key, known)
    } else {
      lane.enemies += 1
      lane.leaks += 1
    }
    for (const hero of this.heroes) if (hero.target === enemy) this.setTarget(hero, this.pick(hero, at), at, hits)
    if (enemy.wave === this.wave) {
      this.left -= 1
      if (this.left === 0 && this.wave + 1 < this.offsets.length) {
        this.wave += 1
        this.startWave(at)
      }
    }
  }

  step(event: Event): void {
    const { at } = event
    const enemy = event.enemy as Enemy
    const hero = event.hero as Hero
    this.now = at
    this.kind = event.kind
    switch (event.kind) {
      case SPAWN:
        enemy.alive = true
        this.alive.push(enemy)
        this.push(enemy.spawn + this.lanes[enemy.lane].length / this.stream.speed, LEAK, { enemy })
        for (const each of this.heroes) if (!each.target) this.queueEnter(each, enemy)
        this.offer(enemy, at)
        break
      case LEAK:
        if (enemy.alive) this.end(enemy, at, null, false)
        break
      case UNSPEND:
        if (!enemy.alive || enemy.spentVersion !== event.version) break
        enemy.spent = false
        this.offer(enemy, at)
        for (const each of this.heroes) if (!each.target) this.queueEnter(each, enemy)
        break
      case ENTER:
        if (hero.enterVersion !== event.version) break
        hero.enterAt = -1
        if (hero.target) break
        if (this.entersNow(hero, at)) this.setTarget(hero, this.pick(hero, at), at)
        else this.queueEnter(hero)
        break
      case READY:
        if (hero.readyVersion !== event.version) break
        this.accrue(hero, this.counted(at, false))
        hero.ready = true
        if (hero.target) this.schedule(hero, at)
        else {
          const target = this.pick(hero, at)
          if (target) this.setTarget(hero, target, at)
          else this.queueEnter(hero)
        }
        break
      case RETARGET:
        if (hero.retargetVersion !== event.version) break
        hero.retargetAt = -1
        this.setTarget(hero, this.pick(hero, at), at)
        break
      case FILL:
        if (hero.fillVersion !== event.version) break
        hero.fillAt = -1
        if (hero.target) this.fill(hero, at)
        break
      case CAST:
        this.castHits(hero, at, event.version ?? 0)
        break
      default:
        if (!enemy.alive) break
        if (event.version === 1) this.splash(hero, enemy, at)
        this.end(enemy, at, hero, true)
    }
  }

  // An upper bound of the events of the race, the waves lasting their last spawn and the longest lane each
  // (every enemy walking to the end). A race past it is stuck (a timer that never runs out, an event that
  // keeps coming back at the same time): it stops with an error, never with a value.
  budget(): number {
    const walk = Math.max(...this.lanes.map((lane) => lane.length)) / this.stream.speed
    const seconds = this.offsets.reduce((sum, offsets) => sum + (offsets[offsets.length - 1] ?? 0) + walk, 0)
    const step = this.rules.frame > 0 ? this.rules.frame : CONTINUOUS_STEP
    const heroes = this.heroes.length
    return EVENTS_PER_SPAWN_HERO * this.laneOf.length * (heroes + 1) + EVENTS_PER_HERO_STEP * heroes * Math.ceil(seconds / step)
  }

  run(): LaneRace[] {
    this.startWave(0)
    const budget = this.budget()
    let played = 0
    while (this.queue.size > 0 && (this.wave + 1 < this.offsets.length || this.left > 0)) {
      played += 1
      if (played > budget) {
        throw new Error(`one-shot race: more than ${budget} events for ${this.laneOf.length} spawns and ${this.heroes.length} heroes; a timer or an event does not advance`)
      }
      this.step(this.queue.pop())
    }
    return this.result.map((lane) => ({
      enemies: lane.enemies,
      leaks: lane.leaks,
      outcomes: [...lane.outcomes.values()].map((entry) => ({ ...entry, arc: entry.arc / entry.kills })),
    }))
  }
}

/** Plays the stream and returns how the enemies of each lane ended. */
export function oneShotRace(actors: ReadonlyArray<RaceActor>, lanes: ReadonlyArray<Lane>, stream: RaceStream, rules: RaceRules): LaneRace[] {
  return new Race(actors, lanes, stream, rules).run()
}
