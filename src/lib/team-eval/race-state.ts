// The state of the one-shot race (one-shot-race.ts) and what its rules read of it: the clock and the event
// queue (events at frame boundaries), where an enemy is, which enemies a hero may target and which one it
// picks, its attack timer, and when an idle hero next sees an enemy walk into its range.
import type { Lane } from './lanes'
import { ENTER, EventQueue, SPAWN } from './race-queue'
import type { RaceEnemy as Enemy, RaceEvent, RaceHero as Hero, RaceRules, RaceStream } from './race-queue'

type Event = RaceEvent<Enemy, Hero>

/** Closer than this in game seconds counts as inside a range or past a refresh (rounding of arrival times). */
export const SAME_TIME = 1e-9

export class RaceState {
  readonly queue = new EventQueue<Enemy, Hero>()
  readonly alive: Enemy[] = []
  protected order = 0
  /** The time and kind of the event being handled. */
  protected now = 0
  protected kind = SPAWN

  constructor(readonly lanes: ReadonlyArray<Lane>, readonly stream: RaceStream, readonly rules: RaceRules) {}

  /** The first frame boundary at or after a time (the time itself without a frame time). */
  snap(at: number): number {
    const { frame } = this.rules
    return frame > 0 ? Math.ceil(at / frame - SAME_TIME) * frame : at
  }

  push(at: number, kind: number, data: Omit<Event, 'at' | 'kind' | 'order'>, rank = this.order++): void {
    const event = data as Event
    event.at = this.snap(at)
    event.kind = kind
    event.order = rank
    this.queue.push(event)
  }

  arcOf(enemy: Enemy, at: number): number { return this.stream.speed * (at - enemy.spawn) }

  inRange(hero: Hero, enemy: Enemy, at: number): boolean {
    const age = at - enemy.spawn
    const spans = hero.times[enemy.lane]
    for (let i = 0; i < spans.length; i += 1) if (age >= spans[i][0] - SAME_TIME && age <= spans[i][1] + SAME_TIME) return true
    return false
  }

  marked(hero: Hero, enemy: Enemy): boolean { return hero.group >= 0 && enemy.marks[hero.group] >= 0 }

  eligible(hero: Hero, enemy: Enemy, at: number): boolean {
    if (!enemy.alive || !this.inRange(hero, enemy, at)) return false
    const marked = this.marked(hero, enemy)
    if (hero.exempt && hero.ready) {
      if (marked && enemy.spent) return false
    } else if (enemy.spent) return false
    return !(hero.support && marked)
  }

  distanceToTower(enemy: Enemy, at: number): number {
    const age = at - enemy.spawn
    const seen = this.rules.distanceRefresh > 0 ? this.rules.distanceRefresh * Math.floor(age / this.rules.distanceRefresh + SAME_TIME) : age
    return this.lanes[enemy.lane].length - this.stream.speed * seen
  }

  pick(hero: Hero, at: number): Enemy | null {
    let best: Enemy | null = null
    let distance = Infinity
    for (let i = 0; i < this.alive.length; i += 1) {
      const enemy = this.alive[i]
      if (!this.eligible(hero, enemy, at)) continue
      const d = this.distanceToTower(enemy, at)
      if (d < distance) {
        distance = d
        best = enemy
      }
    }
    return best
  }

  running(hero: Hero): boolean { return hero.target !== null && (!hero.support || hero.ready) }

  // The timer counts a frame when the hero has a target during its own update: a target taken or lost in
  // the update of a frame counts from that frame or up to the frame before it (`at` less a frame), one
  // lost to a hit at the end of a frame counts up to that frame (`hits`).
  counted(at: number, hits: boolean): number { return hits ? at : at - this.rules.frame }

  accrue(hero: Hero, upTo: number): void {
    const to = Math.max(upTo, hero.since)
    if (this.running(hero)) hero.timer += to - hero.since
    hero.since = to
  }

  // An idle hero waits for the next entry into its range of a live enemy it may take (an entry at the lane
  // start is a spawn): one pending ENTER per hero, at the first entry still to come. An enemy it may not
  // take (spent, or carrying the mark it skips) becomes one only by UNSPEND or, for a hero exempt while
  // ready, by READY: both queue the entries again.
  ahead(at: number): boolean { return at > this.now || (at === this.now && this.kind < ENTER) }

  mayTake(hero: Hero, enemy: Enemy): boolean {
    const marked = this.marked(hero, enemy)
    if (hero.support && marked) return false
    return !enemy.spent || (hero.exempt && hero.ready && !marked)
  }

  entryOf(hero: Hero, enemy: Enemy, best: number): number {
    if (!this.mayTake(hero, enemy)) return best
    const spans = hero.times[enemy.lane]
    for (let i = 0; i < spans.length; i += 1) {
      if (!(spans[i][0] > 0)) continue
      const at = this.snap(enemy.spawn + spans[i][0])
      if (at < best && this.ahead(at)) best = at
    }
    return best
  }

  nextEntry(hero: Hero, only: Enemy | null): number {
    if (only) return this.entryOf(hero, only, Infinity)
    let best = Infinity
    for (let i = 0; i < this.alive.length; i += 1) best = this.entryOf(hero, this.alive[i], best)
    return best
  }

  entersNow(hero: Hero, at: number): boolean {
    for (let i = 0; i < this.alive.length; i += 1) {
      const enemy = this.alive[i]
      const spans = hero.times[enemy.lane]
      for (let j = 0; j < spans.length; j += 1) if (spans[j][0] > 0 && this.snap(enemy.spawn + spans[j][0]) === at) return true
    }
    return false
  }
}
