import aggregationJson from '../pipeline/team-model/aggregation.json'
import goalsAccountDamageJson from '../pipeline/team-model/goals-account-damage.json'
import goalsAccountEnergyJson from '../pipeline/team-model/goals-account-energy.json'
import goalsAccountExpJson from '../pipeline/team-model/goals-account-exp.json'
import goalsAccountGoldJson from '../pipeline/team-model/goals-account-gold.json'
import goalsAccountOtherJson from '../pipeline/team-model/goals-account-other.json'
import goalsInputsJson from '../pipeline/team-model/goals-inputs.json'
import goalsMapsJson from '../pipeline/team-model/goals-maps.json'
import goalsPvpBossJson from '../pipeline/team-model/goals-pvp-boss.json'
import goalsWavesJson from '../pipeline/team-model/goals-waves.json'
import goalsJson from '../pipeline/team-model/goals.json'
import heroAttributesJson from '../pipeline/team-model/hero-attributes.json'
import skillMasteryJson from '../pipeline/team-model/skill-mastery.json'
import skillPowerJson from '../pipeline/team-model/skill-power.json'
import skillTimingJson from '../pipeline/team-model/skill-timing.json'
import skillsDamageJson from '../pipeline/team-model/skills-damage.json'
import skillsEconomyJson from '../pipeline/team-model/skills-economy.json'
import skillsSupportJson from '../pipeline/team-model/skills-support.json'
import skillsJson from '../pipeline/team-model/skills.json'
import stylesJson from '../pipeline/team-model/styles.json'
import progressModelJson from '../pipeline/progress-model.json'
import timeModelJson from '../pipeline/time-model.json'
import upgradeModelJson from '../pipeline/upgrade-model.json'
import gameDataJson from './data/game-data.json'
import mapDataJson from './data/map-data.json'
import upgradeDataJson from './data/upgrade-data.json'
import type { AdvisorModel, AdvisorUpgradeData } from './lib/advisor/types'
import type { ProgressModel } from './lib/next-steps/types'
import type { UpgradeModel } from './lib/save/types'
import type { GoalsAccountTable, ModelTable, TeamModels } from './lib/team-account/types'
import type { EvalGameData } from './lib/team-eval/types'
import type { TimeModel } from './lib/time/types'
import type { GameDataset, MapData } from './lib/types'

/** The upgrade cells read from the game files, with the currency icons under public/game-assets/. */
export interface UpgradeDataFile extends AdvisorUpgradeData {
  icons: Readonly<Record<string, string>>
}

/** The upgrade model: the save reader and the advisor each read their part of it. */
export type UpgradeModelFile = AdvisorModel & UpgradeModel & {
  currencies: Readonly<Record<string, { icon: string }>>
}

/** Heroes, synergies and unlock tables read from the game files. */
export const gameData = gameDataJson as GameDataset

/** The same game data with the synergies by owner, as the team evaluator reads it. */
export const evalGameData = gameDataJson as unknown as EvalGameData

/** Map pictures, hero spots and hero art read from the game files. */
export const mapData = mapDataJson as MapData

/** Upgrade cells per tree and the currency icons, read from the game files. */
export const upgradeData = upgradeDataJson as unknown as UpgradeDataFile

/** The hand-written upgrade model (pipeline/upgrade-model.json), shared with the data pipeline. */
export const upgradeModel = upgradeModelJson as unknown as UpgradeModelFile

/** The hand-written progress model (pipeline/progress-model.json): default presets, ascension gates, weekly tasks. */
export const progressModel = progressModelJson as unknown as ProgressModel

/** The hand-written time model (pipeline/time-model.json): game speed, measured rates, offline pay, rank exp. */
export const timeModel = timeModelJson as unknown as TimeModel

const table = (json: unknown): ModelTable => json as ModelTable
const accountTable = (json: unknown): GoalsAccountTable => json as GoalsAccountTable

/** The hand-written team model tables (pipeline/team-model/) with the upgrade model, as the team evaluator reads them. */
export const teamModels: TeamModels = {
  upgradeModel: upgradeModelJson as unknown as TeamModels['upgradeModel'],
  styles: stylesJson as unknown as TeamModels['styles'],
  heroAttributes: heroAttributesJson as unknown as TeamModels['heroAttributes'],
  goalsMaps: goalsMapsJson as unknown as TeamModels['goalsMaps'],
  goalsAccount: {
    gold: accountTable(goalsAccountGoldJson),
    exp: accountTable(goalsAccountExpJson),
    energy: accountTable(goalsAccountEnergyJson),
    damage: accountTable(goalsAccountDamageJson),
    other: accountTable(goalsAccountOtherJson),
  },
  aggregation: aggregationJson as unknown as TeamModels['aggregation'],
  skills: table(skillsJson),
  skillsDamage: table(skillsDamageJson),
  skillsEconomy: table(skillsEconomyJson),
  skillsSupport: table(skillsSupportJson),
  skillMastery: table(skillMasteryJson),
  skillPower: table(skillPowerJson),
  skillTiming: table(skillTimingJson),
  goals: table(goalsJson),
  goalsInputs: table(goalsInputsJson),
  goalsWaves: table(goalsWavesJson),
  goalsPvpBoss: goalsPvpBossJson as unknown as TeamModels['goalsPvpBoss'],
}
