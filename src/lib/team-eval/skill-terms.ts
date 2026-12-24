// One term of skill-power.json or skill-timing.json, as the factor it gives a hero instance. A term
// reads a field (loads), calls a helper (calls) or compares the instance's style, and combines by its
// form (skill-power.json forms). Terms the tables mark notModelled, the astral terms (server-set group)
// and the event terms give nothing; a term of one hero's mastery applies to that hero only.
import { perkReadAt, bonusReadAt, perkValue, placementValue } from './account'
import type { Factor } from './accumulate'
import { flagOfTerm } from './amounts'
import { f32, mul32, onePlus32, oneMinus32, scaled32, sub32 } from './f32'
import { bucket, readLevel } from './reads'
import type { ReadEnv } from './reads'
import { bbp } from './tables'
import type { SkillTerm } from './tables'

export interface SkillTermEnv extends ReadEnv {
  /** Skill duration points D, once known. */
  duration?: number
  /** Mastery power mp, once known. */
  masteryPower?: number
  /** The value of a method a term calls (the global cooldown factor). */
  nested?: (method: string) => number
}

/** Forms the section code applies itself: the base of a section and the two post steps. */
export const SECTION_FORMS = new Set(['divide by value if style, not below the base', 'max(C, base - perLevel*level)'])

function skipped(term: SkillTerm, env: SkillTermEnv): boolean {
  const { vocabulary } = env.tables
  if (term.notModelled !== undefined || term.scaling !== undefined) return true
  if (term.loads === vocabulary.astralField) return true
  const read = term.loads ?? term.calls
  if (read !== undefined && bucket(env, read) === 'event') return true
  const hero = env.tables.masteryHeroByIl.get(term.il.k ?? '') ?? env.tables.masteryHeroByIl.get(term.il.read ?? '')
  return hero !== undefined && hero !== env.inst.heroId
}

function helperValue(term: SkillTerm, env: SkillTermEnv): number {
  const ref = term.il.read ?? ''
  if (term.calls === env.tables.vocabulary.perkHelper) {
    const perk = perkReadAt(env.tables, ref)
    if (!perk) throw new Error(`skill term ${term.id}: no map perk is read at ${ref}`)
    return perkValue(perk, env.ctx, env.tables)
  }
  const bonus = bonusReadAt(env.tables, ref)
  if (!bonus) throw new Error(`skill term ${term.id}: no placement bonus is read at ${ref}`)
  return placementValue(bonus, env.inst, env.ctx, env.tables)
}

/** The level or value a term reads: a helper value, a nested method, the duration, or a field. */
function termRead(term: SkillTerm, env: SkillTermEnv): number {
  const { vocabulary } = env.tables
  if (term.calls === vocabulary.perkHelper || term.calls === vocabulary.placementHelper) return helperValue(term, env)
  if (term.calls !== undefined) {
    if (!env.nested) throw new Error(`skill term ${term.id}: nothing evaluates ${term.calls}`)
    return env.nested(term.calls)
  }
  if (term.loads === vocabulary.durationField) {
    if (env.duration === undefined) throw new Error(`skill term ${term.id}: the duration is not known yet`)
    return env.duration
  }
  if (term.loads === undefined) throw new Error(`skill term ${term.id}: reads nothing`)
  return readLevel(term.loads, env)
}

const factorOf = (op: string, value: number): Factor => ({ op: op === 'mul' ? 'mul' : 'add', value: op === 'mul' ? f32(value) : value })

function linearForm(term: SkillTerm, env: SkillTermEnv): Factor | null {
  const k = term.perLevel ?? 0
  switch (term.form) {
    case 'perLevel*level': return { op: 'add', value: k * termRead(term, env) }
    case '1 + perLevel*level':
    case '1 + perLevel*perk':
    case '1 + perLevel*slotLevel': return { op: 'mul', value: onePlus32(k, termRead(term, env)) }
    case '1 - perLevel*level':
    case '1 - perLevel*perk':
    case '1 - perLevel*slotLevel': return { op: 'mul', value: oneMinus32(k, termRead(term, env)) }
    case 'perLevel*L': return { op: 'add', value: scaled32(k, termRead(term, env)) }
    default: return null
  }
}

function otherForm(term: SkillTerm, env: SkillTermEnv): Factor | null {
  switch (term.form) {
    case 'field': {
      // A multiplying field acts only while it is set (> 0): the cooldown speed buffs another hero's skill
      // writes. The value of a called method (the global cooldown factor) always applies, even at 0 or
      // below; the cooldown floor then holds it.
      const value = termRead(term, env)
      return term.op === 'mul' && term.calls === undefined && value <= 0 ? null : factorOf(term.op, value)
    }
    case 'value if flag': return flagOfTerm(term.loads ?? '', term.index, env) ? factorOf(term.op, term.value ?? 0) : null
    case 'value if style': return env.inst.style === term.style ? factorOf(term.op, term.value ?? 0) : null
    case '1 - (min(field, value) - 1)': return { op: 'mul', value: sub32(1, sub32(Math.min(termRead(term, env), f32(term.value ?? 0)), 1)) }
    case '1 - (field - 1)': return { op: 'mul', value: sub32(1, sub32(termRead(term, env), 1)) }
    case 'durationScale*D': {
      const spec = env.tables.skills.get(env.inst.heroId)
      if (!spec) throw new Error(`no skill table entry for ${env.inst.heroId}`)
      return { op: 'add', value: mul32(f32(termRead(term, env)), f32(spec.timing.durationScale)) }
    }
    case 'round(perLevel*mp*L)': {
      if (env.masteryPower === undefined) throw new Error(`skill term ${term.id}: the mastery power is not known yet`)
      return { op: 'add', value: bbp(env.tables, mul32(mul32(f32(term.perLevel ?? 0), env.masteryPower), termRead(term, env))) }
    }
    default: throw new Error(`skill term ${term.id}: no rule for the form ${term.form}`)
  }
}

/** The factor of one term for this instance, or null when it gives nothing here. */
export function skillTermFactor(term: SkillTerm, env: SkillTermEnv): Factor | null {
  if (skipped(term, env) || term.op === 'base' || SECTION_FORMS.has(term.form)) return null
  return linearForm(term, env) ?? otherForm(term, env)
}
