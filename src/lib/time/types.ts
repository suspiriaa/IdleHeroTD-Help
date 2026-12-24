// Shapes of the time module: pipeline/time-model.json as the code reads it, the part of a save it keeps, and
// what a stay away pays. Every constant comes from the table; the code holds the rule shapes only.

interface Constant {
  value: number
}

interface Step {
  threshold: number
  step: number
}

/** pipeline/time-model.json, the parts the code reads. */
export interface TimeModel {
  buildGuid: string
  gameSpeed: {
    setting: { saveField: string }
    extrasAbove: Constant
    add: ReadonlyArray<{ term: string; factor: number; saveField: string; scope: 'run' | 'account' }>
    spell: { perLevel: number; levelCap: number; saveField: string }
    cap: Constant
    highestSetting: { base: number; saveFields: readonly string[]; withAd: number }
  }
  rates: {
    trackedTime: { saveField: string }
    secondsPerMinute: Constant
    minimumMinutes: Constant
    rampStart: Constant
    rampPerMinute: Constant
    rampMax: Constant
    rampScale: Constant
    secondsPerHour: Constant
    tracked: Record<'waves' | 'gold' | 'energy' | 'exp', { saveField: string; rate: string }>
  }
  offline: {
    capSeconds: Constant
    capSecondsWithPerk: Constant & { saveField: string }
    minimumSeconds: Constant
    secondsPerHour: Constant
    wavesPerHour: { saveField: string; below: number; fallbackPerMinute: number }
    boost: { belowWave: number }
    gemsPerLevel: Constant & { saveField: string }
    stuckFactor: Constant & { afterPrestigeUnlock: number; saveField: string }
    gold: { factor: number; saveField: string }
    energy: { factor: number; saveField: string }
    exp: {
      factor: number
      afterAscension: number
      highRank: { atLeast: number; factor: number }
      stuckDivisor: number
      heroShare: number
      saveField: string
      ascensionsField: string
    }
  }
  rankExp: {
    saveFields: { list: string; exp: string; rank: string; ascension: string }
    base: Constant
    firstAbove: Constant
    firstStep: Constant
    steps: readonly Step[]
    ascended: { start: number; perAscension: number; divisor: number; power: number; ownStep: Step }
    highSteps: readonly Step[]
    rounding: { digits: number }
    newWave: { saveField: string; runWaveField: string }
  }
}

/** The part of a save the time module reads. */
export interface TimeSave {
  speed: {
    /** The speed setting (gameSpeedNormal). */
    setting: number
    runeMaster: number
    /** Run-scoped: the wave perk level and the spell level as the save holds them. */
    wavePerk: number
    spellLevel: number
    /** The game speed upgrade levels behind the highest setting, in the table's order. */
    upgradeLevels: number[]
  }
  /** What the game tracked since the last prestige: real seconds, and the gains in that time. */
  tracked: { seconds: number; waves: number; goldLog10: number; energy: number; exp: number }
  /** The best rates the save holds (gold as log10), and the current waves per hour. */
  best: { goldLog10: number; energy: number; exp: number }
  wavesPerHour: number
  offline: { hasPerk: boolean; gemsLevel: number; prestigeUnlocked: boolean; totalAscensions: number }
  /** The run's highest wave: kill exp is paid only on a run wave above it. */
  runHighestWave: number
  /** By HeroId: rank, ascension level and the exp gathered since the last ascension. */
  heroes: Array<{ rank: number; ascension: number; rankExp: number }>
}

/** What offlineGain needs: the save's values, the account's waves, and the team's last passable wave. */
export interface OfflineInputs {
  secondsAway: number
  hasPerk: boolean
  wavesPerHour: number
  /** The highest speed setting without the ad timer (highestSpeedSetting). */
  highestSetting: number
  /** The wave of the run when the player left, and the account's best wave. */
  runWave: number
  bestWave: number
  /** The highest wave whose HP the team's offline threshold covers (the offline clear test of team-eval). */
  lastPassableWave: number
  bestGoldLog10: number
  bestEnergy: number
  bestExp: number
  prestigeUnlocked: boolean
  gemsLevel: number
  totalAscensions: number
  maxRankBeforeAscension: number
  /** The hero ids of the active heroes, one entry per copy. */
  activeHeroes: readonly string[]
}

export interface OfflineGain {
  /** The seconds that count (capped). */
  seconds: number
  attemptedWaves: number
  waves: number
  goldLog10: number
  energy: number
  exp: number
  /** The rank exp each hero gains, by hero id (copies of one hero add up). */
  rankExpByHero: Record<string, number>
}
