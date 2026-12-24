// stepGains and pickTeam (src/lib/next-steps/gains.ts): the gain of a step is the closed form's yield of the
// team on the changed account (and team, for a style) over the yield on the account as it is, at the account's
// reference wave, the best of the step's changes; pickTeam takes the map's default preset, else the saved preset
// with the highest yield. handleNextStepsMessage answers a worker message (the team, its steps from steps.ts
// and their gains), never with a throw.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { context, evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'

const { applyPatches, pickTeam, stepGains } = await loadTsModule('src/lib/next-steps/gains.ts')
const { handleNextStepsMessage } = await loadTsModule('src/lib/next-steps/worker-handler.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')

const DESERT = 2
const account = neutralTeamAccount(250, 2500, realGameData, models, 1000)
const ctx = context(realGameData, realMapData, account, DESERT)
const TEAM = [['ballista', 'balanced'], ['archer', 'balanced'], ['archer', 'balanced'], ['viking', 'balanced'], ['veteran', 'balanced']]
  .map(([heroId, style], slot) => ({ heroId, slot, style }))
const yieldOf = (team, goal, c) => evaluator.teamResult(team, goal, c, { info: false }).yield

test('applyPatches changes the account heroes and the style of the hero members, and nothing else', () => {
  const { account: changed, team } = applyPatches(account, TEAM, [{ heroId: 'archer', rank: 300, style: 'commander' }, { heroId: 'veteran', masteryLevel: 2 }])
  assert.equal(changed.heroes.archer.rank, 300)
  assert.equal(changed.heroes.veteran.masteryLevel, 2)
  assert.equal(changed.heroes.ballista, account.heroes.ballista)
  assert.deepEqual(team.map((member) => member.style), ['balanced', 'commander', 'commander', 'balanced', 'balanced'])
  assert.equal(account.heroes.archer.rank, 250, 'the input account is left as it was')
})

test('a step gains the best of its changes over the unchanged team, at the reference wave', () => {
  const steps = [
    { kind: 'rank', heroId: 'archer', from: 250, to: 300, goldLog10: null, patches: [[{ heroId: 'archer', rank: 300 }], [{ heroId: 'archer', rank: 300, style: 'commander' }]] },
    { kind: 'mastery', heroId: 'veteran', from: 0, to: 1, goldLog10: null, rankNeeded: 2000, patches: [[{ heroId: 'veteran', masteryLevel: 1 }]] },
  ]
  const result = stepGains({ goal: 'exp', team: TEAM, steps }, ctx)
  const base = yieldOf(TEAM, 'exp', ctx).valueLog10
  assert.equal(result.base.valueLog10, base)
  const variants = steps[0].patches.map((patches) => {
    const { account: changed, team } = applyPatches(account, TEAM, patches)
    return yieldOf(team, 'exp', { ...ctx, account: changed }).valueLog10 - base
  })
  assert.equal(result.gains[0].gainLog10, Math.max(...variants))
  const mastered = applyPatches(account, TEAM, steps[1].patches[0])
  assert.equal(result.gains[1].gainLog10, yieldOf(mastered.team, 'exp', { ...ctx, account: mastered.account }).valueLog10 - base)
  assert.ok(result.manyHitsShare >= 0 && result.manyHitsShare <= 1)
})

test('for the damage goal a step also says whether the team passes the wave before and after', () => {
  const steps = [{ kind: 'milestone', heroId: 'viking', from: 2500, to: 3000, goldLog10: null, patches: [[{ heroId: 'viking', level: 3000 }]] }]
  const [gain] = stepGains({ goal: 'dps', team: TEAM, steps }, ctx).gains
  assert.equal(typeof gain.clearsBefore, 'boolean')
  assert.equal(typeof gain.clearsAfter, 'boolean')
  assert.ok(gain.gainLog10 > 0, 'more levels, more damage')
})

test('pickTeam takes the default preset, else the saved preset with the highest yield', () => {
  const weak = TEAM.slice(0, 2)
  const presets = [{ preset: 1, members: weak }, { preset: 4, members: TEAM }]
  assert.deepEqual(pickTeam(presets, 1, 'exp', ctx), { preset: 1, members: weak, source: 'default' })
  assert.deepEqual(pickTeam(presets, 0, 'exp', ctx), { preset: 4, members: TEAM, source: 'best' })
  assert.deepEqual(pickTeam(presets, 7, 'exp', ctx), { preset: 4, members: TEAM, source: 'best' }, 'a default preset that cannot be read')
  assert.equal(pickTeam([], 1, 'exp', ctx), null)
})

test('a worker message is answered with the gains or an error, never a throw', () => {
  const { mapIndex: _, ...ctxInput } = ctx
  const message = { ctxInput, mapIndex: DESERT, goal: 'exp', presets: [{ preset: 2, members: TEAM }], defaultPreset: 2, activeCopies: [], bhy: 1 }
  const answer = handleNextStepsMessage(message)
  assert.equal(answer.ok, true)
  assert.equal(answer.result.team.preset, 2)
  assert.deepEqual(answer.result.steps.map((step) => step.heroId), ['ballista', 'ballista', 'ballista', 'archer', 'archer', 'archer', 'viking', 'viking', 'viking', 'veteran', 'veteran', 'veteran'])
  assert.equal(answer.result.gains.length, answer.result.steps.length)
  assert.equal(handleNextStepsMessage({ ...message, presets: [] }).result, null, 'no preset on the map: nothing to measure')
  assert.deepEqual(handleNextStepsMessage({ goal: 'exp' }).ok, false)
  assert.deepEqual(handleNextStepsMessage(null).ok, false)
})

test('a team the calculation cannot value (no yield, over the copy cap) gives no gain, only a mark', () => {
  // Four copies of a hero: over the copy cap, so every yield of the team is LOG10_ZERO with overCap.
  const overCap = [0, 1, 2, 3].map((slot) => ({ heroId: 'archer', slot, style: 'balanced' }))
  const steps = [{ kind: 'mastery', heroId: 'archer', from: 0, to: 1, goldLog10: null, rankNeeded: 2000, patches: [[{ heroId: 'archer', masteryLevel: 1 }]] }]
  const result = stepGains({ goal: 'exp', team: overCap, steps }, ctx)
  assert.equal(result.base.valid, false)
  assert.deepEqual(result.gains, [{ gainLog10: 0, unmeasurable: true }])
  const valid = stepGains({ goal: 'exp', team: TEAM, steps: [] }, ctx)
  assert.equal(valid.base.valid, true)
})

test('the exp shares: each hero type of the team gets its part of the kill exp, summing to 1, whatever the goal', () => {
  const result = stepGains({ goal: 'dps', team: TEAM, steps: [] }, ctx)
  const ids = [...new Set(TEAM.map((member) => member.heroId))].sort()
  assert.deepEqual(Object.keys(result.expShares).sort(), ids)
  const total = Object.values(result.expShares).reduce((sum, share) => sum + share, 0)
  assert.ok(Math.abs(total - 1) < 1e-9, `${total}`)
  for (const share of Object.values(result.expShares)) assert.ok(share >= 0 && share <= 1)
  // The shares are the exp yield's own: the members of one hero type add up.
  const perHero = evaluator.teamResult(TEAM, 'exp', ctx, { info: false }).yield.perHero
  const archers = perHero.filter((hero) => hero.heroId === 'archer').reduce((sum, hero) => sum + 10 ** hero.contributionLog10, 0)
  const all = perHero.reduce((sum, hero) => sum + 10 ** hero.contributionLog10, 0)
  assert.ok(Math.abs(result.expShares.archer - archers / all) < 1e-9)
  assert.deepEqual(stepGains({ goal: 'exp', team: TEAM, steps: [] }, ctx).expShares, result.expShares)
})
