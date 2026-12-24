// Synthetic inputs for the team evaluator tests: a small map with chosen slot positions, a game data
// with a few real hero records (their milestones dropped unless asked for) and made-up owned
// synergies, and a neutral account. The model tables are the real ones.
import fs from 'node:fs'
import path from 'node:path'
import { loadTsModule } from '../../scripts/lib/load-engine.mjs'
import { ROOT } from '../helpers/env.mjs'
import { loadGameData, loadTeamModels } from './team-account-fixture.mjs'

export const evaluator = await loadTsModule('src/lib/team-eval/index.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')

export const models = loadTeamModels()
export const realGameData = loadGameData()
export const realMapData = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'map-data.json'), 'utf8'))

/** A rank that unlocks every style and every synergy tier. */
export const HIGH_RANK = 5000

/** A map at index 0 whose placement slot n stands at positions[n] = [x, z]. */
export function syntheticMap(positions) {
  return {
    maps: [{
      index: 0, key: 'syntheticMap', nameEn: 'Synthetic', image: '', size: { w: 1, h: 1 },
      placements: positions.map(([x, z], num) => ({ num, world: { x, y: 0, z }, px: { x: 0, y: 0 } })),
      path: [], paths: [], calibration: { meanError: 0, maxError: 0 },
    }],
    heroes: {},
    icons: {},
  }
}

/** The real records of the given heroes, without milestones unless keepMilestones. */
export function syntheticGameData(heroIds, ownedSynergies, { keepMilestones = false } = {}) {
  const heroes = heroIds.map((id) => {
    const hero = realGameData.heroes.find((entry) => entry.id === id)
    if (!hero) throw new Error(`no hero ${id}`)
    return keepMilestones ? hero : { ...hero, milestones: [] }
  })
  return { ...realGameData, heroes, ownedSynergies }
}

/** A made-up owned synergy. */
export const synergy = (ownerHeroId, slot, memberHeroIds, effectName, amount) => ({
  id: `${ownerHeroId}:${slot}:${effectName}`,
  ownerHeroId,
  memberHeroIds: [ownerHeroId, ...memberHeroIds],
  slot,
  requiredRank: 0,
  effectName,
  scope: effectName.endsWith('_personal') ? 'personal' : 'global',
  amount,
})

/** A neutral account for the game data, at the rank and level given. */
export const neutralAccount = (gameData, rank = HIGH_RANK, level = 0) => neutralTeamAccount(rank, level, gameData, models, 1)

/** The account with one hero's state changed. */
export function withHero(account, heroId, change) {
  return { ...account, heroes: { ...account.heroes, [heroId]: { ...account.heroes[heroId], ...change } } }
}

/** The account with one hero attribute set. */
export const withAttribute = (account, heroId, name, level) =>
  withHero(account, heroId, { attributes: { ...account.heroes[heroId].attributes, [name]: level } })

/** The account with save levels set. */
export const withLevels = (account, levels) => ({ ...account, levels: { ...account.levels, ...levels } })

export const context = (gameData, mapData, account, mapIndex = 0) => ({ models, gameData, mapData, mapIndex, account })

/** The account with flags set. */
export const withFlags = (account, flags) => ({ ...account, flags: { ...account.flags, ...flags } })

/** log10 of a BigValue the evaluator returns. */
export const log10Of = (big) => (big.mantissa === 0 ? -Infinity : big.exponent + Math.log10(big.mantissa))

/** True when two numbers agree to a relative 1e-12. */
export const near = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b))

/** Team members from [heroId, slot, style?] triples; the style defaults to balanced. */
export const team = (...members) => members.map(([heroId, slot, style = 'balanced', extra = {}]) => ({ heroId, slot, style, ...extra }))

/** The ids of the active synergies, with the owner slot: `id@slot`. */
export const activeIds = (active) => active.map((entry) => `${entry.synergyId}@${entry.ownerSlot}`).sort()

/** float32 helpers for hand-written golden arithmetic. */
export const f = Math.fround
export const bbp = (x) => {
  const v = f(x)
  return v % 1 >= 0.5 ? Math.ceil(v) : Math.floor(v)
}
