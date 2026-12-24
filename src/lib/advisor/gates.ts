// Which levels of an upgrade the advisor may propose: the cell's own wave requirement and the extra
// gates of the model (`gateKinds`). An upgrade with an outOfScope gate is never proposed.
import type { UpgradeCell } from '../economy/types'
import type { AdvisorGate, AdvisorUpgrade } from './types'

/** What the gates read from the account. */
export interface GateInputs {
  bestWave: number
  levels: Readonly<Record<string, number>>
  flags: Readonly<Record<string, boolean>>
  rankValues: Readonly<Record<string, number>>
}

/** How far an upgrade may go. */
export interface StepLimit {
  /** The highest level that may be proposed. */
  topLevel: number
}

/** A gate written as this text could not be settled; such an upgrade is never proposed. */
const UNKNOWN_GATE = 'unknown'
/** The gate kind of an upgrade the guide never proposes. */
export const OUT_OF_SCOPE = 'outOfScope'

/** The account value behind a heroRank gate, by the hero list and hero field it names (readAccount derives it). */
const HERO_RANK_INPUTS: Readonly<Record<string, string>> = {
  'listHeroDataPrefabs.highestRankBeforeAscension': 'maxRankBeforeAscension',
}

interface GateState {
  open: boolean
  topLevel: number
  /** A waveByLevel gate replaces the cell's waveReq. */
  replacesWaveReq: boolean
}

function need(value: number | undefined, what: string, id: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${id}: the gate has no ${what}`)
  return value
}

function numberIn(record: Readonly<Record<string, number>>, key: string | undefined, id: string): number {
  const value = key === undefined ? undefined : record[key]
  if (typeof value !== 'number' || Number.isNaN(value)) throw new Error(`${id}: the account has no value for ${String(key)}`)
  return value
}

function flagIn(flags: Readonly<Record<string, boolean>>, key: string | undefined, id: string): boolean {
  const value = key === undefined ? undefined : flags[key]
  if (typeof value !== 'boolean') throw new Error(`${id}: the account has no flag ${String(key)}`)
  return value
}

function heroRankOf(gate: AdvisorGate, inputs: GateInputs, id: string): number {
  const key = HERO_RANK_INPUTS[`${gate.listField}.${gate.heroField}`]
  if (!key) throw new Error(`${id}: no account value for the hero rank ${gate.listField}.${gate.heroField}`)
  return numberIn(inputs.rankValues, key, id)
}

// Buying from level L needs bestWave >= base + perLevel x L, so the last level it opens is
// floor((bestWave - base) / perLevel) + 1.
function withWaveByLevel(state: GateState, gate: AdvisorGate, inputs: GateInputs, id: string): GateState {
  const top = Math.floor((inputs.bestWave - need(gate.base, 'base', id)) / need(gate.perLevel, 'perLevel', id)) + 1
  return { ...state, replacesWaveReq: true, topLevel: Math.min(state.topLevel, top) }
}

function withGate(state: GateState, gate: AdvisorGate, inputs: GateInputs, id: string): GateState {
  const openIf = (holds: boolean): GateState => ({ ...state, open: state.open && holds })
  switch (gate.kind) {
    case 'all': return (gate.conditions ?? []).reduce((next, inner) => withGate(next, inner, inputs, id), state)
    case 'minWave': return openIf(inputs.bestWave >= need(gate.wave, 'wave', id))
    case 'flag': return openIf(flagIn(inputs.flags, gate.saveField, id))
    case 'prereq': return openIf(numberIn(inputs.levels, gate.saveField, id) >= need(gate.minLevel, 'minLevel', id))
    case 'heroRank': return openIf(heroRankOf(gate, inputs, id) >= need(gate.minRank, 'minRank', id))
    case 'waveByLevel': return withWaveByLevel(state, gate, inputs, id)
    case OUT_OF_SCOPE: return openIf(false)
    default: throw new Error(`${id}: unknown gate kind "${gate.kind}"`)
  }
}

// The model gates of an upgrade applied to the account; null for a gate that could not be settled.
function gateStateOf(upgrade: AdvisorUpgrade, maxLevel: number, inputs: GateInputs): GateState | null {
  const extra = upgrade.gate.extra
  if (typeof extra === 'string') {
    if (extra === UNKNOWN_GATE) return null
    throw new Error(`${upgrade.id}: unknown gate "${extra}"`)
  }
  const start: GateState = { open: true, topLevel: maxLevel, replacesWaveReq: false }
  return extra === null ? start : withGate(start, extra, inputs, upgrade.id)
}

/**
 * The levels an upgrade may be bought up to, or null when its gates keep it shut. `maxLevel` is
 * the cell's max level after max-level bonuses.
 */
export function stepLimit(upgrade: AdvisorUpgrade, cell: UpgradeCell, maxLevel: number, inputs: GateInputs): StepLimit | null {
  const state = gateStateOf(upgrade, maxLevel, inputs)
  if (!state) return null
  const waveReqMet = state.replacesWaveReq || cell.waveReq === null || inputs.bestWave >= cell.waveReq
  return state.open && waveReqMet ? { topLevel: state.topLevel } : null
}

// True for a gate that holds an outOfScope leaf (on its own or inside `all`).
const hasOutOfScope = (gate: AdvisorGate | string | null): boolean =>
  typeof gate === 'object' && gate !== null && (gate.kind === OUT_OF_SCOPE || (gate.conditions ?? []).some(hasOutOfScope))

/** True when the guide never proposes the upgrade, whatever the account. */
export const isOutOfScope = (upgrade: AdvisorUpgrade): boolean => hasOutOfScope(upgrade.gate.extra)
