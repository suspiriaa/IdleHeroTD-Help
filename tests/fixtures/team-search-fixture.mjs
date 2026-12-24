// Shared inputs of the team search tests: the real data with a neutral account (rank 3139, level 6000,
// wave 5000), the reference screenshot team, the game's example teams as the game sets them, a three-slot
// toy model with a planted optimum, and a stepping clock.
import fs from 'node:fs'
import path from 'node:path'
import { loadTsModule } from '../../scripts/lib/load-engine.mjs'
import { ROOT } from '../helpers/env.mjs'
import { context, evaluator, models, neutralAccount, realGameData, realMapData, synergy, syntheticGameData } from './team-eval-fixture.mjs'
import { laneMap, STRAIGHT } from './team-sim-fixture.mjs'

export const search = await loadTsModule('src/lib/team-search/index.ts')
export const { simulateMean } = await loadTsModule('src/lib/team-sim/index.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')

export const RANK = 3139
export const LEVEL = 6000
export const WAVE = 5000
export const DESERT = 2
export const LAVA = 4
export const SNOW = 1

/** The Barren Desert EXP team of the reference screenshot, slots 0-9 in listing order. */
export const SCREENSHOT = [
  ['ballista', 0], ['archer', 1], ['veteran', 2], ['viking', 3], ['veteran', 4], ['veteran', 5], ['wizard', 6], ['necromancer', 7], ['wizard', 8], ['wizard', 9],
].map(([heroId, slot]) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))

export const neutral = (rank = RANK, level = LEVEL, wave = WAVE) => neutralTeamAccount(rank, level, realGameData, models, wave)
export const realCtx = (account, mapIndex = DESERT) => context(realGameData, realMapData, account, mapIndex)

/** The game's example teams of a map as the game sets them: a `support` target is Skill Support, with each hero's range setting. */
export function gameTeams(mapIndex) {
  const { teams } = JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', 'game-recommended-teams.json'), 'utf8'))
  const key = realMapData.maps.find((map) => map.index === mapIndex).key
  return teams.filter((team) => team.map === key).map((team) => ({
    key: team.key,
    members: team.placements.map((place) => ({
      heroId: place.heroId, slot: place.placement, style: place.style, skillSupport: place.target === 'support', rangeSlider: place.rangeSlider,
    })),
  }))
}

/** Every team a result carries: the stage-2 winner and the runners-up. */
export const returned = (result) => [result.best, ...result.runnersUp]
export const withoutTimings = (result) => ({ ...result, stats: { ...result.stats, timings: null } })

// Three slots side by side on one straight lane, five heroes at rank 1 (three styles each): 3375 teams.
// The planted synergy needs two support heroes whose skills do not touch damage, so no goal core holds
// it; a weaker decoy pairs two damage heroes.
export const PLANT_HEROES = ['militia', 'viking', 'scout', 'apprentice', 'sorcerer']
export const PLANT_STYLES = ['balanced', 'attacker', 'longshot']
export function plantedModel() {
  const owned = [synergy('apprentice', 1, ['sorcerer'], 'damage_global', 5000), synergy('militia', 1, ['viking'], 'damage_global', 300)]
  const gameData = { ...syntheticGameData(PLANT_HEROES, owned), synergies: [] }
  const map = laneMap([[8, 1.5], [10, 1.5], [12, 1.5]], [STRAIGHT])
  return context(gameData, map, neutralAccount(gameData, 1, 100), 0)
}

/** A preset for the planted model: the decoy pair and a scout. */
export const PLANT_PRESET = [{ heroId: 'militia', slot: 0, style: 'attacker' }, { heroId: 'viking', slot: 1, style: 'attacker' }, { heroId: 'scout', slot: 2, style: 'balanced' }]

/** The best dps of the planted model, by trying all 3375 teams. */
export function bruteForce(ctx) {
  let best = -Infinity
  for (const a of PLANT_HEROES) for (const b of PLANT_HEROES) for (const c of PLANT_HEROES) {
    for (const sa of PLANT_STYLES) for (const sb of PLANT_STYLES) for (const sc of PLANT_STYLES) {
      const members = [{ heroId: a, style: sa, slot: 0 }, { heroId: b, style: sb, slot: 1 }, { heroId: c, style: sc, slot: 2 }]
      best = Math.max(best, evaluator.teamResult(members, 'dps', ctx, { info: false }).yield.valueLog10)
    }
  }
  return best
}

/** A clock that moves `step` ms on every read, from 0. */
export function stepClock(step) {
  let time = 0
  return { now: () => (time += step), reads: () => time / step }
}
