// The controls on the Immortal Boss: slows, stuns, confusion and teleports by the team's skills, with the game's
// limits. A stun, a confusion or a teleport of a kind works only while the boss took fewer of that kind than its
// immune limit (skills.json crowdControl); slows have no limit but the speed stays at least floor × base.
// The constants come from the tables that state them with their IL: the apprentice's aura slow (skills-support.json),
// the chieftan's slam slow and the champion's strike stun (skills-damage.json), the chieftan's mastery stun
// (skill-mastery.json), the immune limit (skills.json crowdControl), and the speed floor, the confused walk and the
// teleport (goals-pvp-boss.json movement). Pure but for the control state it is handed.
import type { TeamAccount, TeamModels } from '../team-account/types'
import type { BossRules } from './table'

interface SlowSpec {
  a: number
  b: number
  cap: number
}

export interface ControlSpec {
  limit: number
  apprentice: SlowSpec
  chieftanSlow: SlowSpec
  chieftanStunPerLevel: number
  championStun: number
  confusePerLevel: number
  teleportDelay: number
  floor: number
}

/** The control a hero brings, by its type; none for the others. */
export type ControlRole = 'apprentice' | 'chieftan' | 'champion' | 'sorcerer' | 'elementalist' | 'skymage' | null
const ROLES: ReadonlyArray<Exclude<ControlRole, null>> = ['apprentice', 'chieftan', 'champion', 'sorcerer', 'elementalist', 'skymage']
export const roleOf = (heroId: string): ControlRole => (ROLES as ReadonlyArray<string>).includes(heroId) ? (heroId as ControlRole) : null

/** A hero as the controls read it: its role, skill power, mastery level and skill active time (game seconds). */
export interface ControlHero {
  role: ControlRole
  power: number
  mastery: number
  active: number
}

type Counted = 'chieftan' | 'champion' | 'sorcerer' | 'elementalist' | 'skymage'

export interface ControlState {
  /** The chieftan's slow (by.hdg) and the seconds it lasts (by.chieftainSkillSlowTime). */
  slow: number
  slowTime: number
  /** The apprentice aura's slow at the last aura evaluation (by.apprenticeSkillSlowAmt). */
  aura: number
  /** Stun seconds left: the chieftan mastery's slam (by.hdw), the champion's and the sorcerer's. */
  slam: number
  champion: number
  sorcerer: number
  /** Confusion seconds left and the mastery level of the elementalist that confused it. */
  confuse: number
  confuseMastery: number
  /** Respawn seconds left after a teleport (by.delaySpawnTimer). */
  respawn: number
  counters: Record<Counted, number>
  applied: { stunSeconds: number; confuseSeconds: number; teleports: number }
}

type Json = Record<string, any>

const slowOf = (effect: Json): SlowSpec => ({ a: effect.a, b: effect.b, cap: effect.cap.value })

/** The flag of `bt.name[index]` in a rule text, as the account keeps it (`name[index]`). */
function indexedFlag(text: string): string {
  const match = /\bbt\.([A-Za-z_]\w*)\[(\d+)\]/.exec(text)
  if (!match) throw new Error(`skills.json crowdControl: no indexed save field in "${text}"`)
  return `${match[1]}[${match[2]}]`
}

/** The immune limit of the account: base + its ticket level, + 1 with the font style challenge (ci::bid). */
function immuneLimitOf(models: TeamModels, account: TeamAccount): number {
  const spec = (models.skills as unknown as Json).crowdControl.immuneLimit
  const ticket = String(spec.ticket.loads).replace(/^bt::/, '')
  const flag = indexedFlag(spec.rule)
  return spec.base.value + (account.levels[ticket] ?? 0) + (account.flags[flag] ? spec.fontStyle7.value : 0)
}

export function controlSpec(models: TeamModels, account: TeamAccount, table: BossRules): ControlSpec {
  const support = (models.skillsSupport as unknown as Json).skills
  const damage = (models.skillsDamage as unknown as Json).skills
  const mastery = (models.skillMastery as unknown as Json).mastery
  const strike = damage.champion.effect.also.find((entry: Json) => entry.stun)
  const slam = damage.chieftan.effect.also.find((entry: Json) => entry.applies === 'slow')
  if (!strike || !slam || mastery.chieftan.applies !== 'stunSeconds') throw new Error('the skill tables lack a control the boss model reads')
  return {
    limit: immuneLimitOf(models, account),
    apprentice: slowOf(support.apprentice.effect),
    chieftanSlow: slowOf(slam),
    chieftanStunPerLevel: mastery.chieftan.perLevel,
    championStun: strike.stun.value,
    confusePerLevel: table.movement.confuse.value,
    teleportDelay: table.movement.teleport.value,
    floor: table.movement.slows.values.floor,
  }
}

export function newControl(): ControlState {
  return {
    slow: 0, slowTime: 0, aura: 0, slam: 0, champion: 0, sorcerer: 0, confuse: 0, confuseMastery: 0, respawn: 0,
    counters: { chieftan: 0, champion: 0, sorcerer: 0, elementalist: 0, skymage: 0 },
    applied: { stunSeconds: 0, confuseSeconds: 0, teleports: 0 },
  }
}

const slowValue = (spec: SlowSpec, power: number): number => Math.min(spec.a + spec.b * power, spec.cap)

/** The apprentice aura's slow over the boss: the largest of the active apprentices whose range covers it (by::bag). */
export function auraSlow(spec: ControlSpec, covering: ReadonlyArray<ControlHero>): number {
  return covering.reduce((largest, hero) => (hero.role === 'apprentice' ? Math.max(largest, slowValue(spec.apprentice, hero.power)) : largest), 0)
}

/** One frame of the control timers (by::Update IL_0471-IL_057C): the chieftan's slow ends with its time. */
export function tickControl(state: ControlState, step: number): void {
  if (state.slowTime > 0) {
    state.slowTime -= step
    if (state.slowTime <= 0) state.slow = 0
  }
  for (const key of ['slam', 'champion', 'sorcerer', 'confuse'] as const) if (state[key] > 0) state[key] -= step
  if (state.respawn > 0) state.respawn -= step
}

export const stunned = (state: ControlState): boolean => state.slam > 0 || state.champion > 0 || state.sorcerer > 0

/**
 * The boss's speed (by::bai): the base × (1 − the chieftan's slow) × (1 − the aura's slow), at least floor × base;
 * 0 while stunned; while confused the base × (1 + perLevel × the elementalist's mastery), whatever else holds.
 */
export function bossSpeed(spec: ControlSpec, state: ControlState, base: number): number {
  if (state.confuse > 0) return base * (1 + spec.confusePerLevel * state.confuseMastery)
  if (stunned(state)) return 0
  return Math.max(base * (1 - state.slow) * (1 - state.aura), base * spec.floor)
}

/** Raises a counted control's counter when it is below the limit; whether the control works. */
function counted(spec: ControlSpec, state: ControlState, kind: Counted): boolean {
  if (state.counters[kind] >= spec.limit) return false
  state.counters[kind] += 1
  return true
}

/**
 * The control of a skill hit on the boss (by::zt on a hit with the skill flag): the chieftan's slam slows it (and
 * stuns it with a mastery level), a champion strike stuns it 1 s, the sorcerer's cast stuns it for the sorcerer's
 * active time, the elementalist's confuses it as long, the skymage's teleports it. Returns 'teleport' for a teleport.
 */
export function applyControl(spec: ControlSpec, state: ControlState, hero: ControlHero): 'teleport' | null {
  if (hero.role === 'chieftan') {
    state.slow = slowValue(spec.chieftanSlow, hero.power)
    state.slowTime = hero.active
    if (hero.mastery > 0 && counted(spec, state, 'chieftan')) {
      state.slam = spec.chieftanStunPerLevel * hero.mastery
      state.applied.stunSeconds += state.slam
    }
  } else if (hero.role === 'champion') {
    if (counted(spec, state, 'champion')) {
      state.champion = spec.championStun
      state.applied.stunSeconds += state.champion
    }
  } else if (hero.role === 'sorcerer') {
    if (counted(spec, state, 'sorcerer')) {
      state.sorcerer = hero.active
      state.applied.stunSeconds += hero.active
    }
  } else if (hero.role === 'elementalist') {
    if (counted(spec, state, 'elementalist')) {
      state.confuse = hero.active
      state.confuseMastery = hero.mastery
      state.applied.confuseSeconds += hero.active
    }
  } else if (hero.role === 'skymage') {
    if (counted(spec, state, 'skymage')) {
      state.respawn = spec.teleportDelay
      state.applied.teleports += 1
      return 'teleport'
    }
  }
  return null
}
