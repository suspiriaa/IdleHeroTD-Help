// The shapes of the "what to do now" section: pipeline/progress-model.json as the code reads it, the part of
// a save it keeps (read once at decode time, like the team part), and the steps it lists.
import type { TimeSave } from '../time/types'
/** pipeline/progress-model.json. */
export interface ProgressModel {
  buildGuid: string
  defaultPreset: { saveField: string; mapField: string }
  ascension: {
    panel: {
      heroRanks: { saveField: string; atLeast: number }
      heroesAtRank: { field: string; rank: number; count: number }
      orAscended: { saveField: string; above: number }
    }
    hero: { rank: number }
    limit: { saveField: string; max: number; oneOf: { heroes: string[] }; leaveAtRank: { value: number } }
  }
  weeklyTasks: {
    saveFields: { type: string; tier: string; current: string; required: string; param: string }
    members: string[]
    params: Record<string, { kind: 'map' | 'hero' | 'spell' }>
    stars: { value: number }
  }
}

/** One weekly task of the save: its WeeklyTasks member, stars earned, progress and param. */
export interface WeeklyTask {
  task: string
  tier: number
  current: number
  required: number
  param: number
}

/** The part of a save the section reads besides the account and the team part. */
export interface ProgressSave {
  /** The map of the saved run (onMapNum). */
  mapIndex: number
  /** By map index: the preset the map loads when a run starts (1 to 9), 0 for none. */
  defaultPresets: number[]
  ascension: {
    /** The hero ranks statistic the panel compares (statHeroRanks). */
    heroRanks: number
    totalAscensions: number
    /** Hero ids in the ascended list, in list order. */
    ascended: string[]
    /** By hero id: the highest rank the hero reached before its last ascension. */
    highestRankBeforeAscension: Record<string, number>
  }
  weekly: WeeklyTask[]
  /** The time part (lib/time/read.ts), or null when the save lacks one of its fields or no time model was given. */
  time: TimeSave | null
}

/** One gate of an ascension, with where the account stands. */
export interface AscensionGate {
  id: 'panelHeroRanks' | 'panelHeroesAtRank' | 'panelAscended' | 'heroRank' | 'limitCount' | 'limitOneOf'
  current: number
  required: number
  met: boolean
}

/** A change of the account (and of the team, for a style) a step measures. */
export interface AccountPatch {
  heroId: string
  level?: number
  levelDpsLog10?: number
  rank?: number
  masteryLevel?: number
  /** The style the hero's members take (a style the new rank unlocks). */
  style?: string
}

export type StepKind = 'milestone' | 'rank' | 'mastery'

/** A step of a hero of the team: what it takes and the changes whose best gain it shows. */
export interface Step {
  kind: StepKind
  heroId: string
  /** Hero level, rank or mastery level now and after the step. */
  from: number
  to: number
  /** milestone: the gold of the levels (log10), null when the hero is not placed in the saved run. */
  goldLog10: number | null
  /** milestone: the effect of the milestone; rank: the styles and synergy tier it unlocks. */
  milestoneEffect?: string
  unlocksStyles?: string[]
  unlocksTier?: boolean
  /** mastery: the rank the next level needs, and whether the hero has it. */
  rankNeeded?: number
  /** The changes measured; the step's gain is the best of them. */
  patches: AccountPatch[][]
}

/** The gain of a step for a goal, closed form at the run wave: log10 of the yield after over before. */
export interface StepGain {
  gainLog10: number
  /** The calculation cannot value the team before or after (no yield, overflow, over the copy cap): no gain shown. */
  unmeasurable?: true
  /** For the damage goal: whether the team passes the run wave before and after. */
  clearsBefore?: boolean
  clearsAfter?: boolean
}

