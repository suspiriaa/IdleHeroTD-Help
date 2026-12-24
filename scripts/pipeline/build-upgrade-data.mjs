// Turns the raw output of scripts/extract-upgrade-data.py into the upgrade data the app ships
// (src/data/upgrade-data.json) and checks it against pipeline/upgrade-model.json. Pure: no file or
// process access.
//
// Upgrade data holds, per tree of the model, every cell of that tree's panel as the game stores it:
// the fields every tree has at the top level (null where a tree's cells lack one) and the tree's own
// fields (token colour, cost cap level, prerequisites, cost override, ...) in `extra`. A prerequisite
// pointer is written as the name of the cell it points to. Per currency icon key of the model it
// holds the icon's path, relative to the public/game-assets/ folder.

/**
 * @typedef {object} UpgradeCell
 * @property {string} cell name of the cell's GameObject; unique within its tree
 * @property {string} upgrade name of the upgrade type the cell raises
 * @property {number | null} upgradeNum
 * @property {number} statAmt
 * @property {number} maxLevel
 * @property {number} baseCost
 * @property {number | null} multCost
 * @property {number | null} waveReq
 * @property {Record<string, unknown>} extra
 */

/**
 * @typedef {object} UpgradeData
 * @property {Record<string, unknown>} source the source of the game data it was built with
 * @property {Record<string, string>} icons currency icon key -> picture path
 * @property {Record<string, { cells: UpgradeCell[] }>} trees in the model's tree order
 */

// Cell fields every tree has, in output order.
const COMMON_FIELDS = ['upgradeNum', 'statAmt', 'maxLevel', 'baseCost', 'multCost', 'waveReq']
// The tech cells call their wave requirement waveRequired.
const FIELD_ALIASES = { waveRequired: 'waveReq' }
const REQUIRED_NUMBERS = ['statAmt', 'maxLevel', 'baseCost']
const OPTIONAL_NUMBERS = ['upgradeNum', 'multCost', 'waveReq']

// Trees that share one cell role, and the cell flag that sends each cell to one of them. The tech
// panel charges supreme tech points for a cell with isSupremeCell set and tech points otherwise (see
// trees.tech.evidence and trees.supremeTech.evidence in the model).
const SHARED_ROLE_SPLITS = {
  techCell: { field: 'isSupremeCell', treeByFlag: { false: 'tech', true: 'supremeTech' } },
}

// Effects whose perLevel is the cell's statAmt / 100 unless the model lists a statAmtException.
const STAT_AMT_EFFECTS = new Set(['damage', 'gold'])
const STAT_AMT_DIVISOR = 100
const STAT_AMT_TOLERANCE = 1e-9

const PATH_LIKE = /[\\/]/
const DRIVE_PREFIX = /^[A-Za-z]:/
const TOKEN_COLOR_CURRENCY = 'tokenColor'

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const isNonEmptyString = (value) => typeof value === 'string' && value !== ''
const asList = (value) => (Array.isArray(value) ? value : [])
const show = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value))
const isReference = (value) => isObject(value) && Object.keys(value).length === 1 && typeof value.ref === 'string'

/** A raw extraction the model cannot be applied to (a shared role without a split or flag, a stray pointer). */
export class UpgradeDataError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UpgradeDataError'
  }
}

// ---- build ----

// Role -> function that names the tree a raw cell of that role belongs to.
function treeChoosers(modelTrees) {
  const treesByRole = new Map()
  for (const [tree, { cellRole }] of Object.entries(modelTrees)) {
    treesByRole.set(cellRole, [...(treesByRole.get(cellRole) ?? []), tree])
  }
  const choosers = new Map()
  for (const [role, trees] of treesByRole) {
    if (trees.length === 1) {
      choosers.set(role, () => trees[0])
      continue
    }
    const split = SHARED_ROLE_SPLITS[role]
    const splitTrees = split ? Object.values(split.treeByFlag).sort() : []
    if (!split || splitTrees.join() !== [...trees].sort().join()) {
      throw new UpgradeDataError(
        `trees ${trees.join(', ')} share the cell role ${role}, and no rule says which cell goes where`,
      )
    }
    choosers.set(role, (raw) => split.treeByFlag[splitFlag(raw, role, split.field)])
  }
  return choosers
}

// The flag a shared role is split on. A flag is one byte in the asset (0 or 1); anything else,
// a missing field included, would send the cell to a tree by accident.
const FLAG_VALUES = new Map([[0, false], [1, true], [false, false], [true, true]])

function splitFlag(raw, role, field) {
  const value = isObject(raw.fields) ? raw.fields[field] : undefined
  if (!FLAG_VALUES.has(value)) {
    throw new UpgradeDataError(`${role} cell ${show(raw.cell)}: ${field} is ${show(value)}, not a flag (0 or 1)`)
  }
  return FLAG_VALUES.get(value)
}

function renamed(fields) {
  const entries = Object.entries(isObject(fields) ? fields : {})
  return Object.fromEntries(entries.map(([name, value]) => [FIELD_ALIASES[name] ?? name, value]))
}

function referencedName(value, name, label, tree, placement) {
  const target = placement.get(value.ref)
  if (!target) {
    throw new UpgradeDataError(`${label}: ${name} points to ${value.ref}, which is no cell of a modelled tree`)
  }
  if (target.tree !== tree) {
    throw new UpgradeDataError(`${label}: ${name} points to cell ${show(target.cell)} of tree ${target.tree}`)
  }
  return target.cell
}

function pickCell(raw, tree, placement) {
  const label = `${tree} cell ${show(raw.cell)}`
  const fields = renamed(raw.fields)
  const cell = { cell: raw.cell, upgrade: raw.upgrade }
  for (const name of COMMON_FIELDS) cell[name] = Object.hasOwn(fields, name) ? fields[name] : null
  cell.extra = Object.fromEntries(
    Object.entries(fields)
      .filter(([name]) => !COMMON_FIELDS.includes(name))
      .map(([name, value]) => [name, isReference(value) ? referencedName(value, name, label, tree, placement) : value]),
  )
  return cell
}

const byCellName = (a, b) => (a.cell < b.cell ? -1 : a.cell > b.cell ? 1 : 0)

/**
 * The currency icon paths: one per distinct `currencies[*].icon` of the model, in model order.
 * @param {{ currencies?: Record<string, { icon?: string }> }} model
 * @returns {Record<string, string>}
 */
export function upgradeIconPaths(model) {
  const keys = Object.values(model.currencies ?? {}).map((currency) => currency?.icon).filter(isNonEmptyString)
  return Object.fromEntries([...new Set(keys)].map((key) => [key, `icons/${key}.webp`]))
}

/**
 * @param {{ roles?: Record<string, { id: string, cell: string, upgrade: string, fields: object }[]> }} rawCells
 *   the extractor's raw-upgrades.json
 * @param {object} model pipeline/upgrade-model.json; keys this module does not read are ignored
 * @param {Record<string, unknown>} source the source of the game data payload
 * @returns {UpgradeData}
 * @throws {UpgradeDataError} when trees share a role without a split rule, or a pointer leaves its tree
 */
export function buildUpgradeData(rawCells, model, source) {
  const modelTrees = model.trees ?? {}
  const choosers = treeChoosers(modelTrees)
  const rawByTree = Object.fromEntries(Object.keys(modelTrees).map((tree) => [tree, []]))
  const placement = new Map()
  for (const [role, choose] of choosers) {
    for (const raw of asList(rawCells?.roles?.[role])) {
      const tree = choose(raw)
      rawByTree[tree].push(raw)
      placement.set(raw.id, { tree, cell: raw.cell })
    }
  }

  const cellsOf = (tree, raws) => raws.map((raw) => pickCell(raw, tree, placement)).sort(byCellName)
  const trees = Object.fromEntries(Object.entries(rawByTree).map(([tree, raws]) => [tree, { cells: cellsOf(tree, raws) }]))
  return { source: { ...source }, icons: upgradeIconPaths(model), trees }
}

/**
 * Every picture the upgrade data points at (paths relative to the assets folder), each once.
 * @param {UpgradeData} data
 * @returns {string[]}
 */
export function referencedUpgradeAssets(data) {
  return [...new Set(Object.values(data.icons ?? {}).filter(isNonEmptyString))]
}

// ---- validate ----

// Relative to the assets folder: no drive, no leading slash, no backslash, no "." or ".." segment.
function isRelativeAssetPath(value) {
  if (!isNonEmptyString(value) || value.includes('\\') || value.startsWith('/') || DRIVE_PREFIX.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function validateSource(source, model) {
  if (!isObject(source)) return ['source is missing']
  const errors = Object.entries(source)
    .filter(([, value]) => typeof value === 'string' && PATH_LIKE.test(value))
    .map(([name]) => `source.${name} contains a filesystem path`)
  if (source.buildGuid !== model.buildGuid) {
    errors.push(
      `the upgrade model is for build ${model.buildGuid}, the data is from build ${source.buildGuid}: `
        + 're-check pipeline/upgrade-model.json against the new build',
    )
  }
  return errors
}

function validateIcons(icons, model) {
  const given = isObject(icons) ? icons : {}
  return Object.keys(upgradeIconPaths(model)).flatMap((key) => {
    if (!Object.hasOwn(given, key)) return [`icons.${key} is missing`]
    if (isRelativeAssetPath(given[key])) return []
    return [`icons.${key} ${show(given[key])} is not a relative path inside the assets folder`]
  })
}

function validateCellValues(cell, label) {
  const errors = []
  if (!isNonEmptyString(cell.upgrade)) errors.push(`${label}: upgrade is ${show(cell.upgrade)}, not a name`)
  for (const name of REQUIRED_NUMBERS) {
    if (!isFiniteNumber(cell[name])) errors.push(`${label}: ${name} is ${show(cell[name])}, not a finite number`)
  }
  for (const name of OPTIONAL_NUMBERS) {
    if (cell[name] !== null && !isFiniteNumber(cell[name])) {
      errors.push(`${label}: ${name} is ${show(cell[name])}, not a finite number or null`)
    }
  }
  if (!isObject(cell.extra)) errors.push(`${label}: extra is not an object`)
  return errors
}

// Cell fields the tree's cost rule reads by name (costParams.overrideField, costParams.capField, ...).
const costFields = (treeModel) =>
  Object.entries(isObject(treeModel.costParams) ? treeModel.costParams : {}).filter(
    ([key, value]) => key.endsWith('Field') && isNonEmptyString(value),
  )

function validateTreeRules(cell, label, treeModel) {
  const extra = isObject(cell.extra) ? cell.extra : {}
  const errors = costFields(treeModel)
    .filter(([, field]) => !Object.hasOwn(extra, field) && !Object.hasOwn(cell, field))
    .map(([key, field]) => `${label}: no field ${field} (costParams.${key})`)
  const tokenCurrencies = isObject(treeModel.tokenColorCurrencies) ? treeModel.tokenColorCurrencies : {}
  if (treeModel.currency === TOKEN_COLOR_CURRENCY && !Object.hasOwn(tokenCurrencies, String(extra.tokenColor))) {
    errors.push(`${label}: tokenColor ${show(extra.tokenColor)} has no currency in tokenColorCurrencies`)
  }
  return errors
}

function duplicateNames(tree, cells) {
  const counts = new Map()
  for (const { cell } of cells) counts.set(cell, (counts.get(cell) ?? 0) + 1)
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([name, count]) => `${tree}: ${count} cells are named ${show(name)}`)
}

// A cost rule that applies to the cell raising one upgrade (costParams.<rule>.cellUpgrade) needs that cell.
function missingRuleCells(tree, cells, treeModel) {
  const raised = new Set(cells.map((cell) => cell.upgrade))
  return Object.entries(isObject(treeModel.costParams) ? treeModel.costParams : {})
    .filter(([, rule]) => isObject(rule) && isNonEmptyString(rule.cellUpgrade) && !raised.has(rule.cellUpgrade))
    .map(([key, rule]) => `${tree}: no cell raises upgrade ${show(rule.cellUpgrade)} (costParams.${key}.cellUpgrade)`)
}

function validateTree(tree, treeData, treeModel) {
  if (!isObject(treeData) || !Array.isArray(treeData.cells)) return [`trees.${tree} is missing`]
  const cells = treeData.cells.filter(isObject)
  const errors = [...duplicateNames(tree, cells), ...missingRuleCells(tree, cells, treeModel)]
  for (const cell of treeData.cells) {
    if (!isObject(cell) || !isNonEmptyString(cell.cell)) {
      errors.push(`${tree}: a cell has no name`)
      continue
    }
    const label = `${tree} cell ${show(cell.cell)}`
    errors.push(...validateCellValues(cell, label), ...validateTreeRules(cell, label, treeModel))
  }
  return errors
}

function validateTrees(trees, modelTrees) {
  const given = isObject(trees) ? trees : {}
  return [
    ...Object.entries(modelTrees).flatMap(([tree, treeModel]) => validateTree(tree, given[tree], treeModel)),
    ...Object.keys(given)
      .filter((tree) => !Object.hasOwn(modelTrees, tree))
      .map((tree) => `trees.${tree}: no such tree in the upgrade model`),
  ]
}

// Every prerequisite condition anywhere in a gate.
function prerequisites(node) {
  if (Array.isArray(node)) return node.flatMap(prerequisites)
  if (!isObject(node)) return []
  return [...(node.kind === 'prereq' ? [node] : []), ...Object.values(node).flatMap(prerequisites)]
}

function validatePrerequisites(upgrade, cell) {
  return prerequisites(upgrade.gate).flatMap(({ slot, cell: required, minLevel }) => {
    const actualCell = cell.extra?.[`prevReqCell${slot}`]
    const actualLevel = cell.extra?.[`prevReqLevel${slot}`]
    if (actualCell === required && actualLevel === minLevel) return []
    return [
      `${upgrade.id}: the model gate needs ${show(required)} at level ${minLevel} (slot ${slot}), `
        + `the cell says ${show(actualCell)} at level ${actualLevel}`,
    ]
  })
}

function validateStatAmt(upgrade, cell) {
  if (!STAT_AMT_EFFECTS.has(upgrade.effect) || upgrade.statAmtException !== undefined) return []
  const fromCell = cell.statAmt / STAT_AMT_DIVISOR
  if (Math.abs(upgrade.perLevel - fromCell) <= STAT_AMT_TOLERANCE * Math.max(1, Math.abs(fromCell))) return []
  return [
    `${upgrade.id}: perLevel ${upgrade.perLevel} differs from statAmt ${cell.statAmt} / ${STAT_AMT_DIVISOR} `
      + `of cell ${show(cell.cell)} and there is no statAmtException`,
  ]
}

function validateUpgrades(trees, model) {
  return asList(model.upgrades).flatMap((upgrade) => {
    const cells = asList(trees?.[upgrade.tree]?.cells).filter((cell) => cell?.cell === upgrade.cell)
    if (cells.length === 0) return [`${upgrade.id}: tree ${upgrade.tree} has no cell ${show(upgrade.cell)}`]
    if (cells.length > 1) {
      return [`${upgrade.id}: tree ${upgrade.tree} has ${cells.length} cells named ${show(upgrade.cell)}`]
    }
    return [...validateStatAmt(upgrade, cells[0]), ...validatePrerequisites(upgrade, cells[0])]
  })
}

function validateCounts(trees, modelTrees, counts) {
  if (!isObject(counts)) return ['upgradeCellCounts is not an object']
  const errors = []
  for (const tree of Object.keys(modelTrees)) {
    if (!Object.hasOwn(counts, tree)) {
      errors.push(`upgradeCellCounts has no entry for tree ${tree}`)
      continue
    }
    const actual = asList(trees?.[tree]?.cells).length
    if (counts[tree] !== actual) errors.push(`upgradeCellCounts.${tree}: expected ${counts[tree]}, got ${actual}`)
  }
  for (const tree of Object.keys(counts)) {
    if (!Object.hasOwn(modelTrees, tree)) errors.push(`upgradeCellCounts.${tree}: no such tree in the upgrade model`)
  }
  return errors
}

/**
 * Checks upgrade data against the upgrade model it was built with: every model tree has its cells,
 * every model upgrade exactly one cell, a damage or gold perLevel equals the cell's statAmt / 100
 * unless the upgrade lists a statAmtException, prerequisite gates match the cells, and the fields
 * the cost rules read are there. The model must be the one made for the data's build; whether that
 * build was reviewed (expectations.buildGuid) is checked with the game data.
 * @param {UpgradeData} upgradeData
 * @param {object} model pipeline/upgrade-model.json; keys this module does not read are ignored
 * @param {{ upgradeCellCounts?: Record<string, number> }} [expectations] the counts are checked when present
 * @returns {string[]} one message per problem; empty when the data is valid
 */
export function validateUpgradeData(upgradeData, model, expectations) {
  const data = isObject(upgradeData) ? upgradeData : {}
  const upgradeModel = isObject(model) ? model : {}
  const modelTrees = isObject(upgradeModel.trees) ? upgradeModel.trees : {}
  return [
    ...validateSource(data.source, upgradeModel),
    ...validateIcons(data.icons, upgradeModel),
    ...validateTrees(data.trees, modelTrees),
    ...validateUpgrades(data.trees, upgradeModel),
    ...(expectations?.upgradeCellCounts === undefined
      ? []
      : validateCounts(data.trees, modelTrees, expectations.upgradeCellCounts)),
  ]
}
