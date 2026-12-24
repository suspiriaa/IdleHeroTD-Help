// Which save fields readAccount reads. The fixed ones (progress, settings, hero lists) are named
// here; everything else comes from pipeline/upgrade-model.json, so a new upgrade or input is read
// without a code change.
import type { GateCondition, RawSave, UpgradeModel } from './types'

export const FIXED_FIELDS = {
  version: 'lastVersionPlayed',
  mapIndex: 'onMapNum',
  wave: 'onWaveNum',
  bestWave: 'statHighestWave',
  lastPrestigeWave: 'lastPrestigeWave',
  baseEnemyHp: 'baseEnemyHp_big',
  strongClass: 'strongDmgType',
  weakClass: 'weakDmgType',
  gameSpeed: 'gameSpeed',
  automation: 'isAutomationActive',
  lastPlayed: 'lastTimePlayed',
  activeHeroes: 'listHeroDataActive',
  heroPrefabs: 'listHeroDataPrefabs',
} as const

export const MAP_COUNT = 7
/** Best wave per map: Map1 is map index 0. */
export const BEST_WAVE_MAP_FIELDS: readonly string[] = Array.from({ length: MAP_COUNT }, (_, at) => `statHighestMap${at + 1}`)

/** A save field; `index` picks one entry of a list field. */
export interface FieldRef {
  field: string
  index?: number
}

export interface FieldPlan {
  /** Fields read as upgrade or input levels. */
  levels: string[]
  /** Fields read as booleans. */
  flags: FieldRef[]
  /** Every top-level save field the reader needs. */
  required: FieldRef[]
}

export const refName = (ref: FieldRef): string => (ref.index === undefined ? ref.field : `${ref.field}[${ref.index}]`)

interface GateSets {
  levels: Set<string>
  flags: Map<string, FieldRef>
}

// A gate reads the level of another cell (prereq) or a flag.
function collectGate(gate: GateCondition | string | null, sets: GateSets): void {
  if (typeof gate !== 'object' || gate === null) return
  if (gate.kind === 'prereq' && gate.saveField) sets.levels.add(gate.saveField)
  if (gate.kind === 'flag' && gate.saveField) sets.flags.set(gate.saveField, { field: gate.saveField })
  for (const inner of gate.conditions ?? []) collectGate(inner, sets)
}

function collectUpgrades(model: UpgradeModel, sets: GateSets): void {
  for (const upgrade of model.upgrades) {
    sets.levels.add(upgrade.saveField)
    if (upgrade.perLevelBonus) sets.levels.add(upgrade.perLevelBonus.saveField)
    if (upgrade.maxLevelBonus) sets.levels.add(upgrade.maxLevelBonus.saveField)
    collectGate(upgrade.gate.extra, sets)
  }
}

function collectInputs(model: UpgradeModel, sets: GateSets): void {
  for (const input of model.paramInputs) {
    if (input.kind === 'level') {
      sets.levels.add(input.saveField)
    } else if (input.kind === 'flag') {
      const ref: FieldRef = input.index === undefined ? { field: input.saveField } : { field: input.saveField, index: input.index }
      sets.flags.set(refName(ref), ref)
    } else {
      throw new Error(`paramInputs: unknown kind "${input.kind}" for ${input.saveField}`)
    }
  }
}

function requiredRefs(model: UpgradeModel, sets: GateSets): FieldRef[] {
  const plain = [
    ...Object.values(FIXED_FIELDS),
    ...BEST_WAVE_MAP_FIELDS,
    ...Object.values(model.currencies).map((currency) => currency.saveField),
    ...Object.values(model.rates).flatMap((rate) => (rate.best ? [rate.current, rate.best] : [rate.current])),
    ...sets.levels,
  ]
  return [...plain.map((field) => ({ field })), ...sets.flags.values()]
}

/** The fields readAccount reads for this model. */
export function planFields(model: UpgradeModel): FieldPlan {
  const sets: GateSets = { levels: new Set(), flags: new Map() }
  collectUpgrades(model, sets)
  collectInputs(model, sets)

  const byName = new Map(requiredRefs(model, sets).map((ref) => [refName(ref), ref]))
  return {
    levels: [...sets.levels],
    flags: [...sets.flags.values()],
    required: [...byName.values()],
  }
}

/** Every save field the reader needs for this model, as written in the save (`field[index]` for list entries), sorted. */
export function requiredSaveFields(model: UpgradeModel): string[] {
  return planFields(model).required.map(refName).sort()
}

/** The needed fields that are absent from the save: a missing key, or a list too short for its entry. */
export function findMissingFields(raw: RawSave, required: FieldRef[]): string[] {
  const missing = required.filter((ref) => {
    if (!Object.hasOwn(raw, ref.field)) return true
    if (ref.index === undefined) return false
    const list = raw[ref.field]
    return !Array.isArray(list) || list.length <= ref.index
  })
  return missing.map(refName).sort()
}
