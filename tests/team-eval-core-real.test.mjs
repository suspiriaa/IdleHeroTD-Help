// The Barren Desert EXP preset on the real data: Necromancer, 3× Wizard, Archer, Viking, 3× Veteran and
// Ballista, nine of them Tycoon and the Viking Industrialist, on a neutral account at rank 3139 and
// level 6000. The heroes stand on slots 0 to 9 of map 2 in that order. The active synergies below are
// derived by hand from game-data ownedSynergies and styles.json rangeRule; the reasons are in comments.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { activeIds, context, evaluator, f, models, neutralAccount, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'

const { evaluateCore, teamBase } = evaluator

const MAP_INDEX = 2
const HEROES = ['necromancer', 'wizard', 'wizard', 'wizard', 'archer', 'viking', 'veteran', 'veteran', 'veteran', 'ballista']
const members = HEROES.map((heroId, slot) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
const ctx = context(realGameData, realMapData, neutralAccount(realGameData, 3139, 6000), MAP_INDEX)

test('screenshot Barren Desert team (9 tycoon + industrialist) activates the expected synergies', () => {
  // Slots of map 2 (x, z): 0 (-4, -1.75) necromancer, 1 (-4, 2.25) wizard, 2 (0, -1.75) wizard,
  // 3 (0, 2.25) wizard, 4 (4, -1.75) archer, 5 (4, 2.25) viking, 6 (-2, -3.75) veteran,
  // 7 (-2, 4.25) veteran, 8 (2, -3.75) veteran, 9 (2, 4.25) ballista.
  //
  // Range = 4 × baseRangeRatio × (1 + 0.02 (rarity − 1)) × (1 + 9 × 0.03 tycoon + own range_personal
  // milestones up to level 6000): necromancer 4.4 × 1.35 = 5.94, wizard 4.16 × 1.32 = 5.49,
  // archer 4.488 × 1.35 = 6.06, viking 3.6 × 1.47 = 5.29, veteran 4.928 × 1.32 = 6.50,
  // ballista 5.184 × 1.39 = 7.21. Rank 3139 passes every slot tier (the highest is 1500).
  //
  // Only synergies whose members are all in the team can activate: necromancer:7, veteran:7 and the
  // 4-hero slots necromancer:15, viking:15, viking:16, wizard:15, archer:16, ballista:15, ballista:16,
  // veteran:16. Of these:
  // - necromancer:7 (necromancer + veteran), owner on slot 0: the veteran on slot 6 is 2.83 away (≤ 5.94).
  // - veteran:7 (veteran + necromancer), each veteran owns it once: slot 6 is 2.83 from the necromancer,
  //   slots 7 and 8 are 6.32 away, all within 6.50.
  // - ballista:16 (ballista + viking + archer + veteran), owner on slot 9: viking 2.83, archer 6.32,
  //   veteran on slot 7 4.0, all within 7.21.
  // Inactive: necromancer:15 and viking:15 (the necromancer and the viking are 8.94 apart), wizard:15
  // (no wizard has both the viking and the necromancer within 5.49: slot 3 is 5.66 from the necromancer,
  // slots 1 and 2 are 8 and 5.66 from the viking), archer:16 (the ballista is 6.32 from the archer, beyond
  // 6.06), ballista:15 (the necromancer is 8.49 from the ballista), viking:16 (the nearest veteran is 6.32
  // from the viking, beyond 5.29), veteran:16 (no veteran has the ballista and the archer within 6.50).
  const result = evaluateCore(members, ctx)
  assert.deepEqual(activeIds(result.active), [
    'ballista:16:expUltraChance_global@9',
    'necromancer:7:energySuperChance_global@0',
    'veteran:7:damage_personal@6',
    'veteran:7:damage_personal@7',
    'veteran:7:damage_personal@8',
  ])
  const ranges = teamBase(members, ctx).ranges
  const expected = { 0: 5.94, 1: 5.4912, 4: 6.0588, 5: 5.292, 6: 6.50496, 9: 7.20576 }
  for (const [slot, range] of Object.entries(expected)) assert.ok(Math.abs(ranges.get(Number(slot)) - range) < 1e-5, `slot ${slot}`)
})

test('screenshot team: nine tycoons multiply every synergy amount by 1.05^9 in float32', () => {
  const tycoon = models.styles.styles.tycoon.team.find((term) => term.field === 'combatStyleSynergyAll').value
  let multiplier = f(1)
  for (let i = 0; i < 9; i += 1) multiplier = f(multiplier * f(tycoon))
  const result = evaluateCore(members, ctx)
  assert.equal(result.aggregates.global.combatStyleSynergyAll, multiplier)
  const owned = new Map(realGameData.ownedSynergies.map((record) => [record.id, record.amount]))
  for (const entry of result.active) {
    const base = owned.get(entry.synergyId)
    const scaled = f(f(base) * multiplier)
    assert.equal(entry.amount, scaled % 1 >= 0.5 ? Math.ceil(scaled) : Math.floor(scaled), entry.synergyId)
  }
  // veteran:7 damage_personal: 300 × 1.5513 = 465.4 → 465 on each veteran.
  assert.deepEqual(result.active.filter((entry) => entry.synergyId === 'veteran:7:damage_personal').map((entry) => entry.amount), [465, 465, 465])
})

// The same team on the placement of a real saved map-2 preset: the local decoded save
// (forensics/NewUserData.v17.json) is read for slot numbers only, and nothing of it is printed.
const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const SAVED = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')
// The ranges of the comment above (scene units), used as an oracle independent of the activation code.
const RANGES = { necromancer: 5.94, wizard: 5.4912, archer: 6.0588, viking: 5.292, veteran: 6.50496, ballista: 7.20576 }

// The screenshot heroes on the slots of the saved preset that shares most of them: a shared hero keeps
// its slot, the others take the free slots in order.
function placeOnPreset(preset) {
  const free = [...preset.members]
  const placed = []
  const left = []
  for (const heroId of HEROES) {
    const at = free.findIndex((member) => member.heroId === heroId)
    if (at >= 0) placed.push({ heroId, slot: free.splice(at, 1)[0].slot })
    else left.push(heroId)
  }
  left.forEach((heroId, at) => placed.push({ heroId, slot: free[at].slot }))
  return placed.map((member) => ({ ...member, style: member.heroId === 'viking' ? 'industrialist' : 'tycoon' }))
}

function oracleActive(placed) {
  const map = realMapData.maps.find((entry) => entry.index === MAP_INDEX)
  const at = (slot) => map.placements.find((placement) => placement.num === slot).world
  const heroes = new Set(placed.map((member) => member.heroId))
  const candidates = realGameData.ownedSynergies.filter((record) => record.memberHeroIds.every((heroId) => heroes.has(heroId)))
  const ids = []
  for (const owner of placed) {
    for (const record of candidates.filter((entry) => entry.ownerHeroId === owner.heroId)) {
      const inReach = (heroId) => placed.some((member) => member.heroId === heroId
        && Math.hypot(at(member.slot).x - at(owner.slot).x, at(member.slot).z - at(owner.slot).z) <= RANGES[owner.heroId])
      if (record.memberHeroIds.slice(1).every(inReach)) ids.push(`${record.id}@${owner.slot}`)
    }
  }
  return ids.sort()
}

test('screenshot team on a saved map-2 preset placement activates what the range oracle finds', SAVED, async (t) => {
  const raw = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'))
  const { readMapPresets } = await loadTsModule('src/lib/team-account/presets.ts')
  const shared = (preset) => placeOnPreset(preset).filter((member) => preset.members.some((m) => m.heroId === member.heroId && m.slot === member.slot)).length
  const presets = readMapPresets(raw, MAP_INDEX, realGameData, models).presets.filter((preset) => preset.members.length === HEROES.length)
  const best = presets.sort((a, b) => shared(b) - shared(a) || a.preset - b.preset)[0]
  if (!best || shared(best) < HEROES.length - 2) {
    t.skip('no saved map-2 preset shares the screenshot heroes')
    return
  }
  const placed = placeOnPreset(best)
  const result = evaluateCore(placed, ctx)
  assert.deepEqual(activeIds(result.active), oracleActive(placed))
  assert.equal(result.aggregates.global.combatStyleSynergyAll, 1.5513277053833008)
})
