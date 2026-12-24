// Synthetic inputs for the wave simulation tests: toy maps with chosen slots and straight lanes, hero
// records without crits whose hit equals their level damage (damage ratio = attack speed), and a
// neutral account at a chosen wave. The model tables and the other hero data are the real ones.
import { context, neutralAccount, syntheticGameData } from './team-eval-fixture.mjs'

const point = ([x, z]) => ({ world: { x, y: 0, z }, px: { x: 0, y: 0 } })

/** A map at index 0 with placement slot n at placements[n] = [x, z] and the given lanes (lists of [x, z]). */
export function laneMap(placements, lanes) {
  return {
    maps: [{
      index: 0, key: 'toyMap', nameEn: 'Toy', image: '', size: { w: 1, h: 1 },
      placements: placements.map((at, num) => ({ num, world: point(at).world, px: { x: 0, y: 0 } })),
      path: lanes[0].map(point), paths: lanes.map((lane) => lane.map(point)), calibration: { meanError: 0, maxError: 0 },
    }],
    heroes: {}, icons: {},
  }
}

/**
 * Game data of the heroes; those in `plain` never crit and hit their level damage. The live crit roll is
 * Random.Range(0, 100) <= critChance (goals.json critRoll), so a chance of 0 still crits once in 100:
 * plain heroes get −1.
 */
export const NO_CRIT = -1
export function toyData(heroIds, plain = heroIds, extra = {}) {
  const base = syntheticGameData(heroIds, [])
  return {
    ...base,
    heroes: base.heroes.map((hero) => (plain.includes(hero.id) ? { ...hero, baseCritChance: NO_CRIT, baseDpsRatio: hero.baseAttSpeed, ...extra[hero.id] } : { ...hero, ...extra[hero.id] })),
  }
}

/** The context of a toy map with a neutral account at the reference wave. */
export const toyContext = (gameData, map, wave = 1) => context(gameData, map, { ...neutralAccount(gameData), referenceWave: wave, bestWave: wave }, 0)

/**
 * The context without the heroes' own skill buffs (skills.json liveBuffs self): a toy that uses a viking as a plain
 * attacker keeps its attack timing (tests/team-sim-live-buffs.test.mjs plays the buffs).
 */
export const withoutSelfBuffs = (ctx) => ({
  ...ctx,
  models: { ...ctx.models, skills: { ...ctx.models.skills, liveBuffs: { ...ctx.models.skills.liveBuffs, self: { ...ctx.models.skills.liveBuffs.self, heroes: [] } } } },
})

/** One straight lane from (0, 0) to (20, 0). */
export const STRAIGHT = [[0, 0], [20, 0]]
