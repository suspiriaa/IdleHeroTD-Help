// The casts of the aura and mark heroes on the waves the team plays. A cast comes on the first attack after
// the cooldown (skill-timing.json castRule), and a hero attacks only while it has a target: its attack
// timer runs only then (goals-waves.json targeting attackTimer). With its skill ready an aura or mark hero
// is exempt from the overkill guard (targeting skillReady: every one of them is a cl::bmn type), so it has a
// target whenever a live enemy is in its range. The wait W of skill-power.json symbols.W (its modelChoice)
// is therefore the time from the end of the cooldown until the hero has had a target for the rest of its
// attack interval:
// - the targets come from the waves the race counts (race-waves.ts spawns, extra bosses and lanes of each
//   start phase, one wave after the other), each enemy alive from its spawn to the mean death arc of its
//   lane (kill-share.ts outcomes of the main enemy kind);
// - the timer left at the end of the cooldown: a hero that fires on every enemy it kills has its timer at
//   a uniform point of its interval for the share interval × kills per second of the time (cycling), else
//   at 0 (its timer starts again from 0 after each attack and does not run without a target), so it needs
//   interval × (1 − cycling / 2) of target time;
// - W is the mean over the ready times of skill-power.json symbols.W.modelChoice.samples spread evenly over
//   the stream (taken as periodic).
// The same stream gives the extra marks a cast finds: the live enemies within the mastery radius of the
// target (the leading live enemy in range at the cast), at most the extra marks of the mastery.
// A timing depends only on the stream (timeline) and on the hero's numbers: it is kept per timeline and
// hero, across teams.
import { buffedSkill } from './cooldown-buffs'
import { coverIntervals, pointAt } from './lanes'
import type { Lane } from './lanes'
import { masteryOf } from './mastery'
import { phaseSeed } from './race-roster'
import type { RaceConfig } from './race-setup'
import { waveSpawns } from './race-waves'
import { uptimeOf } from './skill'
import type { TableIndex } from './tables'
import type { TeamKills } from './team-kills'
import type { GroundPosition } from './types'

interface StreamEnemy {
  lane: number
  spawn: number
  end: number
}

/** The stream a timing is measured on. */
export interface Timeline {
  enemies: StreamEnemy[]
  /** Game seconds the stream lasts: the end of its last wave. */
  horizon: number
  speed: number
  waves: number
}

/** The timing of one aura or mark hero. */
export interface TagTiming {
  /** Share of time active (window) or casts per second (castRate), with W measured on the stream. */
  uptime: number
  /** Expected enemies marked by a cast besides its target. */
  extraMarks: number
}

/** The ready times spread over the stream to measure W (skill-power.json symbols.W.modelChoice.samples). */
function readySamples(tables: TableIndex): number {
  const samples = tables.skillPower.symbols.W?.modelChoice?.samples
  if (!Number.isInteger(samples) || (samples as number) < 1) throw new Error('skill-power.json symbols.W.modelChoice has no whole samples')
  return samples as number
}

interface MasteryView { mastery: Record<string, { also?: Array<{ applies: string; radius?: { value: number } }> }> }

// The mean death arc of each lane for the main enemy kind of the waves (the first normal one); a lane no
// outcome reaches ends at its length.
function deathArcs(kills: TeamKills): { speed: number; arcs: number[] } {
  const main = kills.enemies.find((entry) => entry.enemy.enemyClass === 'normal') ?? kills.enemies[0]
  const arcs = kills.lanes.map((lane, at) => {
    let weight = 0
    let sum = 0
    for (const kill of main.kills) {
      if (kill.lane !== at) continue
      weight += kill.weight
      sum += kill.weight * kill.arc
    }
    return weight > 0 ? sum / weight : lane.length
  })
  return { speed: main.enemy.speed, arcs }
}

// The stream of the counted waves of every start phase, one wave after the other.
function timelineOf(kills: TeamKills, speed: number, arcs: ReadonlyArray<number>): Timeline {
  const { race } = kills.delay
  const enemies: StreamEnemy[] = []
  let start = 0
  let waves = 0
  kills.stream.phases.forEach((counts, phase) => {
    const { stream } = kills
    const spawns = waveSpawns({ ...stream, counts, seed: phaseSeed(race, phase) }, kills.lanes.length, race.rules.frame)
    let drawn = 0
    spawns.offsets.forEach((offsets, wave) => {
      const counted = wave >= race.burnIn
      let last = start
      for (const offset of offsets) {
        const lane = spawns.lanes[drawn++]
        if (!counted) continue
        const end = start + offset + arcs[lane] / speed
        enemies.push({ lane, spawn: start + offset, end })
        last = Math.max(last, end)
      }
      if (!counted) return
      start = last
      waves += 1
    })
  })
  return { enemies, horizon: start, speed, waves }
}

// The times a live enemy is in the hero's range, joined and in order.
function availability(lanes: ReadonlyArray<Lane>, position: GroundPosition, range: number, timeline: Timeline): Array<[number, number]> {
  const covers = lanes.map((lane) => coverIntervals(lane, position, range))
  const raw: Array<[number, number]> = []
  for (const enemy of timeline.enemies) {
    for (const [from, to] of covers[enemy.lane]) {
      const a = enemy.spawn + from / timeline.speed
      const b = Math.min(enemy.spawn + to / timeline.speed, enemy.end)
      if (b > a) raw.push([a, b])
    }
  }
  raw.sort((x, y) => x[0] - y[0])
  const joined: Array<[number, number]> = []
  for (const [a, b] of raw) {
    const last = joined[joined.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else joined.push([a, b])
  }
  return joined
}

// Game seconds from `from` until `need` seconds of the periodic availability have passed; every lap of
// `horizon` seconds holds `total` of it.
function waitFrom(spans: ReadonlyArray<[number, number]>, horizon: number, total: number, from: number, need: number): number {
  if (need <= 0) return 0
  let laps = Math.floor(need / total)
  let left = need - laps * total
  if (left <= 0) {
    laps -= 1
    left = total
  }
  for (let lap = 0; lap < 3; lap += 1) {
    for (const [a, b] of spans) {
      const start = Math.max(a + lap * horizon, from)
      const end = b + lap * horizon
      if (end <= start) continue
      if (end - start >= left) return laps * horizon + start + left - from
      left -= end - start
    }
  }
  return Infinity
}

// The leading live enemy in range at `at` and the live enemies within `radius` of it, others than it.
function neighboursAt(lanes: ReadonlyArray<Lane>, position: GroundPosition, range: number, timeline: Timeline, at: number, radius: number): number {
  const live = timeline.enemies.filter((enemy) => enemy.spawn <= at && at < enemy.end)
  let target: { x: number; z: number } | null = null
  let distance = Infinity
  const points = live.map((enemy) => ({ enemy, point: pointAt(lanes[enemy.lane], timeline.speed * (at - enemy.spawn)) }))
  for (const { enemy, point } of points) {
    const left = lanes[enemy.lane].length - timeline.speed * (at - enemy.spawn)
    if (left < distance && Math.hypot(point.x - position.x, point.z - position.z) <= range) {
      distance = left
      target = point
    }
  }
  if (!target) return 0
  const center = target
  return points.filter(({ point }) => point !== center && Math.hypot(point.x - center.x, point.z - center.z) <= radius).length
}

/** What the timing of a hero reads besides the timeline. */
interface HeroInputs {
  position: GroundPosition
  range: number
  interval: number
  /** Enemies it kills per wave. */
  killed: number
  extraMarks: number
  radius: number
}

function inputsOf(kills: TeamKills, index: number): HeroInputs {
  const hero = kills.heroes[index]
  const env = kills.envs[index]
  let killed = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) for (const { index: killer, share } of kill.shares) if (killer === index) killed += enemy.perWave * kill.weight * share
  }
  const radius = (env.ctx.models.skillMastery as unknown as MasteryView).mastery[hero.heroId]?.also?.find((entry) => entry.applies === 'extraMarks')?.radius?.value ?? 0
  return { position: kills.positions[index], range: hero.rangeWorld, interval: kills.delay.interval(hero.attackSpeed), killed, extraMarks: masteryOf(env, hero).extraMarks, radius }
}

// The sum of the waits W over the ready samples (each cast time handed to `atCast`); null when no live enemy comes
// into the hero's range.
function waitSum(kills: TeamKills, index: number, timeline: Timeline, inputs: HeroInputs, atCast?: (at: number) => void): number | null {
  const { position, range, interval, killed } = inputs
  const spans = availability(kills.lanes, position, range, timeline)
  const total = spans.reduce((sum, [a, b]) => sum + (b - a), 0)
  if (!(total > 0) || !(timeline.horizon > 0)) return null
  const cycling = Math.min(1, (killed * timeline.waves * interval) / timeline.horizon)
  const need = interval * (1 - cycling / 2)
  const samples = readySamples(kills.envs[index].tables)
  let wait = 0
  for (let k = 0; k < samples; k += 1) {
    const ready = (timeline.horizon * (k + 0.5)) / samples
    const w = waitFrom(spans, timeline.horizon, total, ready, need)
    wait += w
    atCast?.((ready + w) % timeline.horizon)
  }
  return wait
}

function timingOf(kills: TeamKills, index: number, timeline: Timeline, inputs: HeroInputs): TagTiming {
  const hero = kills.heroes[index]
  const { position, range, extraMarks, radius } = inputs
  let found = 0
  const atCast = extraMarks > 0 ? (at: number): void => { found += Math.min(extraMarks, neighboursAt(kills.lanes, position, range, timeline, at, radius)) } : undefined
  const wait = waitSum(kills, index, timeline, inputs, atCast)
  if (wait === null) return { uptime: 0, extraMarks: 0 }
  const samples = readySamples(kills.envs[index].tables)
  const { skill } = hero
  const { cooldownSpeed, instantChance } = buffedSkill(hero, kills.buffs, index, kills.envs[index].tables.numbers.rollRange)
  const timing = { activeTime: skill.activeTime, cooldown: skill.cooldown, instantChance, speed: cooldownSpeed }
  return { uptime: uptimeOf(skill.uptimeForm, timing, hero.attackSpeed, kills.envs[index], wait / samples), extraMarks: found / samples }
}

/**
 * The mean wait W of the hero at team index `index` from the end of its cooldown to its cast, measured on the waves
 * of `kills` as for the aura and mark heroes (skill-power.json symbols.W.modelChoice); Infinity when no live enemy
 * comes into its range, so it never casts.
 */
export function castWait(kills: TeamKills, index: number): number {
  const entry = timelineEntry(kills)
  const inputs = inputsOf(kills, index)
  const key = [inputs.position.x, inputs.position.z, inputs.range, inputs.interval, inputs.killed].join(',')
  let wait = entry.waits.get(key)
  if (wait === undefined) {
    if (entry.waits.size >= CACHE_SIZE) entry.waits.clear()
    const sum = waitSum(kills, index, entry.timeline, inputs)
    entry.waits.set(key, (wait = sum === null ? Infinity : sum / readySamples(kills.envs[index].tables)))
  }
  return wait
}

interface TimelineEntry {
  timeline: Timeline
  /** Timings by hero key. */
  heroes: Map<string, TagTiming>
  /** Waits (castWait) by hero key. */
  waits: Map<string, number>
}

// Timelines by race constants (one object per model tables) and lanes (one array per map), then by
// stream and death arcs. The death arcs are continuous, so in a long search most teams bring a timeline of
// their own: only the most recently used TIMELINE_CACHE_SIZE are kept (the same team, scored again, finds its
// own), the oldest dropped first. The key is exact, so a timeline is always the one its team's arcs give. A
// team's own entry is kept per kills.
const timelineCache = new WeakMap<RaceConfig, WeakMap<ReadonlyArray<Lane>, Map<string, TimelineEntry>>>()
const ownCache = new WeakMap<TeamKills, TimelineEntry>()
const CACHE_SIZE = 1024
const TIMELINE_CACHE_SIZE = 64

function timelineEntry(kills: TeamKills): TimelineEntry {
  const own = ownCache.get(kills)
  if (own) return own
  const { speed, arcs } = deathArcs(kills)
  const { stream } = kills
  const key = [speed, ...arcs, stream.spacing, stream.firstDelay, stream.extraBoss, stream.extraBossFactor, stream.phases.map((counts) => counts.join('/')).join(';')].join(',')
  let byLanes = timelineCache.get(kills.delay.race)
  if (!byLanes) timelineCache.set(kills.delay.race, (byLanes = new WeakMap()))
  let byKey = byLanes.get(kills.lanes)
  if (!byKey) byLanes.set(kills.lanes, (byKey = new Map()))
  let entry = byKey.get(key)
  if (entry) {
    // The most recently used last: Map keeps insertion order.
    byKey.delete(key)
    byKey.set(key, entry)
  } else {
    if (byKey.size >= TIMELINE_CACHE_SIZE) byKey.delete(byKey.keys().next().value as string)
    byKey.set(key, (entry = { timeline: timelineOf(kills, speed, arcs), heroes: new Map(), waits: new Map() }))
  }
  ownCache.set(kills, entry)
  return entry
}

/** The stream of the counted waves of `kills` that the timings are measured on. */
export const tagTimeline = (kills: TeamKills): Timeline => timelineEntry(kills).timeline

/** The timing of the aura or mark hero at team index `index` on the waves of `kills`. */
export function tagTiming(kills: TeamKills, index: number): TagTiming {
  const entry = timelineEntry(kills)
  const inputs = inputsOf(kills, index)
  const hero = kills.heroes[index]
  const { skill, attackSpeed } = hero
  const { cooldownSpeed, instantChance } = buffedSkill(hero, kills.buffs, index, kills.envs[index].tables.numbers.rollRange)
  const key = [
    inputs.position.x, inputs.position.z, inputs.range, inputs.interval, inputs.killed, inputs.extraMarks, inputs.radius, attackSpeed,
    skill.uptimeForm, skill.activeTime, skill.cooldown, instantChance, cooldownSpeed,
  ].join(',')
  let timing = entry.heroes.get(key)
  if (!timing) {
    if (entry.heroes.size >= CACHE_SIZE) entry.heroes.clear()
    entry.heroes.set(key, (timing = timingOf(kills, index, entry.timeline, inputs)))
  }
  return timing
}
