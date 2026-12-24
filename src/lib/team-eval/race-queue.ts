// The shapes and the event queue of the one-shot race (one-shot-race.ts).
import type { Interval } from './lanes'
import type { SpawnStream } from './race-waves'
import type { GroundPosition } from './types'

/** The skill of a race hero. */
export interface RaceSkill {
  activeTime: number
  /** Cooldown in game seconds at its speed. */
  cooldown: number
  /** Share of casts whose cooldown the instant roll skips. */
  instant: number
  /** cl::bmn type: no overkill guard while the skill is ready. */
  exempt: boolean
  /** Index of its mark hero type; -1 for a skill that does not mark. */
  markGroup: number
  extraMarks: number
  extraRadius: number
  /** How a cast hits: as a plain attack, an area, strikes, or a shot that also reaches enemies near its target. */
  mode: 'plain' | 'area' | 'strikes' | 'castShot'
  /** Number of strikes, the game seconds they are spread over, and the radius of a cast shot. */
  strikes: number
  spread: number
  radius: number
}

/** A hero of the race. */
export interface RaceActor {
  /** Team index. */
  index: number
  /** Game seconds between attacks; 0 attacks as soon as it has a target. */
  interval: number
  position: GroundPosition
  /** Covered intervals of each lane. */
  intervals: ReadonlyArray<ReadonlyArray<Interval>>
  /** Game seconds from the attack to the hit landing on an enemy `distance` away. */
  flight: (distance: number) => number
  /** Its hit kills the enemy in one; `castKills`: the hit of its cast does. */
  kills: boolean
  castKills: boolean
  support: boolean
  skill: RaceSkill | null
}

/**
 * The enemies the race plays: one kind and its walk speed, the spawns of its waves (race-waves.ts), the
 * first waves played and not counted, and the seed of the lane draw (+ 1 the skill draws, + 2 the extra
 * boss draws).
 */
export interface RaceStream extends SpawnStream {
  speed: number
  burnIn: number
}

/** goals-waves.json constants of the race, game seconds. */
export interface RaceRules {
  retarget: number
  distanceRefresh: number
  futureHpReset: number
  /** Game seconds per frame: every event happens at the first frame boundary at or after its time; 0 for none. */
  frame: number
}

/** The kills of one killer with one set of marks on one lane. */
export interface RaceOutcome {
  killer: number
  /** Team indices of the heroes whose marks the enemies carried, one per mark hero type. */
  marks: number[]
  kills: number
  /** Mean arc length of the deaths. */
  arc: number
}

/** How the enemies of one lane ended in the race. */
export interface LaneRace {
  enemies: number
  leaks: number
  outcomes: RaceOutcome[]
}

/** An enemy while the race plays it. */
export interface RaceEnemy {
  wave: number
  lane: number
  spawn: number
  alive: boolean
  spent: boolean
  spentVersion: number
  /** The hero holding each mark type's mark; -1 for none. */
  marks: number[]
}

/**
 * A hero while the race plays it. Each kind of pending event has a version (an older event is dropped) and,
 * for the ones kept one at a time, its time (-1 for none).
 */
export interface RaceHero {
  actor: RaceActor
  /** Its place in the race's hero list. */
  place: number
  /** Its skill's cl::bmn exemption, its Skill Support setting and its mark type (-1 for none). */
  exempt: boolean
  support: boolean
  group: number
  /** The enemies the strikes of the cast in progress are drawn from. */
  struck: RaceEnemy[]
  timer: number
  since: number
  target: RaceEnemy | null
  lastPick: number
  ready: boolean
  readyVersion: number
  fillVersion: number
  fillAt: number
  retargetVersion: number
  retargetAt: number
  /** The one pending entry of a live enemy into its range while it has no target. */
  enterVersion: number
  enterAt: number
  /** Arrival times (game seconds after the spawn) of the covered intervals of each lane. */
  times: Array<Array<[number, number]>>
}

// Event kinds; inside one instant they run in this order, as a frame runs them: the enemies, the skill
// timers and the heroes in team order, then the hits.
export const SPAWN = 0
export const LEAK = 1
export const UNSPEND = 2
export const ENTER = 3
export const READY = 4
export const RETARGET = 5
export const FILL = 6
export const CAST = 7
export const LAND = 8

export interface RaceEvent<E, H> {
  at: number
  kind: number
  order: number
  enemy?: E
  hero?: H
  version?: number
}

const before = <E, H>(a: RaceEvent<E, H>, b: RaceEvent<E, H>): boolean =>
  a.at < b.at || (a.at === b.at && (a.kind < b.kind || (a.kind === b.kind && a.order < b.order)))

/** A binary heap of events, earliest first. */
export class EventQueue<E, H> {
  private items: Array<RaceEvent<E, H>> = []
  get size(): number { return this.items.length }
  push(event: RaceEvent<E, H>): void {
    const items = this.items
    let i = items.length
    items.push(event)
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!before(event, items[parent])) break
      items[i] = items[parent]
      i = parent
    }
    items[i] = event
  }
  pop(): RaceEvent<E, H> {
    const items = this.items
    const top = items[0]
    const last = items.pop() as RaceEvent<E, H>
    const size = items.length
    if (size > 0) {
      let i = 0
      for (;;) {
        const left = 2 * i + 1
        if (left >= size) break
        const child = left + 1 < size && before(items[left + 1], items[left]) ? left + 1 : left
        if (!before(items[child], last)) break
        items[i] = items[child]
        i = child
      }
      items[i] = last
    }
    return top
  }
}
