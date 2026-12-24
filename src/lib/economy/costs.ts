// Upgrade costs as log10: the next level, a block of levels, the max level and the currency.
// A block is summed per piece (a range with one formula) in closed form; short pieces and pieces
// without a closed form are added level by level.
import { COST_RULES } from './cost-rules'
import type { CostContext, CostRule, Piece } from './cost-rules'
import { log10Add } from './log-number'
import { log10GeometricSum, log10PowerSum } from './power-sums'
import type { ModelUpgrade, TreeModel, UpgradeCell } from './types'

export type { CostContext } from './cost-rules'

/** Pieces up to this many levels are added level by level, which keeps the game's rounding. */
const EXPLICIT_PIECE_LEVELS = 64
/** `trees[*].currency` of a tree whose cells name their own token colour. */
const TOKEN_COLOR_CURRENCY = 'tokenColor'

function checkPair(upgrade: ModelUpgrade, cell: UpgradeCell): void {
  if (upgrade.cell !== cell.cell) throw new Error(`${upgrade.id}: the cell "${cell.cell}" is not "${upgrade.cell}"`)
}

/** The rule context of a cell: its max level raised by the upgrade's max-level bonus (tech enemy hp). */
export function costContext(upgrade: ModelUpgrade, cell: UpgradeCell, levels: Readonly<Record<string, number>>): CostContext {
  checkPair(upgrade, cell)
  const bonus = upgrade.maxLevelBonus
  if (!bonus) return { maxLevel: cell.maxLevel }
  const level = levels[bonus.saveField]
  if (!Number.isFinite(level)) throw new Error(`${upgrade.id}: the level of ${bonus.saveField} is missing`)
  return { maxLevel: cell.maxLevel + level * bonus.perLevel }
}

/** True when no further level can be bought: the level is at or above the (raised) max. */
export function isMaxed(upgrade: ModelUpgrade, cell: UpgradeCell, level: number, ctx: CostContext): boolean {
  checkPair(upgrade, cell)
  return level >= ctx.maxLevel
}

/** The model currency id a cell is paid in. */
export function costCurrency(tree: TreeModel, cell: UpgradeCell): string {
  if (tree.currency !== TOKEN_COLOR_CURRENCY) return tree.currency
  const color = cell.extra.tokenColor
  const currency = typeof color === 'number' ? tree.tokenColorCurrencies?.[String(color)] : undefined
  if (!currency) throw new Error(`cell "${cell.cell}": no currency for tokenColor ${String(color)}`)
  return currency
}

function ruleOf(tree: TreeModel, cell: UpgradeCell, ctx: CostContext): CostRule {
  const factory = COST_RULES[tree.costRule]
  if (!factory) throw new Error(`upgrade model: unknown cost rule "${tree.costRule}"`)
  return factory(tree.costParams, cell, ctx)
}

function checkWholeLevels(from: number, to: number): void {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0) throw new RangeError(`levels ${from} -> ${to} are not whole levels`)
}

function checkLevels(from: number, to: number, ctx: CostContext): void {
  checkWholeLevels(from, to)
  if (to > ctx.maxLevel) throw new RangeError(`level ${to} is above the max level ${ctx.maxLevel}`)
}

/** log10 of the cost of the level after `level`. */
export function nextCostLog10(tree: TreeModel, cell: UpgradeCell, level: number, ctx: CostContext): number {
  checkLevels(level, level + 1, ctx)
  return ruleOf(tree, cell, ctx).levelCostLog10(level + 1)
}

function levelByLevelLog10(rule: CostRule, from: number, to: number): number {
  let total = -Infinity
  for (let n = from; n <= to; n++) total = log10Add(total, rule.levelCostLog10(n))
  return total
}

function pieceLog10(piece: Piece, rule: CostRule): number {
  const count = piece.to - piece.from + 1
  if (piece.kind === 'levels' || count <= EXPLICIT_PIECE_LEVELS) return levelByLevelLog10(rule, piece.from, piece.to)
  if (piece.kind === 'flat') return piece.log10Cost + Math.log10(count)
  if (piece.kind === 'geometric') return piece.log10Scale + log10GeometricSum(piece.from, piece.to, piece.ratio)
  const plain = piece.log10Scale + log10PowerSum(piece.from, piece.to, piece.power)
  if (piece.linear === 0) return plain
  return log10Add(plain, piece.log10Scale + Math.log10(piece.linear) + log10PowerSum(piece.from, piece.to, piece.power + 1))
}

/**
 * log10 of the cost of buying the levels after `from` up to `to`, as the sum of the single-level
 * costs. No level (to <= from) costs nothing, -Infinity, whatever `from` is. The tournament and
 * ultimus panels cap one multi-level purchase at `totalCap`; that cap is not applied, so a block
 * never looks cheaper than its levels.
 */
export function costOfLevelsLog10(tree: TreeModel, cell: UpgradeCell, from: number, to: number, ctx: CostContext): number {
  if (to <= from) {
    checkWholeLevels(from, to)
    return -Infinity
  }
  checkLevels(from, to, ctx)
  const rule = ruleOf(tree, cell, ctx)
  return rule.pieces(from + 1, to).reduce((total, piece) => log10Add(total, pieceLog10(piece, rule)), -Infinity)
}
