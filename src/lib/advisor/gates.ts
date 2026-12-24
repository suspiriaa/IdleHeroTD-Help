// Which levels of an upgrade the advisor may propose: the cell's own wave requirement, the extra
// gates of the model (`gateKinds`) and the ban caps. A ban cap is the level at which the game's
// ban detector flags the account, so it is a hard limit: proposals stop one level below it.
import type { UpgradeCell } from '../economy/types'
import { comparableThreshold, isLog10Field } from './thresholds'
import type { AdvisorGate, AdvisorUpgrade } from './types'

/** What the gates read from the account. */
export interface GateInputs {
  bestWave: number
  levels: Readonly<Record<string, number>>
  flags: Readonly<Record<string, boolean>>
  banInputs: Readonly<Record<string, number | boolean>>
}

/** How far an upgrade may go. */
export interface StepLimit {
  /** The highest level that may be proposed. */
  topLevel: number
  /** The lowest ban cap that applies to this account, or null. */
  banAtLevel: number | null
}

/** A gate written as this text could not be settled; such an upgrade is never proposed. */
const UNKNOWN_GATE = 'unknown'

/** The account value behind a heroRank gate, by the hero list and hero field it names (readAccount derives it). */
const HERO_RANK_INPUTS: Readonly<Record<string, string>> = {
  'listHeroDataPrefabs.highestRankBeforeAscension': 'maxRankBeforeAscension',
}

interface GateState {
  open: boolean
  topLevel: number
  banAtLevel: number | null
  /** A waveByLevel gate replaces the cell's waveReq. */
  replacesWaveReq: boolean
}

function need(value: number | undefined, what: string, id: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${id}: the gate has no ${what}`)
  return value
}

function numberIn(record: Readonly<Record<string, number | boolean>>, key: string | undefined, id: string): number {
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
  return numberIn(inputs.banInputs, key, id)
}

// A cap applies while every `when` term holds; a term the save cannot answer counts as holding.
function capApplies(gate: AdvisorGate, inputs: GateInputs, id: string): boolean {
  return (gate.when ?? []).every((term) => {
    const value = inputs.banInputs[term.saveField]
    const isLog10 = isLog10Field(term.saveField)
    return typeof value !== 'number' || Number.isNaN(value) || value < comparableThreshold(term.below, isLog10, id)
  })
}

function withCap(state: GateState, gate: AdvisorGate, inputs: GateInputs, id: string): GateState {
  if (!capApplies(gate, inputs, id)) return state
  const cap = need(gate.banAtLevel, 'banAtLevel', id)
  return { ...state, topLevel: Math.min(state.topLevel, cap - 1), banAtLevel: Math.min(state.banAtLevel ?? Infinity, cap) }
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
    case 'banCap': return withCap(state, gate, inputs, id)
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
  const start: GateState = { open: true, topLevel: maxLevel, banAtLevel: null, replacesWaveReq: false }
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
  return state.open && waveReqMet ? { topLevel: state.topLevel, banAtLevel: state.banAtLevel } : null
}

/**
 * The lowest ban cap of an upgrade that applies to this account, whether or not its other gates are
 * open yet (a plan can open them); null when none applies.
 */
export function banCapOf(upgrade: AdvisorUpgrade, inputs: GateInputs): number | null {
  return gateStateOf(upgrade, Infinity, inputs)?.banAtLevel ?? null
}
