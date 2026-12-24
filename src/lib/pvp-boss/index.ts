// The Immortal Boss model: its rules (rules.ts) and an attempt played frame by frame (simulate.ts).
export { addHit, canHit, halved, hitValue, newTally, skillsOnly, TIER } from './rules'
export type { BossEvent, HitValue, Tally, Tier } from './rules'
export { buildBossWorld, simulateBoss, simulateBossMean } from './simulate'
export type { BossEnd, BossMean, BossResult, BossRun, BossWorld } from './simulate'
export { bossRules } from './table'
export type { BossRules, TierName } from './table'
