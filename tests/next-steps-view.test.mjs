// The "what to do now" section rendered to static HTML (NextStepsView, src/components/advisor/NextSteps.tsx):
// the lines of each state (calculating, failed, nothing to measure, the steps of a team), and, on the owner's
// save, the steps of the map in play measured as the worker measures them, the ascension gates and the weekly tasks.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

// The view uses no hook, so Node's own react-dom renders the components of the bundle.
const { NextStepsView } = await loadTsModule('src/components/advisor/NextSteps.tsx')
const renderNextSteps = (props) => renderToStaticMarkup(createElement(NextStepsView, props))
const SAVE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const ACCOUNT = { progress: { mapIndex: 2 }, currencies: { gold: { log10: 12 } } }
const WEEKLY = [{ task: 'killEnemies', tier: 1, current: 10, required: 20, param: 0 }, { task: 'reachWaveOnMap', tier: 3, current: 900, required: 800, param: 2 }]
const PROGRESS = { mapIndex: 2, defaultPresets: [0, 0, 3], ascension: { heroRanks: 0, totalAscensions: 0, ascended: [], highestRankBeforeAscension: {} }, weekly: WEEKLY }
const render = (props) => renderNextSteps({ lang: 'en', account: ACCOUNT, progress: PROGRESS, goal: 'dps', onGoal: () => {}, ...props })
const INPUT = { mapIndex: 2, account: { heroes: {}, referenceWave: 100 }, presets: [], defaultPreset: 3, activeCopies: [], bhy: 1 }

test('a measurement in progress, a failed one and a map without a preset each say so', () => {
  assert.match(render({ input: INPUT, state: { kind: 'running' } }), /Calculating…/)
  assert.match(render({ input: INPUT, state: { kind: 'failed' } }), /role="alert">The steps could not be calculated\./)
  assert.match(render({ input: INPUT, state: { kind: 'done', result: null } }), /No preset is saved on Barren Desert/)
})

test('a save without a team part or with unreadable presets has no goal switch and says why', () => {
  const noTeam = render({ input: 'noTeam', state: null })
  assert.match(noTeam, /The heroes of this save could not be read/)
  assert.doesNotMatch(noTeam, /class="seg"/)
  assert.match(render({ input: 'presetsUnread', state: null, lang: 'tr' }), /Barren Desert haritasının presetleri okunamadı/)
})

test('the weekly tasks show their name, map, stars and progress; without the progress part a line says so', () => {
  const html = render({ input: 'noTeam', state: null })
  assert.match(html, /Kill enemies/)
  assert.match(html, /Reach a wave on a map: Barren Desert/)
  assert.match(html, /★☆☆/)
  assert.match(html, /10 \/ 20/)
  assert.match(html, /next-weekly is-done/)
  assert.match(render({ input: 'noTeam', state: null, progress: null }), /could not be read\./)
})

test('the owner save: the default preset of the map in play, its steps by gain, the ascension gates', skipUnless(fs.existsSync(SAVE), 'requires forensics/NewUserData.v17.json'), async () => {
  const { readAccount } = await loadTsModule('src/lib/save/account.ts')
  const { readTeamSave } = await loadTsModule('src/components/team/team-save.ts')
  const { readProgressSave } = await loadTsModule('src/lib/next-steps/read.ts')
  const { nextStepsInput } = await loadTsModule('src/components/advisor/next-steps-input.ts')
  const { handleNextStepsMessage } = await loadTsModule('src/lib/next-steps/worker-handler.ts')
  const { loadGameData, loadTeamModels } = await import('./fixtures/team-account-fixture.mjs')
  const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))
  const [raw, upgradeModel, progressModel, mapData] = [JSON.parse(fs.readFileSync(SAVE, 'utf8')), read('pipeline/upgrade-model.json'), read('pipeline/progress-model.json'), read('src/data/map-data.json')]
  const gameData = loadGameData()
  const models = loadTeamModels()
  const account = readAccount(raw, upgradeModel, gameData)
  const progress = readProgressSave(raw, progressModel, gameData)
  const input = nextStepsInput(account, readTeamSave(raw, models, gameData, [0, 1, 2, 3, 4, 5, 6]), progress, upgradeModel, gameData.heroes)
  const message = { ctxInput: { models, gameData, mapData, account: input.account }, mapIndex: input.mapIndex, goal: 'exp', presets: input.presets, defaultPreset: input.defaultPreset, activeCopies: input.activeCopies, bhy: input.bhy }
  const answer = handleNextStepsMessage(message)
  assert.equal(answer.ok, true)
  const html = renderNextSteps({ lang: 'en', account, progress, input, state: { kind: 'done', result: answer.result }, goal: 'exp', onGoal: () => {} })
  assert.match(html, new RegExp(`preset ${progress.defaultPresets[progress.mapIndex]}, the one the map loads`))
  assert.equal((html.match(/class="next-row( is-blocked)?"/g) ?? []).length, answer.result.steps.length)
  // The milestones cost far more gold than the balance on this save: they come last, marked.
  assert.ok(html.indexOf('next-row is-blocked') > html.lastIndexOf('class="next-row"'), 'the blocked steps come after the others')
  assert.match(html, /Total hero ranks: [\d,]+ \/ 212,500/)
  assert.match(html, /The ascension panel (is open|opens when)/)
  assert.equal((html.match(/class="next-weekly( is-done)?"/g) ?? []).length, progress.weekly.length)
  assert.match(html, /estimate at wave [\d,]+/)
})

test('each step shows its time; a note says when the rates have not settled; times never reorder the steps', () => {
  const steps = [
    { kind: 'milestone', heroId: 'archer', from: 100, to: 200, goldLog10: 15, milestoneEffect: 'damage', patches: [[]] },
    { kind: 'rank', heroId: 'archer', from: 3, to: 4, unlocksTier: true, patches: [[]] },
  ]
  const result = {
    goal: 'dps', team: { preset: 3, source: 'default', members: [{ heroId: 'archer', slot: 0, style: 'balanced' }] }, steps,
    gains: [{ gainLog10: 0.01 }, { gainLog10: 0.5 }], base: { valueLog10: 1, clears: true, valid: true }, manyHitsShare: 0, expShares: { archer: 1 },
  }
  const heroCount = 42
  const heroes = Array.from({ length: heroCount }, () => ({ rank: 1, ascension: 0, rankExp: 0 }))
  heroes[0] = { rank: 3, ascension: 0, rankExp: 9300 }
  const time = {
    speed: { setting: 6, runeMaster: 0, wavePerk: 0, spellLevel: 0, upgradeLevels: [1, 1, 1, 1] },
    tracked: { seconds: 3600, waves: 1, goldLog10: 1, energy: 1, exp: 1 }, best: { goldLog10: 14, energy: 1, exp: 1 }, wavesPerHour: 1000,
    offline: { hasPerk: false, gemsLevel: 0, prestigeUnlocked: true, totalAscensions: 0 }, runHighestWave: 99, heroes,
  }
  const account = { progress: { mapIndex: 2, wave: 100 }, currencies: { gold: { log10: 12 } }, rates: { gold: { currentLog10: 13, bestLog10: 14 }, exp: { currentLog10: 6, bestLog10: 6 } } }
  const input = { ...INPUT, account: { heroes: { archer: { rank: 3 } }, referenceWave: 100 } }
  const html = render({ account, progress: { ...PROGRESS, time }, input, state: { kind: 'done', result } })
  assert.match(html, /≈ 4 d 3 h at your gold rate/, '(1e15 − 1e12) gold at 1e13 an hour: 99.9 hours')
  assert.match(html, /at your exp rate/)
  assert.ok(html.indexOf('Rank 3 → 4') < html.indexOf('Level 100 → 200'), 'the larger gain stays first')
  assert.doesNotMatch(html, /have not settled/)
  const early = render({ account, progress: { ...PROGRESS, time: { ...time, tracked: { ...time.tracked, seconds: 300 } } }, input, state: { kind: 'done', result } })
  assert.match(early, /Your rates have not settled yet: this run started 5 min ago/)
  assert.match(early, /at your best gold rate/)
  const farming = render({ account: { ...account, progress: { mapIndex: 2, wave: 90 } }, progress: { ...PROGRESS, time }, input, state: { kind: 'done', result } })
  assert.match(farming, /Rank exp comes only on new waves of the run/)
  assert.doesNotMatch(farming, /at your exp rate/)
  const noTime = render({ account, progress: { ...PROGRESS, time: null }, input, state: { kind: 'done', result } })
  assert.doesNotMatch(noTime, /≈ /)
})
