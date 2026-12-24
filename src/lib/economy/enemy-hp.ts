// Enemy base HP per wave, after cf::bbd. Wave w grows HP by g(w) = base x band x ci::bhx (the HP growth
// factor, `bhc` in this code; cf::bbd IL_01C3, IL_0F7D), where base
// depends on w % 5 / w % 10 and band on the wave range: HP(w) = Round((HP(w - 1) + 4) x (1 + g(w))),
// from HP 10 at the start of a run. A skip roll that hits leaves one wave's HP unchanged; the curve
// uses its expected effect, the growth exponent times (1 - skip chance).
//
// While HP is small the integer recurrence runs exactly (single-precision growth, ties to even).
// Above EXACT_HP_LIMIT the +4 is below double precision, so the log growth is a closed-form sum:
// inside one band it only depends on the wave's residue modulo the growth period.
import { log10Add } from './log-number'
import { roundHalfEven, single } from './game-math'
import type { EnemyHpFormula } from './types'

/** What an HP curve depends on. `skipChance` is in percent, as ci.bie returns it. */
export interface HpCurveParams {
  bhc: number
  skipChance: number
  model: { formulas: { enemyHp: EnemyHpFormula } }
}

/** The recurrence runs on integers until HP passes this; doubles are exact integers to 2^53. */
const EXACT_HP_LIMIT = 1e15
/** Upper bound of the integer phase, for curves that grow very slowly (skip chance near 100%). */
const EXACT_WAVE_LIMIT = 20000
/** The wave counter is a 32-bit int in the save. */
export const MAX_WAVE = 2 ** 31 - 1
const PERCENT = 100
const CURVE_CACHE_LIMIT = 256

interface GrowthClass {
  modulus: number | null
  base: number
}

interface Band {
  limit: number
  factor: number
}

interface Segment {
  from: number
  to: number
  startLog10: number
  /** prefix[k]: log growth of the residues 0..k-1 of one period. */
  prefix: Float64Array
  /** cumulative(from - 1) of this segment's residue table. */
  offset: number
}

interface HpCurve {
  exactLog10: Float64Array
  lastExactWave: number
  segments: Segment[]
}

interface ParsedFormula {
  startHp: number
  flatAdd: number
  classes: GrowthClass[]
  bands: Band[]
  period: number
  curves: Map<string, HpCurve>
}

const parsedFormulas = new WeakMap<EnemyHpFormula, ParsedFormula>()

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

// `everyN` applies to waves divisible by N; the classes are tested in growthPrecedence order.
function parseClasses(formula: EnemyHpFormula): GrowthClass[] {
  const classes = formula.growthPrecedence.map((key): GrowthClass => {
    const base = formula.growth[key]
    if (typeof base !== 'number') throw new Error(`enemyHp.growth has no value for "${key}"`)
    if (key === 'default') return { modulus: null, base }
    const match = /^every(\d+)$/.exec(key)
    if (!match) throw new Error(`enemyHp.growthPrecedence: unknown growth class "${key}"`)
    return { modulus: Number(match[1]), base }
  })
  if (classes.at(-1)?.modulus !== null) throw new Error('enemyHp.growthPrecedence must end with "default"')
  return classes
}

function parseBands(formula: EnemyHpFormula): Band[] {
  const bands = formula.bands.map(([limit, factor]): Band => {
    if (typeof factor !== 'number') throw new Error('enemyHp.bands: every band needs a factor')
    return { limit: limit === null ? Infinity : Number(limit), factor }
  })
  const ascending = bands.every((band, index) => index === 0 || band.limit > bands[index - 1].limit)
  if (!ascending || bands.at(-1)?.limit !== Infinity) throw new Error('enemyHp.bands must ascend and end with the open band')
  return bands
}

function parse(formula: EnemyHpFormula): ParsedFormula {
  const known = parsedFormulas.get(formula)
  if (known) return known
  if (!(formula.startHp > 0) || !Number.isFinite(formula.flatAdd)) throw new Error('enemyHp: startHp and flatAdd must be numbers')
  const classes = parseClasses(formula)
  const moduli = classes.flatMap((entry) => (entry.modulus === null ? [] : [entry.modulus]))
  const period = moduli.reduce((lcm, modulus) => (lcm * modulus) / gcd(lcm, modulus), 1)
  const parsed: ParsedFormula = {
    startHp: formula.startHp, flatAdd: formula.flatAdd, classes, bands: parseBands(formula), period, curves: new Map(),
  }
  parsedFormulas.set(formula, parsed)
  return parsed
}

function baseGrowth(wave: number, classes: GrowthClass[]): number {
  const match = classes.find((entry) => entry.modulus === null || wave % entry.modulus === 0)
  return (match as GrowthClass).base
}

const bandOf = (wave: number, bands: Band[]): Band => bands.find((band) => wave < band.limit) as Band

// The game multiplies in single precision: base x band, then x ci::bhx (bhc).
const growthFrom = (base: number, band: number, bhc: number): number => single(single(single(base) * single(band)) * single(bhc))

/** g(wave): the HP growth of the wave the run advances to, before the + 1. */
export function growth(wave: number, bhc: number, formula: EnemyHpFormula): number {
  const parsed = parse(formula)
  return growthFrom(baseGrowth(wave, parsed.classes), bandOf(wave, parsed.bands).factor, bhc)
}

const growthFactor = (wave: number, bhc: number, parsed: ParsedFormula): number =>
  single(1 + growthFrom(baseGrowth(wave, parsed.classes), bandOf(wave, parsed.bands).factor, bhc))

/** log10 HP after the run advances to `wave` from HP 10^log10Hp, with no skip. */
export function nextWaveHpLog10(log10Hp: number, wave: number, bhc: number, formula: EnemyHpFormula): number {
  const parsed = parse(formula)
  const factor = growthFactor(wave, bhc, parsed)
  if (10 ** log10Hp <= EXACT_HP_LIMIT) {
    return Math.log10(roundHalfEven((roundHalfEven(10 ** log10Hp) + parsed.flatAdd) * factor))
  }
  return log10Add(log10Hp, Math.log10(parsed.flatAdd)) + Math.log10(factor)
}

// One wave of the integer phase; `keep` = 1 - skip chance scales the log growth of the wave.
function exactStep(hp: number, wave: number, bhc: number, keep: number, parsed: ParsedFormula): number {
  const grown = (hp + parsed.flatAdd) * growthFactor(wave, bhc, parsed)
  return roundHalfEven(keep === 1 ? grown : hp * (grown / hp) ** keep)
}

function residuePrefix(band: number, bhc: number, keep: number, parsed: ParsedFormula): Float64Array {
  const prefix = new Float64Array(parsed.period + 1)
  for (let residue = 0; residue < parsed.period; residue++) {
    const factor = single(1 + growthFrom(baseGrowth(residue, parsed.classes), band, bhc))
    prefix[residue + 1] = prefix[residue] + keep * Math.log10(factor)
  }
  return prefix
}

// Log growth of waves 0..x of a residue table (wave 0 included so that differences are exact).
function cumulative(prefix: Float64Array, x: number): number {
  const period = prefix.length - 1
  return Math.floor((x + 1) / period) * prefix[period] + prefix[(x + 1) % period]
}

function buildSegments(firstWave: number, startLog10: number, bhc: number, keep: number, parsed: ParsedFormula): Segment[] {
  const segments: Segment[] = []
  let lower = 1
  let log10Hp = startLog10
  for (const band of parsed.bands) {
    const upper = Math.min(band.limit - 1, MAX_WAVE)
    const from = Math.max(lower, firstWave)
    lower = band.limit
    if (upper < from) continue
    const prefix = residuePrefix(band.factor, bhc, keep, parsed)
    const offset = cumulative(prefix, from - 1)
    segments.push({ from, to: upper, startLog10: log10Hp, prefix, offset })
    log10Hp += cumulative(prefix, upper) - offset
  }
  return segments
}

function buildCurve(bhc: number, skipChance: number, parsed: ParsedFormula): HpCurve {
  const keep = 1 - Math.min(Math.max(skipChance, 0), PERCENT) / PERCENT
  const hp = [Number.NaN, parsed.startHp]
  while (hp[hp.length - 1] <= EXACT_HP_LIMIT && hp.length <= EXACT_WAVE_LIMIT) {
    const wave = hp.length
    hp.push(exactStep(hp[wave - 1], wave, bhc, keep, parsed))
  }
  const lastExactWave = hp.length - 1
  const exactLog10 = Float64Array.from(hp, (value) => Math.log10(value))
  return { exactLog10, lastExactWave, segments: buildSegments(lastExactWave + 1, exactLog10[lastExactWave], bhc, keep, parsed) }
}

function curveFor(params: HpCurveParams): HpCurve {
  const parsed = parse(params.model.formulas.enemyHp)
  const key = `${params.bhc}|${params.skipChance}`
  const known = parsed.curves.get(key)
  if (known) return known
  if (!Number.isFinite(params.bhc) || !Number.isFinite(params.skipChance)) throw new RangeError('HP curve: bhc and skipChance must be finite')
  if (parsed.curves.size >= CURVE_CACHE_LIMIT) parsed.curves.clear()
  const curve = buildCurve(params.bhc, params.skipChance, parsed)
  parsed.curves.set(key, curve)
  return curve
}

function curveLog10(curve: HpCurve, wave: number): number {
  if (wave <= curve.lastExactWave) return curve.exactLog10[wave]
  const segment = curve.segments.find((entry) => wave <= entry.to) as Segment
  return segment.startLog10 + cumulative(segment.prefix, wave) - segment.offset
}

/** log10 of the base HP at `wave` (waves below 1 read as wave 1, the start of a run). */
export function log10HpAt(wave: number, params: HpCurveParams): number {
  if (!Number.isInteger(wave)) throw new RangeError(`log10HpAt: wave ${wave} is not an integer`)
  return curveLog10(curveFor(params), Math.min(Math.max(wave, 1), MAX_WAVE))
}

/** The largest wave whose base HP does not exceed 10^targetLog10, or 0 when even wave 1 does. */
export function reachableWave(targetLog10: number, params: HpCurveParams): number {
  if (Number.isNaN(targetLog10)) throw new RangeError('reachableWave: the target is not a number')
  const curve = curveFor(params)
  if (targetLog10 < curveLog10(curve, 1)) return 0
  if (curveLog10(curve, MAX_WAVE) <= targetLog10) return MAX_WAVE
  let low = 1
  let high = MAX_WAVE
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (curveLog10(curve, middle) <= targetLog10) low = middle
    else high = middle
  }
  return low
}
