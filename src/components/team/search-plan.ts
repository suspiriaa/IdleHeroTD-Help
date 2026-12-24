// How the team screen asks for a search: a few workers side by side, each with the same request and its
// own seed from one base seed (their results are merged with mergeResults); the time budget of the fast
// and the deep search; the account of the context; the saved presets as starting points. Pure.
import { neutralTeamAccount } from '../../lib/team-account/neutral'
import type { MapPresets, TeamAccount, TeamGameData, TeamModels } from '../../lib/team-account/types'
import type { EvalMember, Goal } from '../../lib/team-eval/types'
import { MIN_TIME_BUDGET_MS } from '../../lib/team-search/search'
import type { InvalidPreset, SearchRequest } from '../../lib/team-search/types'
import { presetLabel } from './team-text'

export type SearchMode = 'fast' | 'deep'

/**
 * Wall time of a search: the fast one runs on every change of the settings, the deep one on request. The
 * fast budget leaves the settings debounce, the workers' start and the copying of the context and the
 * results their share, so its answer lands within 5 s of the change.
 */
export const MODE_BUDGET_MS: Readonly<Record<SearchMode, number>> = { fast: 4000, deep: 30000 }
/** Searches side by side at most; more add little (each runs the whole budget on its own core). */
export const MAX_WORKERS = 4
/** The seed the workers' seeds follow from: the same settings give the same requests. */
export const BASE_SEED = 20261028
/** A change of the settings waits this long for the next one before a search starts. */
export const SETTINGS_DEBOUNCE_MS = 300
/** Cores taken as there when the browser does not say. */
const ASSUMED_CORES = 2

/** One worker per core but one (the page keeps one), at least one and at most MAX_WORKERS. */
export function workerCount(hardwareConcurrency: number | undefined): number {
  const cores = typeof hardwareConcurrency === 'number' && Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : ASSUMED_CORES
  return Math.min(MAX_WORKERS, Math.max(1, Math.floor(cores) - 1))
}

/** The seed of each worker: the base seed, then the next whole numbers. */
export const workerSeeds = (base: number, count: number): number[] => Array.from({ length: count }, (_, at) => base + at)

/** The budget a mode asks for, never below the smallest one the search keeps to. */
export const budgetOf = (mode: SearchMode): number => Math.max(MODE_BUDGET_MS[mode], MIN_TIME_BUDGET_MS)

/**
 * Saved presets as starting points: the members (with their Skill Support and range settings) and their
 * labels, in the same order; the presets the save layer could not read, each with its reason; and the
 * labels of the presets that use a targeting setting the calculation does not cover. Every list empty:
 * no preset is saved on the map.
 */
export interface PresetSeeds {
  seeds: EvalMember[][]
  labels: string[]
  unreadable: InvalidPreset[]
  otherTargeting: string[]
}

/**
 * The presets of a map as starting points, with their settings; the level a preset stores is left out
 * (the search uses the account's). Null when the map's presets could not be read at all.
 */
export function presetSeeds(read: MapPresets | null): PresetSeeds | null {
  if (read === null) return null
  return {
    seeds: read.presets.map((preset) => preset.members.map(({ heroId, style, slot, skillSupport, rangeSlider }) => ({ heroId, style, slot, skillSupport, rangeSlider }))),
    labels: read.presets.map((preset) => presetLabel(preset.preset)),
    unreadable: read.unreadable.map(({ preset, reason, member }) => ({ label: presetLabel(preset), invalid: { reason, member } })),
    otherTargeting: read.presets.filter((preset) => preset.otherTargeting).map((preset) => presetLabel(preset.preset)),
  }
}

export interface SearchAsk {
  goal: Goal
  mapIndex: number
  mode: SearchMode
  ownedOnly: boolean
  presets: PresetSeeds | null
}

/** One request per worker, the same but for the seed. No clock: a worker keeps to its own. */
export function searchRequests(ask: SearchAsk, count: number): SearchRequest[] {
  const presets = ask.presets && ask.presets.seeds.length > 0 ? { extraSeeds: ask.presets.seeds, extraSeedLabels: ask.presets.labels } : {}
  return workerSeeds(BASE_SEED, count).map((seed) => ({
    goal: ask.goal, mapIndex: ask.mapIndex, seed, timeBudgetMs: budgetOf(ask.mode), ownedOnly: ask.ownedOnly, ...presets,
  }))
}

/**
 * The settings after a change: the same object when no value changes (picking the goal or map already
 * picked, releasing the slider where it was), so nothing downstream sees a new search.
 */
export function patchSettings<T extends object>(current: T, patch: Partial<T>): T {
  const keys = Object.keys(patch) as Array<keyof T>
  return keys.every((key) => Object.is(current[key], patch[key])) ? current : { ...current, ...patch }
}

export interface AccountChoice {
  /** The account read from the save when the search runs with it; null for a new account. */
  save: TeamAccount | null
  rank: number
  level: number
  farmWave: number
}

/** The account a search runs with: the save's at the farm wave, or a new account at the rank, level and farm wave. */
export function contextAccount(choice: AccountChoice, models: TeamModels, gameData: TeamGameData): TeamAccount {
  if (choice.save) return { ...choice.save, referenceWave: choice.farmWave }
  return neutralTeamAccount(choice.rank, choice.level, gameData, models, choice.farmWave)
}
