// The skill of a hero instance: skill power sp = round((G + P) × M) (skill-power.json), the mastery
// power, the duration points, active time, cooldown, cooldown speed and instant chance
// (skill-timing.json), the uptime from the table's own forms, and the value of the main effect at sp
// (skills-*.json, skills.json formulas). Everything is float32 except the named double exceptions.
import { accApply, accStart, accValue } from './accumulate'
import type { Acc } from './accumulate'
import { doubleExceptions, f32, mul32, scaled32, skillCore, sub32 } from './f32'
import { evaluateFormula } from './formula'
import { gatedAttribute } from './reads'
import { skillTermFactor } from './skill-terms'
import type { SkillTermEnv } from './skill-terms'
import { bbp, fieldName, ilMethod, tablesOf } from './tables'
import type { SkillEffect, SkillSpec, SkillTerm, TimingSection } from './tables'
import type { SkillStats } from './types'

// The sum or product of terms, applied in table order.
function combine(terms: SkillTerm[], env: SkillTermEnv, start: Acc): Acc {
  let acc = start
  for (const term of terms) {
    const factor = skillTermFactor(term, env)
    if (factor) acc = accApply(acc, factor)
  }
  return acc
}

/** Skill power sp: the global (G) and personal (P) points as ints, their float32 sum times M, rounded half up. */
export function skillPowerOf(env: SkillTermEnv): number {
  const { terms } = env.tables.skillPower
  const points = combine(terms.filter((term) => term.scope !== 'multiplier'), env, accStart('int', 0))
  const product = combine(terms.filter((term) => term.scope === 'multiplier'), env, accStart('single', accValue(points)))
  return bbp(env.tables, accValue(product))
}

/** The mastery power mp (float32 product). */
export const masteryPowerOf = (env: SkillTermEnv): number =>
  accValue(combine(env.tables.skillPower.masteryPower.terms, env, accStart('single', 1)))

function skillSpec(env: SkillTermEnv): SkillSpec {
  const spec = env.tables.skills.get(env.inst.heroId)
  if (!spec) throw new Error(`no skill table entry for ${env.inst.heroId}`)
  return spec
}

const section = (env: SkillTermEnv, name: 'duration' | 'activeTime' | 'cooldown' | 'cooldownSpeed' | 'instantChance'): TimingSection =>
  env.tables.skillTiming[name]

/** Active time A: the base, the share of the duration, the hero's mastery seconds, then the style divisor, not below the base. */
function activeTimeOf(env: SkillTermEnv, spec: SkillSpec): number {
  const { terms } = section(env, 'activeTime')
  const base = f32(spec.timing.activeBase)
  let active = accValue(combine(terms, env, accStart('single', base)))
  for (const term of terms) {
    if (term.form !== 'divide by value if style, not below the base' || env.inst.style !== term.style) continue
    active = Math.max(f32(active / f32(term.value ?? 1)), base)
  }
  return active
}

/** Cooldown C: the base times the global factor (the method the global term calls) and the own terms, at least the floor. */
function cooldownOf(env: SkillTermEnv, spec: SkillSpec): number {
  const { terms } = section(env, 'cooldown')
  const nested = (method: string): number =>
    accValue(combine(terms.filter((term) => term.il.read !== undefined && ilMethod(term.il.read) === method), env, accStart('single', 1)))
  const nestedMethods = new Set(terms.map((term) => term.calls).filter((calls): calls is string => calls !== undefined))
  const own = terms.filter((term) => term.il.read === undefined || !nestedMethods.has(ilMethod(term.il.read)))
  let cooldown = accValue(combine(own, { ...env, nested }, accStart('single', spec.timing.cooldownBase)))
  for (const term of own) {
    if (term.form !== 'max(C, base - perLevel*level)' || term.loads === undefined) continue
    const floor = sub32(f32(term.base?.value ?? 0), scaled32(term.perLevel ?? 0, gatedAttribute(env.inst, fieldName(term.loads), env.tables)))
    cooldown = Math.max(cooldown, floor)
  }
  return cooldown
}

/** The value of the main effect at skill power sp, by its formula (the mean of a random form). */
export function effectValue(effect: SkillEffect, skillPower: number, heroId: string, env: Pick<SkillTermEnv, 'ctx'>): number {
  const tables = tablesOf(env.ctx.models)
  const exception = doubleExceptions(env.ctx.models).get(heroId)
  const core = skillCore(effect.a, effect.b, skillPower, exception)
  const lo = effect.lo?.value ?? 0
  switch (effect.formula) {
    case 'round(a + b*sp)': return bbp(tables, core)
    case 'a + round(b*sp)': return f32(effect.a) + bbp(tables, mul32(f32(effect.b), skillPower))
    case 'min(a + b*sp, cap)': return Math.min(core, f32(effect.cap?.value ?? core))
    case 'uniform(lo, a + b*sp)': return (lo + core) / 2
    case '1 + uniform(0, a + b*sp)': return 1 + core / 2
    case 'uniformInt(lo, a + b*sp)': return (lo + Math.trunc(core) - 1) / 2
    case 'uniformInt(lo, a + round(b*sp))': return (lo + effect.a + bbp(tables, mul32(f32(effect.b), skillPower)) - 1) / 2
    default: return core
  }
}

/**
 * Uptime of the skill by the hero's form (skill-timing.json uptime.forms); W from skill-power.json symbols
 * unless `wait` gives it (tag-timing.ts measures it on the waves played).
 */
export function uptimeOf(
  form: string, timing: { activeTime: number; cooldown: number; instantChance: number; speed: number }, attackSpeed: number, env: Pick<SkillTermEnv, 'tables'>, wait?: number,
): number {
  const formula = env.tables.skillTiming.uptime.forms[form]?.formula
  const waitFormula = env.tables.skillPower.symbols.W?.formula
  if (!formula || !waitFormula) throw new Error(`skill-timing.json has no uptime form ${form}`)
  const W = wait ?? evaluateFormula(waitFormula, { attSpeed: attackSpeed })
  const p = Math.min(1, Math.max(0, timing.instantChance / env.tables.numbers.rollRange))
  return evaluateFormula(formula, { A: timing.activeTime, p, C: timing.cooldown, r: timing.speed, W })
}

/** The skill stats of the instance at the given capped attack speed. */
export function skillStats(env: SkillTermEnv, attackSpeed: number): { skillPower: number; skillUptime: number; skill: SkillStats } {
  const spec = skillSpec(env)
  const masteryPower = masteryPowerOf(env)
  const skillPower = skillPowerOf(env)
  const withPower: SkillTermEnv = { ...env, masteryPower }
  const duration = accValue(combine(section(env, 'duration').terms, withPower, accStart('int', 0)))
  const timingEnv: SkillTermEnv = { ...withPower, duration }
  const activeTime = activeTimeOf(timingEnv, spec)
  const cooldown = cooldownOf(timingEnv, spec)
  const speed = accValue(combine(section(env, 'cooldownSpeed').terms, timingEnv, accStart('single', 1)))
  const instantChance = accValue(combine(section(env, 'instantChance').terms, timingEnv, accStart('int', 0)))
  const skillUptime = uptimeOf(spec.timing.uptime, { activeTime, cooldown, instantChance, speed }, attackSpeed, env)
  const { effect } = spec
  return {
    skillPower,
    skillUptime,
    skill: {
      kind: effect.kind,
      applies: effect.applies,
      formula: effect.formula,
      value: effectValue(effect, skillPower, env.inst.heroId, env),
      uptimeForm: spec.timing.uptime,
      duration,
      activeTime,
      cooldown,
      instantChance,
      cooldownSpeed: speed,
      masteryPower,
    },
  }
}
