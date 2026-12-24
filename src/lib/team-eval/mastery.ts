// The mastery terms the goal yields, the race and the wave simulation read (skill-mastery.json): the mark
// multiplier (hunter, and archer per wave), the extra marks of a cast (hunter), the next-wave energy of a cast
// (arbalest), the cast shot of a scout (its hit × the value, and the same hit on every enemy within the radius of
// the target), and the live crit of a hero whose term acts on live hits (whens liveHits: the praetorian ultra
// crit damage, which the wave simulation rolls and the closed form leaves to cl::bkq's crit, a model choice of
// the table). Each is perLevel × mp × L of the hero type in the form the table names, float32, the round form
// through ci::bby. The ballista and veteran accumulators grow with the kills: mastery-accumulator.ts
// (skill-mastery.json accumulator); the other kill-rate dependent terms stay out (skills.json notModelled
// killRateDependent), and so do the damage terms of the skill window (notModelled damageMastery).
import { f32, mul32, roundHalfEven } from './f32'
import type { ReadEnv } from './reads'
import { critExpectationOf } from './stats'
import { bbp } from './tables'
import type { CritStats, HeroStats } from './types'

interface MasteryTerm {
  applies: string
  perLevel: number
  form: string
  per?: string
  /** skill-mastery.json whens; a term of also takes the when of its entry unless it names its own. */
  when?: string
  radius?: { value: number }
}

type MasteryEntry = MasteryTerm & { also?: MasteryTerm[] }

interface MasteryView { mastery: Record<string, MasteryEntry> }

export interface MasteryTerms {
  /** Multiplier of the hero's mark value. */
  markFactor: number
  /** Enemies marked per cast besides the target. */
  extraMarks: number
  /** Energy a cast adds to the next new wave. */
  nextWaveEnergy: number
  /** Multiplier of the cast shot's hit (castHitMultiplier). */
  castFactor: number
  /** Radius around the target that the multiplied cast shot also reaches (0: none). */
  castRadius: number
}

const NONE: MasteryTerms = Object.freeze({ markFactor: 1, extraMarks: 0, nextWaveEnergy: 0, castFactor: 1, castRadius: 0 })

/** The when of skill-mastery.json whens that live hits read (behind the switch of the stat methods). */
const LIVE_HITS = 'liveHits'

function termValue(term: MasteryTerm, env: ReadEnv, masteryPower: number): number {
  const level = env.inst.state.masteryLevel
  const core = mul32(mul32(f32(term.perLevel), masteryPower), level)
  const value = term.form === 'round(perLevel*mp*L)' ? bbp(env.tables, core)
    : term.form === 'roundEven(perLevel*mp*L)' ? roundHalfEven(core)
    : term.form === 'perLevel*mp*L' ? core : null
  if (value === null) throw new Error(`skill-mastery.json: no rule for the form ${term.form}`)
  return term.per === 'wave' ? value * env.ctx.account.referenceWave : value
}

/** The terms of the instance's hero type, each with its when; none at mastery level 0. */
function termsOf(env: ReadEnv): MasteryTerm[] {
  if (env.inst.state.masteryLevel <= 0) return []
  const entry = (env.ctx.models.skillMastery as unknown as MasteryView).mastery[env.inst.heroId]
  if (!entry) return []
  return [entry, ...(entry.also ?? []).map((term) => ({ ...term, when: term.when ?? entry.when }))]
}

/** The mastery terms of an instance that the goal yields, the race and the simulation read; neutral at mastery level 0. */
export function masteryOf(env: ReadEnv, hero: HeroStats): MasteryTerms {
  const terms = termsOf(env)
  if (terms.length === 0) return NONE
  const result = { ...NONE }
  for (const term of terms) {
    if (term.applies === 'markMultiplier' || term.applies === 'killExpPerWave') result.markFactor *= 1 + termValue(term, env, hero.skill.masteryPower)
    else if (term.applies === 'extraMarks') result.extraMarks += termValue(term, env, hero.skill.masteryPower)
    else if (term.applies === 'nextWaveEnergy') result.nextWaveEnergy += termValue(term, env, hero.skill.masteryPower)
    else if (term.applies === 'castHitMultiplier') {
      // by::zt IL_0981-IL_09AE: the cast hit × the float32 value as a BigDouble (a double product).
      result.castFactor *= termValue(term, env, hero.skill.masteryPower)
      result.castRadius = term.radius?.value ?? 0
    }
  }
  return result
}

/**
 * The crit of a live hit (cl::bko, the stat methods with the switch true): the crit of cl::bkq with the terms of
 * whens liveHits, the ultra crit damage × (1 + perLevel·mp·L) in float32 (cl::bli IL_009F-IL_00CE) and the
 * expectation of those shares and damages. Undefined when no live term applies: the live crit is then the crit.
 */
export function liveCritOf(env: ReadEnv, crit: CritStats, masteryPower: number): CritStats | undefined {
  let ultra = 1
  for (const term of termsOf(env)) {
    if (term.when !== LIVE_HITS) continue
    if (term.applies !== 'ultraCritDamage') throw new Error(`skill-mastery.json: no live hit rule for ${term.applies}`)
    ultra *= f32(1 + termValue(term, env, masteryPower))
  }
  if (ultra === 1) return undefined
  const live = { ...crit, ultraDamage: crit.ultraDamage * ultra }
  return { ...live, expectation: critExpectationOf(env.tables, live) }
}
