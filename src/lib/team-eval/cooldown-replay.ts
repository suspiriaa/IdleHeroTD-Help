// The event replay of the skill timers of a team's cooldown buff casters and of the heroes they reach
// (skill-timing.json cooldownSpeed.modelChoice buffTiming). A member casts after a wait drawn U(0, 2W) once its
// cooldown is over; its active time runs; when it ends the instant roll is made once (its own chance plus the
// chances it holds); then its cooldown runs at the product of the buffs it holds. A caster's cast writes its value (a
// draw per target for a uniform form) and its active time as the window on the members of its reach and on itself;
// the latest writer of a buff overwrites the value and the window, two different buffs multiply; a window that ends
// clears its value and chance.
// A member no caster casts on (a target that is not itself a caster) acts on nobody, so the casters are played together
// first and their casts recorded; each other target is then played alone against the casts that reach it. That gives
// the same laws as playing everyone together, at a cost per event that does not grow with the team.
import { createRng } from '../rng'
import type { Rng } from '../rng'
import { f32 } from './f32'
import type { BuffTimingChoice } from './tables'

/** A hero's skill timer as the replay plays it, game seconds. */
export interface TimerMember {
  activeTime: number
  /** The cooldown C at the hero's own cooldown speed. */
  cooldown: number
  /** Share of the instant roll made when the active time ends, 0..1. */
  instant: number
  /** Mean wait W from the end of the cooldown to the cast. */
  wait: number
}

/** A buff a caster writes at its cast. */
export interface CooldownBuffSource {
  /** Index of the caster among the members. */
  caster: number
  /** The buff (its skill-timing.json term id): casters of one buff overwrite each other, two buffs multiply. */
  field: string
  /** The value is lo (lo = hi) or a uniform draw of [lo, hi] for each target (float32). */
  lo: number
  hi: number
  /** Members in the caster's reach, the caster left out (the replay adds the write on the caster itself). */
  targets: number[]
  /** Instant roll share it writes with the value; null when it writes none (a chance written before stays). */
  instant: number | null
}

/** The timing of every member with the buffs played. */
export interface CooldownTiming {
  /** Mean seconds of its cooldown phase (the cooldowns the instant roll did not skip). */
  meanCooldown: number[]
  /** C / meanCooldown: multiplies the hero's own cooldown speed; 1 for a hero no buff reaches. */
  speed: number[]
  /** Share of its instant rolls that skip the cooldown; its own share for a hero no instant chance reaches. */
  instant: number[]
}

export type ReplayOptions = Pick<BuffTimingChoice, 'seed' | 'cycles' | 'burnIn'>

const ACTIVE = 0
const COOLDOWN = 1
const WAIT = 2
const EPS = 1e-9
/** Seed offset between the replays of the targets played alone (each its own stream). */
const TARGET_SEED_STEP = 7919

/** A buff write, its field as an index. */
export interface Write { field: number; lo: number; hi: number; instant: number | null }
/** The writes of a member's cast on members of the same replay. */
interface Cast extends Write { targets: number[] }
/** A write on member 0 at a time of the casters' replay, its window the caster's active time. */
export interface Scheduled extends Write { at: number; window: number }

// The replay state; per member arrays, and per member and buff field [member × fields + field].
interface Replay {
  rng: Rng
  count: number
  fields: number
  members: ReadonlyArray<TimerMember>
  casts: Cast[][]
  schedule: Scheduled[]
  next: number
  /** The cast times of each member. */
  log: number[][]
  phase: Int8Array
  left: Float64Array
  rate: Float64Array
  value: Float64Array
  window: Float64Array
  chance: Float64Array
  cooldownFrom: Float64Array
  start: number
  cooldownSum: Float64Array
  cooldowns: Float64Array
  rolls: Float64Array
  wins: Float64Array
}

const cycleOf = (member: TimerMember): number => member.activeTime + member.cooldown + member.wait

function newReplay(members: ReadonlyArray<TimerMember>, casts: Cast[][], fields: number, schedule: Scheduled[], seed: number, start: number): Replay {
  const count = members.length
  const replay: Replay = {
    rng: createRng(seed), count, fields, members, casts, schedule, next: 0, log: members.map(() => []),
    phase: new Int8Array(count), left: new Float64Array(count), rate: new Float64Array(count).fill(1),
    value: new Float64Array(count * fields), window: new Float64Array(count * fields), chance: new Float64Array(count * fields),
    cooldownFrom: new Float64Array(count).fill(-1), start,
    cooldownSum: new Float64Array(count), cooldowns: new Float64Array(count), rolls: new Float64Array(count), wins: new Float64Array(count),
  }
  // Each member starts at a uniform point of its unbuffed cycle (the steady state).
  members.forEach((member, index) => {
    const at = replay.rng() * cycleOf(member)
    const phase = at < member.activeTime ? ACTIVE : at < member.activeTime + member.cooldown ? COOLDOWN : WAIT
    replay.phase[index] = phase
    replay.left[index] = (phase === ACTIVE ? member.activeTime : phase === COOLDOWN ? member.activeTime + member.cooldown : cycleOf(member)) - at
  })
  return replay
}

// The time to the next event; the cooldown rate of a member is the product of the buffs it holds (each while above 0).
function nextStep(replay: Replay, now: number): number {
  const { count, fields, phase, left, rate, value, window, schedule, next } = replay
  let step = next < schedule.length ? Math.max(0, schedule[next].at - now) : Infinity
  for (let index = 0; index < count; index += 1) {
    let product = 1
    for (let at = index * fields; at < (index + 1) * fields; at += 1) {
      if (phase[index] === COOLDOWN && value[at] > 0) product *= value[at]
      if (window[at] > 0 && window[at] < step) step = window[at]
    }
    rate[index] = product
    if (left[index] / product < step) step = left[index] / product
  }
  return step
}

function move(replay: Replay, step: number): void {
  const { left, rate, window } = replay
  for (let index = 0; index < replay.count; index += 1) left[index] -= step * rate[index]
  for (let at = 0; at < window.length; at += 1) if (window[at] > 0) window[at] -= step
}

function startWait(replay: Replay, index: number): void {
  replay.phase[index] = WAIT
  replay.left[index] = 2 * replay.members[index].wait * replay.rng()
}

// The end of an active time: the instant roll (its own chance plus the chances it holds: a window that ends at the
// same instant clears its chance after the roll), then the cooldown or, when the roll skips it, the wait.
function endActive(replay: Replay, index: number, now: number): void {
  const member = replay.members[index]
  let chance = member.instant
  for (let at = index * replay.fields; at < (index + 1) * replay.fields; at += 1) chance += replay.chance[at]
  const won = chance > 0 && replay.rng() < chance
  if (now >= replay.start) {
    replay.rolls[index] += 1
    if (won) replay.wins[index] += 1
  }
  if (won || member.cooldown <= 0) return startWait(replay, index)
  replay.phase[index] = COOLDOWN
  replay.left[index] = member.cooldown
  replay.cooldownFrom[index] = now
}

function endCooldown(replay: Replay, index: number, now: number): void {
  if (replay.cooldownFrom[index] >= replay.start) {
    replay.cooldownSum[index] += now - replay.cooldownFrom[index]
    replay.cooldowns[index] += 1
  }
  startWait(replay, index)
}

function write(replay: Replay, target: number, buff: Write, window: number): void {
  const at = target * replay.fields + buff.field
  replay.value[at] = buff.lo === buff.hi ? buff.lo : f32(buff.lo + (buff.hi - buff.lo) * replay.rng())
  replay.window[at] = window
  if (buff.instant !== null) replay.chance[at] = buff.instant
}

// A cast: the active time, and each buff of the caster written on its targets (a roll per target, in order).
function cast(replay: Replay, index: number, now: number): void {
  const active = replay.members[index].activeTime
  replay.phase[index] = ACTIVE
  replay.left[index] = active
  replay.log[index].push(now)
  for (const buff of replay.casts[index]) for (const target of buff.targets) write(replay, target, buff, active)
}

// The events at `now`, in the game's frame order: active times end, cooldowns end, windows end, casts.
function settle(replay: Replay, now: number): void {
  const { count, phase, left, value, window, chance, schedule } = replay
  for (let index = 0; index < count; index += 1) if (phase[index] === ACTIVE && left[index] <= EPS) endActive(replay, index, now)
  for (let index = 0; index < count; index += 1) if (phase[index] === COOLDOWN && left[index] <= EPS) endCooldown(replay, index, now)
  for (let at = 0; at < window.length; at += 1) {
    if (window[at] > EPS || (value[at] === 0 && chance[at] === 0)) continue
    window[at] = 0
    value[at] = 0
    chance[at] = 0
  }
  for (let index = 0; index < count; index += 1) if (phase[index] === WAIT && left[index] <= EPS) cast(replay, index, now)
  for (; replay.next < schedule.length && schedule[replay.next].at <= now + EPS; replay.next += 1) {
    const entry = schedule[replay.next]
    write(replay, 0, entry, entry.window)
  }
}

function run(replay: Replay, end: number): void {
  for (let now = 0; now < end;) {
    const step = nextStep(replay, now)
    move(replay, step)
    now += step
    settle(replay, now)
  }
}

/** What a replay counts for one member after the burn-in: the seconds and number of its cooldowns, its instant rolls and wins. */
export interface ReplaySums { cooldownSum: number; cooldowns: number; rolls: number; wins: number }

const sumsOf = (replay: Replay, index: number): ReplaySums =>
  ({ cooldownSum: replay.cooldownSum[index], cooldowns: replay.cooldowns[index], rolls: replay.rolls[index], wins: replay.wins[index] })

/**
 * The reference for playAlone: a target alone against `schedule` on the general replay (its own casts write nothing).
 */
export function playAloneGeneric(member: TimerMember, schedule: Scheduled[], fields: number, seed: number, start: number, end: number): ReplaySums {
  const alone = newReplay([member], [[]], fields, schedule, seed, start)
  run(alone, end)
  return sumsOf(alone, 0)
}

/**
 * A target alone against `schedule` in one dedicated loop: the general replay's arithmetic and draws in the same
 * order, so the same sums bit for bit (the tests hold it to playAloneGeneric), without its per-member arrays and calls.
 */
export function playAlone(member: TimerMember, schedule: ReadonlyArray<Scheduled>, fields: number, seed: number, start: number, end: number): ReplaySums {
  const rng = createRng(seed)
  const { activeTime, cooldown, instant, wait } = member
  const value = new Float64Array(fields)
  const window = new Float64Array(fields)
  const chance = new Float64Array(fields)
  const at0 = rng() * cycleOf(member)
  let phase = at0 < activeTime ? ACTIVE : at0 < activeTime + cooldown ? COOLDOWN : WAIT
  let left = (phase === ACTIVE ? activeTime : phase === COOLDOWN ? activeTime + cooldown : cycleOf(member)) - at0
  let next = 0
  let cooldownFrom = -1
  const sums: ReplaySums = { cooldownSum: 0, cooldowns: 0, rolls: 0, wins: 0 }
  for (let now = 0; now < end;) {
    let step = next < schedule.length ? Math.max(0, schedule[next].at - now) : Infinity
    let rate = 1
    for (let f = 0; f < fields; f += 1) {
      if (phase === COOLDOWN && value[f] > 0) rate *= value[f]
      if (window[f] > 0 && window[f] < step) step = window[f]
    }
    if (left / rate < step) step = left / rate
    left -= step * rate
    for (let f = 0; f < fields; f += 1) if (window[f] > 0) window[f] -= step
    now += step
    if (phase === ACTIVE && left <= EPS) {
      let held = instant
      for (let f = 0; f < fields; f += 1) held += chance[f]
      const won = held > 0 && rng() < held
      if (now >= start) {
        sums.rolls += 1
        if (won) sums.wins += 1
      }
      if (won || cooldown <= 0) {
        phase = WAIT
        left = 2 * wait * rng()
      } else {
        phase = COOLDOWN
        left = cooldown
        cooldownFrom = now
      }
    }
    if (phase === COOLDOWN && left <= EPS) {
      if (cooldownFrom >= start) {
        sums.cooldownSum += now - cooldownFrom
        sums.cooldowns += 1
      }
      phase = WAIT
      left = 2 * wait * rng()
    }
    for (let f = 0; f < fields; f += 1) {
      if (window[f] > EPS || (value[f] === 0 && chance[f] === 0)) continue
      window[f] = 0
      value[f] = 0
      chance[f] = 0
    }
    if (phase === WAIT && left <= EPS) {
      phase = ACTIVE
      left = activeTime
    }
    for (; next < schedule.length && schedule[next].at <= now + EPS; next += 1) {
      const entry = schedule[next]
      value[entry.field] = entry.lo === entry.hi ? entry.lo : f32(entry.lo + (entry.hi - entry.lo) * rng())
      window[entry.field] = entry.window
      if (entry.instant !== null) chance[entry.field] = entry.instant
    }
  }
  return sums
}

/**
 * The timing of a member from its replay sums: its mean cooldown when another caster's buff reaches it (`buffed`) and
 * its instant share when a chance reaches it (`chanced`), else its own.
 */
function timingOf(sums: ReplaySums, member: TimerMember, buffed: boolean, chanced: boolean): { meanCooldown: number; speed: number; instant: number } {
  const played = buffed && sums.cooldowns > 0 && member.cooldown > 0 ? sums.cooldownSum / sums.cooldowns : null
  return {
    meanCooldown: played ?? member.cooldown,
    speed: played === null ? 1 : member.cooldown / played,
    instant: chanced && sums.rolls > 0 ? sums.wins / sums.rolls : member.instant,
  }
}

const writeOf = (source: CooldownBuffSource, fields: ReadonlyArray<string>): Write =>
  ({ field: fields.indexOf(source.field), lo: source.lo, hi: source.hi, instant: source.instant })

/**
 * The replay of the skill timers of `members` with the buffs of `sources` (cooldownSpeed.modelChoice buffTiming):
 * `burnIn` and then `cycles` times the longest caster cycle, from the seeded mulberry32 at `seed`.
 */
export function cooldownTiming(members: ReadonlyArray<TimerMember>, sources: ReadonlyArray<CooldownBuffSource>, options: ReplayOptions): CooldownTiming {
  const result: CooldownTiming = { meanCooldown: members.map((member) => member.cooldown), speed: members.map(() => 1), instant: members.map((member) => member.instant) }
  // A caster writes on itself too (its cl.heroesInRange holds it): its own value ends with its active time, before its
  // cooldown runs, but it overwrites what another caster of the same buff wrote on it, and its own chance is held at
  // its own instant roll.
  const reached = new Set(sources.flatMap((source) => source.targets))
  const chanced = new Set(sources.filter((source) => source.instant !== null).flatMap((source) => [source.caster, ...source.targets]))
  if (reached.size === 0 && chanced.size === 0) return result
  for (const member of members) if (!(cycleOf(member) > 0)) throw new RangeError('cooldownTiming: a member without a skill cycle')
  const unit = Math.max(...sources.map((source) => cycleOf(members[source.caster])))
  const start = options.burnIn * unit
  const end = start + options.cycles * unit
  const fields = [...new Set(sources.map((source) => source.field))]
  const set = (index: number, timing: ReturnType<typeof timingOf>): void => {
    result.meanCooldown[index] = timing.meanCooldown
    result.speed[index] = timing.speed
    result.instant[index] = timing.instant
  }
  // The casters together, with the buffs they write on each other and on themselves; their casts recorded.
  const casters = [...new Set(sources.map((source) => source.caster))].sort((a, b) => a - b)
  const local = (index: number): number => casters.indexOf(index)
  const casts = casters.map((caster) => sources.filter((source) => source.caster === caster)
    .map((source) => ({ ...writeOf(source, fields), targets: [caster, ...source.targets].filter((target) => local(target) >= 0).sort((a, b) => a - b).map(local) })))
  const together = newReplay(casters.map((caster) => members[caster]), casts, fields.length, [], options.seed, start)
  run(together, end)
  casters.forEach((caster, at) => {
    if (reached.has(caster) || chanced.has(caster)) set(caster, timingOf(sumsOf(together, at), members[caster], reached.has(caster), chanced.has(caster)))
  })
  // Each other target alone, against the casts that reach it (in time order, the casters in team order at a tie).
  for (const target of [...reached].filter((index) => local(index) < 0).sort((a, b) => a - b)) {
    const schedule = sources.filter((source) => source.targets.includes(target))
      .flatMap((source) => together.log[local(source.caster)].map((at) => ({ ...writeOf(source, fields), at, window: members[source.caster].activeTime })))
      .sort((a, b) => a.at - b.at)
    const sums = playAlone(members[target], schedule, fields.length, options.seed + TARGET_SEED_STEP * (target + 1), start, end)
    set(target, timingOf(sums, members[target], true, chanced.has(target)))
  }
  return result
}
