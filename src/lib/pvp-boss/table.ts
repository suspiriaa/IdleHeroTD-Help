// The parts of pipeline/team-model/goals-pvp-boss.json the Immortal Boss model reads, typed. The account layer
// types the save fields (team-account/types.ts PvpBossTable); the rules here read the score, the immunities,
// the movement and the duration sections of the same table.
import type { PvpBossTable, TeamModels } from '../team-account/types'

export type TierName = 'divine' | 'ultra' | 'super' | 'normal'

export interface BossRules extends PvpBossTable {
  hp: { value: number }
  score: {
    cap: { value: number }
    kill: { value: number }
    half: { value: number; leagues: number[] }
    tiers: { values: Array<{ tier: TierName; value: number }> }
  }
  immunity: {
    diamond: { league: number }
    master: { league: number }
    skillsOnly: { league: number }
  }
  movement: {
    speed: { value: number }
    slows: { values: { chill: number; floor: number } }
    confuse: { value: number }
    teleport: { value: number }
  }
  duration: { masterTimer: { value: number; league: number } }
}

/** The table of a model set, with the sections the boss model reads. */
export const bossRules = (models: Pick<TeamModels, 'goalsPvpBoss'>): BossRules => models.goalsPvpBoss as BossRules
