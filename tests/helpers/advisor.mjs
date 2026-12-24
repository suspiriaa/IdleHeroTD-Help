// Builders for the advisor tests: a small model of made-up upgrades on made-up cells, next to the
// real formulas, trees, currencies and ban values of pipeline/upgrade-model.json, and an account
// state of the shape readAccount returns. Every value is synthetic.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './env.mjs'

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

export const realModel = readJson('pipeline', 'upgrade-model.json')
export const realUpgradeData = readJson('src', 'data', 'upgrade-data.json')

/** The game version of the upgrade data ("v17.02" → "17.02"): the version a save of the data's build reports. */
export const DATA_VERSION = String(Number(/^v?(\d+(?:\.\d+)?)$/i.exec(realUpgradeData.source.label)[1]))
/** A version the data was not built for. */
export const OTHER_VERSION = String(Number(DATA_VERSION) + 1)

/** Hero classes by HeroId for the synthetic game data. */
export const HERO_CLASSES = [0, 1, 2, 0, 1, 2, 0, 1, 2, 0]
export const gameData = { heroes: HERO_CLASSES.map((heroClassIndex) => ({ heroClassIndex })) }

const MAP_COUNT = 7

/** The save field of a synthetic upgrade: its id without the dot. */
export const fieldOf = (id) => id.replace('.', '_')

// A plain cell of each tree: flat-cost trees need no multCost, mastery needs its stop level.
const TREE_CELL = {
  weekly: { multCost: null, extra: {} },
  gems: { multCost: null, extra: {} },
  research: { multCost: 1, extra: {} },
  tournament: { multCost: 1, extra: {} },
  mastery: { multCost: null, extra: { stopCostIncreaseAtLevel: 10 } },
  ultimus: { multCost: 1, extra: { tokenColor: 0 } },
}

/**
 * One synthetic upgrade: `{ id, tree, effect, perLevel, gate, cell, level }`. The cell is named
 * after the id; `cell` overrides its maxLevel, baseCost, multCost, waveReq and extra.
 */
function buildUpgrade(shape) {
  const tree = shape.tree ?? 'weekly'
  const upgrade = {
    id: shape.id, tree, cell: shape.id, saveField: fieldOf(shape.id), effect: shape.effect ?? 'damage',
    perLevel: shape.perLevel ?? 1, gate: { extra: shape.gate ?? null }, evidence: 'x::y IL_0000',
  }
  const cell = {
    cell: shape.id, upgrade: 'damage', upgradeNum: 1, statAmt: 1, maxLevel: 1, baseCost: 1, waveReq: 0,
    ...TREE_CELL[tree], ...shape.cell,
  }
  return { upgrade, cell }
}

/** A model and upgrade data holding only the given upgrades (and the given ban rules). */
export function buildModel(shapes, { banRules = [] } = {}) {
  const built = shapes.map(buildUpgrade)
  const trees = {}
  for (const { upgrade, cell } of built) (trees[upgrade.tree] ??= { cells: [] }).cells.push(cell)
  return {
    model: { ...realModel, upgrades: built.map((entry) => entry.upgrade), banRules },
    upgradeData: { source: realUpgradeData.source, icons: realUpgradeData.icons, trees },
  }
}

const NO_RATE = { currentLog10: null, bestLog10: null }

// The prerequisite levels and flags the gates of the model name (readAccount reads them too).
function gateFields(gate, into = { levels: [], flags: [] }) {
  if (typeof gate !== 'object' || gate === null) return into
  if (gate.kind === 'prereq') into.levels.push(gate.saveField)
  if (gate.kind === 'flag') into.flags.push(gate.saveField)
  for (const inner of gate.conditions ?? []) gateFields(inner, into)
  return into
}

function zeroLevels(model) {
  const levels = {}
  for (const upgrade of model.upgrades) {
    levels[upgrade.saveField] = 0
    if (upgrade.perLevelBonus) levels[upgrade.perLevelBonus.saveField] = 0
    if (upgrade.maxLevelBonus) levels[upgrade.maxLevelBonus.saveField] = 0
    for (const field of gateFields(upgrade.gate.extra).levels) levels[field] = 0
  }
  for (const input of model.paramInputs) if (input.kind === 'level') levels[input.saveField] = 0
  return levels
}

function falseFlags(model) {
  const flags = {}
  for (const input of model.paramInputs) {
    if (input.kind === 'flag') flags[input.index === undefined ? input.saveField : `${input.saveField}[${input.index}]`] = false
  }
  for (const upgrade of model.upgrades) for (const field of gateFields(upgrade.gate.extra).flags) flags[field] = false
  return flags
}

// Every value a ban rule reads, at a fresh-account default: 0 / false, and the log10 of 10 for
// BigDouble amounts (gold and enemy HP start at 10).
function freshBanInputs(model) {
  const inputs = { heroRankSum: 0, maxRankBeforeAscension: 0 }
  const walk = (condition) => {
    if (condition.field) inputs[condition.field] = condition.field.endsWith('_big') ? 1 : ('eq' in condition ? false : 0)
    for (const inner of condition.all ?? condition.any ?? []) walk(inner)
    if (condition.and) walk(condition.and)
  }
  model.banRules.forEach((rule) => walk(rule.condition))
  return inputs
}

/**
 * An account state for `model`. `balances` and `rates` are log10 by currency / rate id; `heroes`
 * lists HeroIds of the active heroes; level, flag and ban input overrides are merged in.
 */
export function buildAccount(model, options = {}) {
  const { bestWave = 32740, wave = bestWave, balances = {}, rates = {}, levels = {}, flags = {}, banInputs = {} } = options
  const { heroes = [0, 1, 2], heroCostLog10 = 150, weakClass = 1, strongClass = 0 } = options
  return {
    version: DATA_VERSION,
    isOldVersion: false,
    progress: { mapIndex: 0, wave, bestWave, bestWaveByMap: Array.from({ length: MAP_COUNT }, (_, at) => (at === 0 ? bestWave : 0)), lastPrestigeWave: 0 },
    enemy: { baseHpLog10: 10, strongClass, weakClass },
    currencies: Object.fromEntries(Object.keys(realModel.currencies).map((id) => [id, { log10: balances[id] ?? -Infinity }])),
    rates: Object.fromEntries(['gold', 'energy', 'exp', 'waves'].map((id) => [id, { ...NO_RATE, ...rates[id] }])),
    levels: { ...zeroLevels(model), ...levels },
    flags: { ...falseFlags(model), ...flags },
    banInputs: { ...freshBanInputs(model), statDailyGiftsClaimed: 100, statMoneySpent: 0, statTimePlayed: 5e6, maxRankBeforeAscension: 3000, ...banInputs },
    activeHeroes: heroes.map((heroId) => ({
      heroId, heroClassIndex: HERO_CLASSES[heroId], level: 5000, freeLevels: 0, levelDpsLog10: 100, levelCostLog10: heroCostLog10,
    })),
    heroRanks: HERO_CLASSES.map(() => 0),
    settings: { gameSpeed: 6, automation: false },
    times: { lastPlayed: null },
  }
}

/** Every number of a view, with its path. */
export function numbersOf(value, where = 'view', into = []) {
  if (typeof value === 'number') into.push([where, value])
  else if (value && typeof value === 'object') Object.entries(value).forEach(([key, inner]) => numbersOf(inner, `${where}.${key}`, into))
  return into
}

/** log10 amounts of an empty balance are -Infinity; every other number of a view is finite. */
export const EMPTY_AMOUNT_PATH = /^view\.(kpis\.balances\.\d+\.log10|buy\.\d+\.budgetLog10)$/
