// The mastery terms of the mark heroes a goal yield reads (skill-mastery.json): the mark multiplier
// (hunter, and archer per wave), the extra marks of a cast (hunter) and the next-wave energy of a cast
// (arbalest). Each is perLevel × mp × L of the hero type in the form the table names, float32, the round
// form through ci::bby. The ballista and veteran accumulators grow with the kills: mastery-accumulator.ts
// (skill-mastery.json accumulator); the other kill-rate dependent terms stay out (skills.json notModelled
// killRateDependent).
import { f32, mul32, roundHalfEven } from './f32'
import type { ReadEnv } from './reads'
import { bbp } from './tables'
import type { HeroStats } from './types'

interface MasteryTerm {
  applies: string
  perLevel: number
  form: string
  per?: string
}

interface MasteryView { mastery: Record<string, MasteryTerm & { also?: MasteryTerm[] }> }

export interface MasteryTerms {
  /** Multiplier of the hero's mark value. */
  markFactor: number
  /** Enemies marked per cast besides the target. */
  extraMarks: number
  /** Energy a cast adds to the next new wave. */
  nextWaveEnergy: number
}

const NONE: MasteryTerms = Object.freeze({ markFactor: 1, extraMarks: 0, nextWaveEnergy: 0 })

function termValue(term: MasteryTerm, env: ReadEnv, masteryPower: number): number {
  const level = env.inst.state.masteryLevel
  const core = mul32(mul32(f32(term.perLevel), masteryPower), level)
  const value = term.form === 'round(perLevel*mp*L)' ? bbp(env.tables, core)
    : term.form === 'roundEven(perLevel*mp*L)' ? roundHalfEven(core)
    : term.form === 'perLevel*mp*L' ? core : null
  if (value === null) throw new Error(`skill-mastery.json: no rule for the form ${term.form}`)
  return term.per === 'wave' ? value * env.ctx.account.referenceWave : value
}

/** The mastery terms of an instance that a goal yield reads; neutral at mastery level 0. */
export function masteryOf(env: ReadEnv, hero: HeroStats): MasteryTerms {
  if (env.inst.state.masteryLevel <= 0) return NONE
  const entry = (env.ctx.models.skillMastery as unknown as MasteryView).mastery[env.inst.heroId]
  if (!entry) return NONE
  const result = { ...NONE }
  for (const term of [entry, ...(entry.also ?? [])]) {
    if (term.applies === 'markMultiplier' || term.applies === 'killExpPerWave') result.markFactor *= 1 + termValue(term, env, hero.skill.masteryPower)
    else if (term.applies === 'extraMarks') result.extraMarks += termValue(term, env, hero.skill.masteryPower)
    else if (term.applies === 'nextWaveEnergy') result.nextWaveEnergy += termValue(term, env, hero.skill.masteryPower)
  }
  return result
}
