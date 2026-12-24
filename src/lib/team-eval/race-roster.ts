// The one-shot race of an enemy kind (one-shot-race.ts) for a team: its one-shot heroes and its mark
// heroes, played in each start phase of the tables (race-setup.ts) and merged: the enemies, leaks and
// kills of every phase are added up, the arc of an outcome is the mean over its kills. Phase p draws from
// the seed laneSeed + 3p (race-waves.ts: its lanes from that seed, its skill phases from + 1, its extra
// bosses from + 2), so no two phases share a draw.
// What a hero brings to the race but its role against the enemy (does its hit or its cast kill in one) is
// built once per team (a roster); the races are kept per roster and role pattern, and across teams by
// everything a race reads: the stream, and each hero's role, attack speed, position, range and skill
// (its lane coverage follows from the lanes, its position and its range).
import type { EnemySpec, Shooter, ShotDelay } from './kill-share'
import type { Lane } from './lanes'
import { oneShotRace } from './one-shot-race'
import type { LaneRace, RaceActor, RaceOutcome } from './one-shot-race'
import type { RaceMember } from './race-members'
import type { RaceConfig, StreamSpacing } from './race-setup'

/** log10 of the damage factor of the hero at team index `index` against the enemy; absent is 0. */
export const factorOf = (enemy: EnemySpec, index: number): number => enemy.damageLog10?.[index] ?? 0

/** True when one hit of the hero kills the enemy from full HP. */
export const killsInOne = (shooter: Shooter, enemy: EnemySpec): boolean => shooter.hitLog10 + factorOf(enemy, shooter.index) >= enemy.hpLog10

/** Seeds of consecutive phases are this far apart: each phase draws from its seed, + 1 and + 2. */
const PHASE_SEED_STEP = 3

/** The seed of a start phase. */
export const phaseSeed = (config: Pick<RaceConfig, 'seed'>, phase: number): number => config.seed + PHASE_SEED_STEP * phase

interface Entry {
  shooter: Shooter | undefined
  /** log10 of the hit of its cast over a plain hit. */
  castLog10: number
  /** It marks: a mark skill and an attack interval. */
  marks: boolean
  /** It covers some lane. */
  covers: boolean
  /** Its race key without its role. */
  fragment: string
  actor: Omit<RaceActor, 'kills' | 'castKills'>
}

interface Roster {
  entries: Entry[]
  /** Races by enemy speed, stream and role pattern. */
  races: Map<string, LaneRace[]>
}

const rosterCache = new WeakMap<ShotDelay, WeakMap<object, Roster>>()

function skillKey(member: RaceMember): string {
  const { skill } = member
  return skill
    ? [skill.activeTime, skill.cooldown, skill.instant, skill.exempt, skill.markGroup, skill.extraMarks, skill.extraRadius, skill.mode, skill.strikes, skill.spread, skill.radius].join(':')
    : '-'
}

function entryOf(member: RaceMember, shooter: Shooter | undefined, delay: ShotDelay): Entry {
  const interval = delay.interval(member.attackSpeed)
  const flight = (distance: number): number => (shooter ? delay.flight(shooter, distance) : 0)
  const { position } = member
  return {
    shooter,
    castLog10: Math.log10(member.castMultiplier),
    marks: (member.skill?.markGroup ?? -1) >= 0 && interval > 0,
    covers: member.intervals.some((list) => list.length > 0),
    fragment: [member.index, member.attackSpeed, shooter ? 1 : 0, member.support ? 1 : 0, position.x, position.z, member.rangeWorld, skillKey(member)].join(','),
    actor: { index: member.index, interval, position, intervals: member.intervals, flight, support: member.support, skill: member.skill },
  }
}

// The roster of a team: one per members list (or shooter list, without members) and delay.
function rosterOf(shooters: ReadonlyArray<Shooter>, delay: ShotDelay, members: ReadonlyArray<RaceMember>): Roster {
  let byTeam = rosterCache.get(delay)
  if (!byTeam) rosterCache.set(delay, (byTeam = new WeakMap()))
  const owner = members.length > 0 ? members : shooters
  const known = byTeam.get(owner)
  if (known) return known
  const all: ReadonlyArray<RaceMember> = members.length > 0
    ? members
    : shooters.map((shooter) => ({
      index: shooter.index, attackSpeed: shooter.attackSpeed, position: shooter.position, rangeWorld: shooter.rangeWorld, intervals: shooter.intervals,
      support: false, skill: null, castMultiplier: 1,
    }))
  const shooterOf = new Map(shooters.map((shooter) => [shooter.index, shooter]))
  const roster: Roster = { entries: all.map((member) => entryOf(member, shooterOf.get(member.index), delay)), races: new Map() }
  byTeam.set(owner, roster)
  return roster
}

const streamKeys = new WeakMap<StreamSpacing, string>()

function streamKey(stream: StreamSpacing): string {
  let key = streamKeys.get(stream)
  if (key === undefined) {
    key = [stream.spacing, stream.firstDelay, stream.extraBoss, stream.extraBossFactor, stream.phases.map((counts) => counts.join('/')).join(';')].join(',')
    streamKeys.set(stream, key)
  }
  return key
}

// Races across teams by race constants (one object per model tables) and lanes (one array per map), then
// by the race key. The map is bounded and starts afresh when full.
const raceCache = new WeakMap<RaceConfig, WeakMap<ReadonlyArray<Lane>, Map<string, LaneRace[]>>>()
const RACE_CACHE_SIZE = 4096

function mergePhases(races: ReadonlyArray<LaneRace[]>): LaneRace[] {
  if (races.length === 1) return races[0]
  return races[0].map((_, lane) => {
    const outcomes = new Map<string, RaceOutcome & { arcSum: number }>()
    let enemies = 0
    let leaks = 0
    for (const race of races) {
      enemies += race[lane].enemies
      leaks += race[lane].leaks
      for (const outcome of race[lane].outcomes) {
        const key = `${outcome.killer}|${outcome.marks.join(',')}`
        const known = outcomes.get(key) ?? { ...outcome, kills: 0, arc: 0, arcSum: 0 }
        known.kills += outcome.kills
        known.arcSum += outcome.arc * outcome.kills
        outcomes.set(key, known)
      }
    }
    return { enemies, leaks, outcomes: [...outcomes.values()].map(({ arcSum, ...outcome }) => ({ ...outcome, arc: arcSum / outcome.kills })) }
  })
}

function played(actors: ReadonlyArray<RaceActor>, lanes: ReadonlyArray<Lane>, speed: number, stream: StreamSpacing, config: RaceConfig): LaneRace[] {
  return mergePhases(stream.phases.map((counts, phase) => oneShotRace(actors, lanes, {
    speed, spacing: stream.spacing, firstDelay: stream.firstDelay, counts, extraBoss: stream.extraBoss, extraBossFactor: stream.extraBossFactor,
    burnIn: config.burnIn, seed: phaseSeed(config, phase),
  }, config.rules)))
}

/**
 * The race of an enemy kind: its one-shot heroes and the mark heroes of the team. `members` gives every
 * hero's skill; without them the race plays the one-shot heroes alone.
 */
export function raceOf(shooters: ReadonlyArray<Shooter>, lanes: ReadonlyArray<Lane>, enemy: EnemySpec, delay: ShotDelay, members: ReadonlyArray<RaceMember>): LaneRace[] {
  const roster = rosterOf(shooters, delay, members)
  const stream = enemy.stream ?? delay.race.stream
  const roles = roster.entries.map(({ shooter, castLog10 }) => ({
    kills: shooter !== undefined && killsInOne(shooter, enemy),
    castKills: shooter !== undefined && shooter.hitLog10 + factorOf(enemy, shooter.index) + castLog10 >= enemy.hpLog10,
  }))
  const head = `${enemy.speed}|${streamKey(stream)}`
  const pattern = `${head}|${roles.map((role) => (role.kills ? 1 : 0) + (role.castKills ? 2 : 0)).join('')}`
  const own = roster.races.get(pattern)
  if (own) return own
  const playing = roster.entries.flatMap((entry, at) => ((roles[at].kills || roles[at].castKills || entry.marks) && entry.covers ? [at] : []))
  const key = [head, ...playing.map((at) => `${roster.entries[at].fragment},${roles[at].kills},${roles[at].castKills}`)].join('|')
  let byLanes = raceCache.get(delay.race)
  if (!byLanes) raceCache.set(delay.race, (byLanes = new WeakMap()))
  let byKey = byLanes.get(lanes)
  if (!byKey) byLanes.set(lanes, (byKey = new Map()))
  let race = byKey.get(key)
  if (!race) {
    const actors = playing.map((at): RaceActor => ({ ...roster.entries[at].actor, ...roles[at] }))
    race = played(actors, lanes, enemy.speed, stream, delay.race)
    if (byKey.size >= RACE_CACHE_SIZE) byKey.clear()
    byKey.set(key, race)
  }
  roster.races.set(pattern, race)
  return race
}
