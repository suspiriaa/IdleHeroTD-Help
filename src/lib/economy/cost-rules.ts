// The cost rule of each upgrade tree, as the game's upgrade panels price a level (ii::ccb research,
// if::cbv prestige, iv::cdg tech and supreme tech, ix::cdh tournament, jd::cdt weekly, ja::cdn
// ultimus, hx::cbm gems, ia::cbn mastery). The shapes are the game's; every constant comes from
// trees[*].costParams or the cell. n is always the level being bought.
import { roundHalfEven, roundHalfUpSingle, single } from './game-math'
import type { CostCap, CostParams, LevelMultCost, UpgradeCell } from './types'

/** What a rule reads beyond the cell: the max level after max-level bonuses. */
export interface CostContext {
  maxLevel: number
}

/** A stretch of levels whose cost follows one formula, so it can be summed in closed form. */
export type Piece =
  | { kind: 'flat'; from: number; to: number; log10Cost: number }
  /** 10^log10Scale x n^power x (1 + linear x n) */
  | { kind: 'power'; from: number; to: number; log10Scale: number; power: number; linear: number }
  /** 10^log10Scale x ratio^(n - 1) */
  | { kind: 'geometric'; from: number; to: number; log10Scale: number; ratio: number }
  /** No closed form: the levels are added one by one. */
  | { kind: 'levels'; from: number; to: number }

export interface CostRule {
  levelCostLog10(n: number): number
  pieces(from: number, to: number): Piece[]
}

type RuleFactory = (params: CostParams, cell: UpgradeCell, ctx: CostContext) => CostRule

/** Costs below this are rounded as the game does (Mathf.Round / BigDouble round); above it rounding is below double precision. */
const ROUNDING_LIMIT_LOG10 = 15
const UPGRADE_NUM_CAP_KEY = /^upgradeNum(\d+)BaseCostFactor$/

function need<T>(value: T | undefined | null, name: string): T {
  if (value === undefined || value === null) throw new Error(`upgrade model: costParams.${name} is missing`)
  return value
}

function multCostOf(cell: UpgradeCell): number {
  if (typeof cell.multCost !== 'number') throw new Error(`cell "${cell.cell}": multCost is missing`)
  return cell.multCost
}

// log10 of a cost given as log10, rounded to an integer while the integer is representable.
function roundedLog10(log10Cost: number): number {
  return log10Cost < ROUNDING_LIMIT_LOG10 ? Math.log10(roundHalfEven(10 ** log10Cost)) : log10Cost
}

// The levels where a new piece starts split [from, to] into ranges.
function splitAt(from: number, to: number, starts: number[]): Array<[number, number]> {
  const cuts = [...new Set(starts)].filter((start) => start > from && start <= to).sort((a, b) => a - b)
  const bounds = [from, ...cuts, to + 1]
  return bounds.slice(0, -1).map((start, index): [number, number] => [start, bounds[index + 1] - 1])
}

// The smallest level in [from, to] that satisfies a monotone predicate, or to + 1.
function firstLevel(from: number, to: number, holds: (n: number) => boolean): number {
  let low = from
  let high = to + 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (holds(middle)) high = middle
    else low = middle + 1
  }
  return low
}

interface VaryingMult {
  at(n: number): number
  /** From this level on the multCost no longer changes. */
  constantFrom: number
}

// The rank exp cells use multCost = base + min(n / levelDivisor, maxAdd) instead of the cell value.
function varyingMult(levelMult: LevelMultCost | undefined, cell: UpgradeCell): VaryingMult | null {
  if (!levelMult || cell.upgrade !== levelMult.cellUpgrade) return null
  return {
    at: (n) => levelMult.base + Math.min(n / levelMult.levelDivisor, levelMult.maxAdd),
    constantFrom: Math.ceil(levelMult.levelDivisor * levelMult.maxAdd),
  }
}

// Ranges below `constantFrom` are summed level by level; the rest follow `pieceFor`.
function withVaryingMult(varying: VaryingMult | null, from: number, to: number, pieceFor: (a: number, b: number) => Piece[]): Piece[] {
  if (!varying) return pieceFor(from, to)
  return splitAt(from, to, [varying.constantFrom]).flatMap(([a, b]) =>
    b < varying.constantFrom ? [{ kind: 'levels' as const, from: a, to: b }] : pieceFor(a, b))
}

// base x (int)n^power, capped at capLog10 from the first level that reaches it.
function cappedPower(from: number, to: number, base: number, power: number, capLog10: number, rule: Pick<CostRule, 'levelCostLog10'>): Piece[] {
  const capped = firstLevel(from, to, (n) => rule.levelCostLog10(n) >= capLog10)
  const pieces: Piece[] = []
  if (capped > from) pieces.push({ kind: 'power', from, to: capped - 1, log10Scale: Math.log10(base), power, linear: 0 })
  if (capped <= to) pieces.push({ kind: 'flat', from: capped, to, log10Cost: capLog10 })
  return pieces
}

// Integer arithmetic of the tech / tournament / ultimus panels: base x (int)Math.Pow(n, mult).
const intPowerCost = (base: number, n: number, power: number): number => base * Math.trunc(n ** power)

const research: RuleFactory = (params, cell) => {
  const varying = varyingMult(params.rankExpMultCost, cell)
  const multAt = (n: number): number => (varying ? varying.at(n) : multCostOf(cell))
  const log10Base = Math.log10(cell.baseCost)
  return {
    levelCostLog10: (n) => roundedLog10(log10Base + multAt(n) * Math.log10(n)),
    pieces: (from, to) => withVaryingMult(varying, from, to, (a, b) => [
      { kind: 'power', from: a, to: b, log10Scale: log10Base, power: multAt(a), linear: 0 },
    ]),
  }
}

const prestige: RuleFactory = (params, cell) => {
  const maxLevel = cell.maxLevel
  const steps = need(params.cumulativeFactors, 'cumulativeFactors').map((step) => ({
    from: roundHalfUpSingle(single(maxLevel) * single(step.fromFractionOfMax)),
    log10Factor: Math.log10(step.factor),
  }))
  const factorLog10 = (n: number): number => steps.reduce((found, step) => (n >= step.from ? step.log10Factor : found), 0)
  const largeMax = params.largeMax && maxLevel > params.largeMax.whenMaxLevelAbove ? params.largeMax : null
  const linearAt = (n: number): number => (largeMax && n > largeMax.whenLevelAbove ? largeMax.perLevel : 0)
  const overrideField = need(params.overrideField, 'overrideField')
  const override = cell.extra[overrideField]
  if (typeof override !== 'number' && typeof override !== 'boolean') throw new Error(`cell "${cell.cell}": ${overrideField} is missing`)
  const isOverride = Boolean(override)
  const varying = varyingMult(params.killExpMultCost, cell)
  const multAt = (n: number): number => (varying ? varying.at(n) : multCostOf(cell))
  const log10Base = Math.log10(cell.baseCost)
  const shapeLog10 = (n: number): number => (isOverride ? (n - 1) * Math.log10(multAt(n)) : multAt(n) * Math.log10(n))

  const pieceFor = (a: number, b: number): Piece[] => {
    const log10Scale = log10Base + factorLog10(a)
    if (!isOverride) return [{ kind: 'power', from: a, to: b, log10Scale, power: multAt(a), linear: linearAt(a) }]
    if (linearAt(a) !== 0) return [{ kind: 'levels', from: a, to: b }]
    return [{ kind: 'geometric', from: a, to: b, log10Scale, ratio: multAt(a) }]
  }
  const starts = [...steps.map((step) => step.from), ...(largeMax ? [largeMax.whenLevelAbove + 1] : [])]
  return {
    levelCostLog10: (n) => roundedLog10(log10Base + shapeLog10(n) + factorLog10(n) + Math.log10(1 + linearAt(n) * n)),
    pieces: (from, to) => splitAt(from, to, starts).flatMap(([a, b]) => withVaryingMult(varying, a, b, pieceFor)),
  }
}

const tech: RuleFactory = (params, cell, ctx) => {
  const above = need(params.aboveBaseMax, 'aboveBaseMax')
  const cap = need(params.cap, 'cap')
  const isCapped = ctx.maxLevel > need(cap.whenAdjMaxLevelAbove, 'cap.whenAdjMaxLevelAbove')
  const capFactor = need(cap.baseFactor, 'cap.baseFactor')
  // Above the cell's own max (reachable through supreme max-level bonuses) base and mult change.
  const sideOf = (n: number) => (n > cell.maxLevel
    ? { base: cell.baseCost * above.baseCostFactor, power: multCostOf(cell) + above.multCostAdd }
    : { base: cell.baseCost, power: multCostOf(cell) })
  const capLog10Of = (base: number): number => (isCapped ? Math.log10(base * capFactor) : Infinity)
  const rule: CostRule = {
    levelCostLog10: (n) => {
      const { base, power } = sideOf(n)
      return Math.min(Math.log10(intPowerCost(base, n, power)), capLog10Of(base))
    },
    pieces: (from, to) => splitAt(from, to, [cell.maxLevel + 1]).flatMap(([a, b]) => {
      const { base, power } = sideOf(a)
      return cappedPower(a, b, base, power, capLog10Of(base), rule)
    }),
  }
  return rule
}

const tournament: RuleFactory = (params, cell) => {
  const cap = need(params.cap, 'cap')
  const capValue = cell.maxLevel >= need(cap.whenMaxLevelAtLeast, 'cap.whenMaxLevelAtLeast')
    ? cell.baseCost * need(cap.baseCostFactor, 'cap.baseCostFactor')
    : need(cap.otherwise, 'cap.otherwise')
  const power = multCostOf(cell)
  const rule: CostRule = {
    levelCostLog10: (n) => Math.min(Math.log10(intPowerCost(cell.baseCost, n, power)), Math.log10(capValue)),
    pieces: (from, to) => cappedPower(from, to, cell.baseCost, power, Math.log10(capValue), rule),
  }
  return rule
}

// The ultimus factor for this cell's upgradeNum (an `upgradeNum<N>BaseCostFactor` key), if any.
function upgradeNumFactor(largeMax: Readonly<Record<string, number>>, upgradeNum: number | null): number | undefined {
  const entry = Object.entries(largeMax).find(([key]) => Number(UPGRADE_NUM_CAP_KEY.exec(key)?.[1]) === upgradeNum)
  return entry?.[1]
}

function ultimusCapFactor(cap: CostCap, cell: UpgradeCell): number {
  const largeMax = need(cap.largeMax, 'cap.largeMax')
  if (cell.maxLevel <= need(largeMax.whenMaxLevelAbove, 'cap.largeMax.whenMaxLevelAbove')) return need(cap.baseCostFactor, 'cap.baseCostFactor')
  return upgradeNumFactor(largeMax, cell.upgradeNum) ?? need(largeMax.baseCostFactor, 'cap.largeMax.baseCostFactor')
}

const ultimus: RuleFactory = (params, cell) => {
  const cap = need(params.cap, 'cap')
  const aboveLevel = need(cap.aboveLevel, 'cap.aboveLevel')
  const capFactor = ultimusCapFactor(cap, cell)
  const power = multCostOf(cell)
  const capLog10At = (n: number): number =>
    Math.log10(cell.baseCost * (n > aboveLevel.level ? aboveLevel.baseCostFactor : capFactor))
  const rule: CostRule = {
    levelCostLog10: (n) => Math.min(Math.log10(intPowerCost(cell.baseCost, n, power)), capLog10At(n)),
    pieces: (from, to) => splitAt(from, to, [aboveLevel.level + 1])
      .flatMap(([a, b]) => cappedPower(a, b, cell.baseCost, power, capLog10At(a), rule)),
  }
  return rule
}

const flat: RuleFactory = (_params, cell) => {
  const log10Cost = Math.log10(cell.baseCost)
  return { levelCostLog10: () => log10Cost, pieces: (from, to) => [{ kind: 'flat', from, to, log10Cost }] }
}

const mastery: RuleFactory = (params, cell) => {
  const field = need(params.capField, 'capField')
  const stop = cell.extra[field]
  if (typeof stop !== 'number') throw new Error(`cell "${cell.cell}": ${field} is missing`)
  const log10Base = Math.log10(cell.baseCost)
  const rule: CostRule = {
    levelCostLog10: (n) => log10Base + Math.log10(Math.min(n, stop)),
    pieces: (from, to) => cappedPower(from, to, cell.baseCost, 1, log10Base + Math.log10(stop), rule),
  }
  return rule
}

/** Cost rule by `trees[*].costRule`. Supreme tech is the tech rule (one panel method for both). */
export const COST_RULES: Readonly<Record<string, RuleFactory>> = {
  research, prestige, tech, supremeTech: tech, tournament, weekly: flat, ultimus, gems: flat, mastery,
}
