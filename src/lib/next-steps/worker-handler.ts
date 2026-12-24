// What the next-steps worker does with a message, kept apart from the worker so it can be tested in Node: the
// context (without the map), the map, the goal, the map's saved presets with its default preset, and the
// placed copies of the run with the level cost helper in; the team (pickTeam), its steps (buildSteps) and
// their gains (stepGains) out, as { ok: true, result } or { ok: false, error }, never a throw. A map without a
// saved preset has nothing to measure: result null.
import type { SearchContextInput } from '../team-search/types'
import type { Goal } from '../team-eval/types'
import { pickTeam, stepGains } from './gains'
import type { ChosenTeam, PresetTeam, StepGains } from './gains'
import { buildSteps } from './steps'
import type { ActiveCopy, MasteryRules, StepGameData } from './steps'
import type { HeroLevelRule } from './levels'
import type { Step } from './types'

export interface NextStepsMessage {
  ctxInput: SearchContextInput
  mapIndex: number
  goal: Goal
  presets: PresetTeam[]
  /** The map's default preset (1 to 9), 0 for none. */
  defaultPreset: number
  activeCopies: ActiveCopy[]
  /** ci.bhy, the level cost helper. */
  bhy: number
}

export interface NextStepsResult extends StepGains {
  goal: Goal
  team: ChosenTeam
  steps: Step[]
}

export type NextStepsResponse = { ok: true; result: NextStepsResult | null } | { ok: false; error: string }

const GOALS: ReadonlyArray<Goal> = ['dps', 'gold', 'exp', 'energy']
const CONTEXT_PARTS = ['models', 'gameData', 'mapData', 'account'] as const

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function readMessage(data: unknown): NextStepsMessage {
  if (!isObject(data) || !isObject(data.ctxInput) || !Array.isArray(data.presets) || !Array.isArray(data.activeCopies)) {
    throw new TypeError('the next-steps message needs a ctxInput, the presets and the active copies')
  }
  const missing = CONTEXT_PARTS.filter((part) => !isObject((data.ctxInput as Record<string, unknown>)[part]))
  if (missing.length > 0) throw new TypeError(`ctxInput lacks ${missing.join(', ')}`)
  if (!GOALS.includes(data.goal as Goal)) throw new TypeError('the next-steps message names no goal')
  if (!Number.isInteger(data.mapIndex) || !Number.isInteger(data.defaultPreset) || !(typeof data.bhy === 'number' && data.bhy > 0)) {
    throw new TypeError('the next-steps message needs a map, a default preset and the level cost helper')
  }
  return data as unknown as NextStepsMessage
}

/** The team, its steps and their gains for a message; any failure is the response's error. */
export function handleNextStepsMessage(data: unknown): NextStepsResponse {
  try {
    const message = readMessage(data)
    const ctx = { ...message.ctxInput, mapIndex: message.mapIndex }
    const team = pickTeam(message.presets, message.defaultPreset, message.goal, ctx)
    if (!team) return { ok: true, result: null }
    const { models, gameData, account } = message.ctxInput
    const steps = buildSteps({
      team: team.members,
      account,
      gameData: gameData as unknown as StepGameData,
      masteryRules: (models.skillMastery as unknown as { rules: MasteryRules }).rules,
      levelRule: (models.upgradeModel as unknown as { formulas: { heroLevel: HeroLevelRule } }).formulas.heroLevel,
      bhy: message.bhy,
      activeCopies: message.activeCopies,
    })
    return { ok: true, result: { goal: message.goal, team, steps, ...stepGains({ goal: message.goal, team: team.members, steps }, ctx) } }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

/** Answers a message through `post`; a response the channel cannot carry is answered with an error instead. */
export function respondToNextSteps(data: unknown, post: (response: NextStepsResponse) => void): void {
  const response = handleNextStepsMessage(data)
  try {
    post(response)
  } catch (error) {
    try {
      post({ ok: false, error: `the result could not be sent: ${messageOf(error)}` })
    } catch {
      // A plain error object always clones, so this is a closed port: there is no one left to tell.
    }
  }
}
