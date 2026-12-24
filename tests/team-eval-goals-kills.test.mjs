// Kill shares and the wave model with literal anchors: the one-shot rule at its boundary (a hit equal to
// the HP), the one-shot race (goals.json killRules.killShare: the attack timer runs only with a target and
// starts again from 0 after a fill, goals-waves.json targeting attackTimer), the hit without crit, the
// damage factor in the death point, the boss and special boss factors and the shield pair per enemy kind,
// and the counts, HP factors and spawn spacing of the waves. The toy contexts play the race in continuous
// time; expected numbers come from hand arithmetic on the table constants named in the comments.
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluator, models, syntheticGameData, team, withFlags, withLevels } from './fixtures/team-eval-fixture.mjs'
import { STRAIGHT, accountAt, assertShares, continuousModels, flightOf, hitDelay, laneMap, near, shooter, toyContext } from './fixtures/team-eval-goals-fixture.mjs'

const { baseHpOf, enemyKills, killShares, laneKills, lanesOf, shootersOf, shotDelayOf, teamResult } = evaluator

// HP 100, walk speed 3: a DPS of d takes d / 300 of the HP per unit of covered lane. The enemies of the
// race come 3 s apart (eight waves of three), so a hero is idle between two of them: after a kill its timer
// stops at the flight of its shot, and with a flight shorter than its interval it fires interval − flight
// after the next entry and the hit lands one interval after it (wave.ts shotTimes).
const ENEMY = { id: 'test', hpLog10: 2, speed: 3, stream: { spacing: 3, firstDelay: 0.1, phases: [[3, 3, 3, 3, 3, 3, 3, 3]], extraBoss: 0, extraBossFactor: 1 } }
const militiaCtx = () => toyContext(syntheticGameData(['militia'], []), STRAIGHT)
const at = (x, z) => ({ x, z })
// Slot 2 (5, 0.5) with range 2 covers [5 − √3.75, 5 + √3.75]; slot 4 (6, 0) covers [4, 8].
const ENTRY = 5 - Math.sqrt(3.75)

/** The tables' shot delay with the race in continuous time. */
const continuousDelay = () => shotDelayOf({ models: continuousModels })

function deathOf(heroes, positions, enemy = ENEMY, delay = undefined) {
  const lanes = lanesOf(STRAIGHT, 0)
  return laneKills(shootersOf(heroes, positions, lanes), lanes, enemy, undefined, delay)[0]
}

test('kill share: a hit equal to the HP is one shot; it lands past the entry after the wait, the wind-up and the flight', () => {
  // Slot 2: hit = 100 / (1 × 1) = 100 = HP, so one hit kills (>=). Slot 4 (6, 0) covers [4, 8].
  const positions = [at(5, 0.5), at(6, 0)]
  const instant = deathOf([shooter(2, 100, 2, 1), shooter(4, 10, 2, 10)], positions)
  assert.equal(instant.regime, 'oneShot')
  assert.ok(near(instant.arc, ENTRY), 'without a delay the hit lands at the entry')
  // The tables' delay: slot 2 attacks once a second and its flight (0.4 / 1.25 + at most 2 / 15) is shorter,
  // so after its first kill it fires 1 − flight after the entry (about arc 5.00) and the hit lands one
  // second after the entry, at ENTRY + 3. Slot 4 with DPS 150 (hits of 15) has fired the HP only at
  // 4 + 1 / 0.5 = 6, after slot 2 fired: slot 2's kill.
  const delay = continuousDelay()
  const landing = ENTRY + 3 * hitDelay(1, 2)
  assert.ok(near(landing, ENTRY + 3))
  const slower = [shooter(2, 100, 2, 1), shooter(4, 150, 2, 10)]
  const death = deathOf(slower, positions, ENEMY, delay)
  assert.equal(death.regime, 'oneShot')
  assert.ok(near(death.arc, landing, 1e-5), `${death.arc}`)
  assertShares(killShares(slower, militiaCtx(), ENEMY), { 2: 1, 4: 0 })
  // With DPS 600 slot 4 has fired the HP at 4 + 0.5 = 4.5, before slot 2 fires: its kill, where its last
  // hits land, 3 × (0.4 / 10.25 + 1.5 / 15) further (the hits fired at 4.5 fly 1.5 from (6, 0)).
  const faster = [shooter(2, 100, 2, 1), shooter(4, 600, 2, 10)]
  const first = deathOf(faster, positions, ENEMY, delay)
  assert.equal(first.regime, 'manyHits')
  assert.ok(near(first.arc, 4.5 + 3 * flightOf(10, 1.5)))
  assertShares(killShares(faster, militiaCtx(), ENEMY), { 2: 0, 4: 1 })
})

test('kill share: a hero takes an enemy only while its timer fills with the enemy in range, and the timer carries over', () => {
  // Half an attack a second (DPS 50, a hit of 100): the interval of 2 s is longer than the 1.29 s an enemy
  // spends in slot 2's range (2√3.75 / 3). The timer runs only while the hero has a target and keeps its
  // value when the target is dropped; it starts again from 0 only after it fills (cl::Update IL_10CF-IL_10D8).
  // So most enemies pass, and an enemy dies when the timer was already full as it entered: at once, where a
  // hit fired at the entry lands, one flight (0.32 + 2 / 15) later.
  const lanes = lanesOf(STRAIGHT, 0)
  const slow = laneKills(shootersOf([shooter(2, 50, 2, 0.5)], [at(5, 0.5)], lanes), lanes, ENEMY, undefined, continuousDelay())
  const killed = slow.filter((kill) => kill.regime === 'oneShot')
  const leaked = slow.filter((kill) => kill.regime === 'leak').reduce((sum, kill) => sum + kill.weight, 0)
  assert.equal(killed.length, 1)
  assert.ok(leaked > 0.5 && near(leaked + killed[0].weight, 1, 1e-12), `${leaked}`)
  assert.ok(near(killed[0].arc, ENTRY + 3 * flightOf(0.5, 2), 1e-9), `${killed[0].arc}`)
})

test('kill share: a one-shot hit that would land past the end of the lane does not kill unless the timer was nearly full', () => {
  // A lane of 10.5 and a one-shot hero 0.5 off it at x = 10: it enters at 8.06 and the enemy leaves the lane
  // 0.81 s later, before a timer starting from 0 fills (1 s). The timer keeps those 0.81 s, so the next
  // enemy is fired at 0.19 s after its entry and dies before the end; the one after starts from 0 again.
  const short = laneMap([[10, 0.5]], [[[0, 0], [10.5, 0]]])
  const lanes = lanesOf(short, 0)
  const deaths = laneKills(shootersOf([shooter(0, 100, 2, 1)], [at(10, 0.5)], lanes), lanes, ENEMY, undefined, continuousDelay())
  const killed = deaths.filter((kill) => kill.regime === 'oneShot')
  const leaked = deaths.filter((kill) => kill.regime === 'leak').reduce((sum, kill) => sum + kill.weight, 0)
  assert.ok(leaked > 0 && killed.length === 1 && killed[0].arc <= 10.5, JSON.stringify(deaths.map((kill) => [kill.regime, kill.arc, kill.weight])))
  assert.ok(killed[0].arc < 8.06 + 3 * (1 + flightOf(1, 2)), 'the kill comes sooner than from a timer at 0')
})

test('kill share: of one-shot heroes racing from the same entry the one whose timer fills first takes every enemy', () => {
  // Slots 2 (5, 0.5) and 3 (5, −0.5) share the entry. Slot 3 attacks twice a second: after a kill it fires
  // 0.5 − flight after the entry, before slot 2 (1 − flight), and spends the enemy; slot 2 holds the spent
  // target until it dies (0.5 s after the entry), so its timer gains 0.5 s an enemy and fills on a spent
  // target every other enemy, which sets it back to 0 (cl::Update IL_105D-IL_10D8): it never fires. The
  // hits land one interval of slot 3 after the entry. (The share by attack speed, 1 : 2, had no rule of the
  // game behind it.)
  const lanes = lanesOf(STRAIGHT, 0)
  const heroes = [shooter(2, 100, 2, 1), shooter(3, 200, 2, 2)]
  const deaths = laneKills(shootersOf(heroes, [at(5, 0.5), at(5, -0.5)], lanes), lanes, ENEMY, undefined, continuousDelay())
  assert.deepEqual(deaths.map((kill) => [kill.regime, kill.shares.map((entry) => [entry.index, entry.share])]), [['oneShot', [[1, 1]]]])
  assert.ok(near(deaths[0].arc, ENTRY + 3 * 0.5, 1e-4), `${deaths[0].arc}`)
})

test('kill share: the first one-shot hero to fire kills, whatever its place in the team or its entry', () => {
  // The overkill guard keeps the others from firing at an enemy the first shot has spent. Slot 1 (12, 0.5)
  // is listed first but enters at 12 − √3.75; slot 2 (5, 0.5) enters at ENTRY and fires first: its kill.
  const lanes = lanesOf(STRAIGHT, 0)
  const delay = continuousDelay()
  const [ordered] = laneKills(shootersOf([shooter(1, 100, 2, 1), shooter(2, 100, 2, 1)], [at(12, 0.5), at(5, 0.5)], lanes), lanes, ENEMY, undefined, delay)
  assert.deepEqual(ordered.shares.map((entry) => entry.index), [1])
  assert.ok(near(ordered.arc, ENTRY + 3, 1e-5), `${ordered.arc}`)
  // Slot 2 attacking every 4 s (DPS 25, a hit of 100) and slot 4 (6, 0) twice a second from arc 4. Slot 4
  // fires about 0.29 s after its entry; slot 2's timer runs from ENTRY on each enemy and fires only when it
  // fills before slot 4 has spent that enemy, which happens on some of them: slot 4 takes most.
  const raced = laneKills(shootersOf([shooter(2, 25, 2, 0.25), shooter(4, 200, 2, 2)], [at(5, 0.5), at(6, 0)], lanes), lanes, ENEMY, undefined, delay)
  const share = (index) => raced.filter((kill) => kill.shares[0]?.index === index).reduce((sum, kill) => sum + kill.weight, 0)
  assert.ok(near(share(0) + share(1), 1, 1e-12) && share(1) > 0.5 && share(0) > 0, `${share(0)} ${share(1)}`)
})

test('kill share: a one-shot hit whose flight outlasts the attack interval lands an interval and a flight after the entry', () => {
  // Slot 0 at (5, 3), range 4, four attacks a second (a hit of 400 / 4 = 100): it enters at 5 − √7. Its
  // flight 0.4 / 4.25 + about 3.5 / 15 is longer than the interval 0.25, so its timer fills on the spent
  // target and starts again: it fires one interval after the entry, at arc 5 − √7 + 0.75, and the flight is
  // measured from the hero to that point (cl::bln), not to the entry.
  const lanes = lanesOf(STRAIGHT, 0)
  const entry = 5 - Math.sqrt(7)
  const fired = entry + 3 * 0.25
  const [death] = laneKills(shootersOf([shooter(0, 400, 4, 4)], [at(5, 3)], lanes), lanes, ENEMY, undefined, continuousDelay())
  assert.equal(death.regime, 'oneShot')
  assert.ok(near(death.arc, entry + 3 * (0.25 + flightOf(4, Math.hypot(5 - fired, 3))), 1e-9), `${death.arc}`)
})

test('kill share: the crit expectation does not count in the one-shot hit', () => {
  // DPS 150 with crit expectation 2 and 1 attack/s: a hit is 75 < 100, so many hits. Slot 2 alone deals
  // 150 / 300 per unit up to arc 4, then both 160 / 300: dead at 4 + (1 − (4 − entry) / 2) / (160 / 300),
  // in both ranges, shared 150 : 10.
  const heroes = [shooter(2, 150, 2, 1, 2), shooter(4, 10, 2, 10)]
  assertShares(killShares(heroes, militiaCtx(), ENEMY), { 2: 150 / 160, 4: 10 / 160 })
  const death = deathOf(heroes, [at(5, 0.5), at(6, 0)])
  assert.equal(death.regime, 'manyHits')
  assert.ok(near(death.arc, 4 + (1 - (4 - ENTRY) / 2) / (160 / 300)))
})

test('kill share: the many-hits death lies one flight past the fired arc, the killers\' flights weighted by their shares', () => {
  // Hits of 10 and 30 (DPS 100 and 300, 10 attacks a second) never kill in one. Slot 2 alone deals 1 / 3
  // per unit up to arc 4, then both 4 / 3: the fired damage reaches the HP at 4 + (1 − (4 − ENTRY) / 3) / (4 / 3),
  // inside both ranges, shared 100 : 300. Their last hits fly from (5, 0.5) and (6, 0) to that point; the
  // death is 3 × (0.25 × flight of slot 2 + 0.75 × flight of slot 4) further on.
  const heroes = [shooter(2, 100, 2, 10), shooter(4, 300, 2, 10)]
  const fired = 4 + (1 - (4 - ENTRY) / 3) / (4 / 3)
  const flights = [flightOf(10, Math.hypot(5 - fired, 0.5)), flightOf(10, 6 - fired)]
  const death = deathOf(heroes, [at(5, 0.5), at(6, 0)], ENEMY, shotDelayOf({ models }))
  assert.equal(death.regime, 'manyHits')
  assertShares(Object.fromEntries(death.shares.map(({ index, share }) => [[2, 4][index], share])), { 2: 0.25, 4: 0.75 })
  assert.ok(near(death.arc, fired + 3 * (0.25 * flights[0] + 0.75 * flights[1]), 1e-9), `${death.arc}`)
})

test('kill share: a hero\'s damage factor against the enemy counts in the many-hits death point', () => {
  // Slot 0 covers [3, 7] with DPS 30, × 10 against this enemy (damageLog10 1): one HP per unit, dead at
  // arc 4, inside slot 0 only. Without the factor slot 0 deals 0.4 and slot 1 (from arc 10) kills.
  const heroes = [shooter(0, 30, 2, 10), shooter(1, 300, 2, 10)]
  assertShares(killShares(heroes, militiaCtx(), { ...ENEMY, damageLog10: [1, 0] }), { 0: 1, 1: 0 })
  assert.ok(near(deathOf(heroes, [at(5, 0), at(12, 0)], { ...ENEMY, damageLog10: [1, 0] }).arc, 4))
})

test('teamKills: a tier enemy dies where the one-shot hit lands, a boss past the entry with cl::bkm, a gold boss with cl::bko', () => {
  // A kingSlayer militia (styles.json: damage × 1.75, bossDamage × 1.25) on slot 0 (5, 0), level damage 25:
  // its hit is Round(25 × 1.75) = 44, at least the tier-3 HP of wave 1 (10 × 2) and, × 1.25, below a boss (10 × 7.5).
  const ctx = militiaCtx()
  const result = teamResult(team(['militia', 0, 'kingSlayer', { levelDpsLog10: Math.log10(25) }]), 'dps', ctx)
  const [hero] = result.core.heroes
  const dps = hero.dps.mantissa * 10 ** hero.dps.exponent
  const hit = dps / (hero.crit.expectation * hero.attackSpeed)
  assert.ok(near(hit, 44, 1e-9))
  assert.ok(near(result.kills.bossLog10[0], Math.log10(1.25)) && result.kills.specialLog10[0] === 0)
  const entry = 5 - hero.rangeWorld
  const byId = Object.fromEntries(result.kills.enemies.map((entryKills) => [entryKills.enemy.id, entryKills.kills[0]]))
  // The hero stands one range from the entry point and attacks once a second, as often as the enemies of
  // wave 1 spawn: it is never idle inside a wave, so it fires once an interval at the phase its timer had
  // when the wave began, and the hits land between one interval (hitDelay, a hero idle at the entry) and one
  // interval and a flight after the entry. The three tiers die alike.
  const tierArc = byId.tier1.arc
  for (const tier of ['tier1', 'tier2', 'tier3']) {
    assert.equal(byId[tier].regime, 'oneShot', tier)
    assert.ok(near(byId[tier].arc, tierArc), tier)
  }
  assert.ok(tierArc >= entry + 3 * hitDelay(hero.attackSpeed, hero.rangeWorld) - 1e-9, String(tierArc))
  assert.ok(tierArc <= entry + 3 * (1 / hero.attackSpeed + flightOf(hero.attackSpeed, hero.rangeWorld)), String(tierArc))
  // The boss (HP 75, speed 3) takes 1.25 × DPS: the HP is fired 75 × 3 / (1.25 × DPS) past the entry, and
  // the boss dies where those hits land, one flight from the hero at (5, 0) later.
  assert.equal(byId.boss.regime, 'manyHits')
  const bossFired = entry + (75 * 3) / (1.25 * dps)
  assert.ok(near(byId.boss.arc, bossFired + 3 * flightOf(hero.attackSpeed, Math.abs(5 - bossFired))))
  // The gold boss (HP 10 × 12.5, speed 2.5, goals.json info and goals-waves.json walk) takes cl::bko = 1.
  const goldBoss = enemyKills(result.kills, result.kills.wave.timedBosses.find((boss) => boss.enemyClass === 'goldBoss')).kills[0]
  assert.equal(goldBoss.regime, 'manyHits')
  const goldFired = entry + (125 * 2.5) / dps
  assert.ok(near(goldBoss.arc, goldFired + 2.5 * flightOf(hero.attackSpeed, Math.abs(5 - goldFired))))
})

test('shield: with the save pair a hero of the weak class loses kill share to one of the strong class', () => {
  // A militia (class 0) on slot 2 and a scout (class 2) on slot 3, 0.5 off the lane on either side, at
  // wave 600: the block from 600 has a 25 % shield (upgrade-model.json formulas.shield), so the strong
  // class deals × 1.25 and the weak one × 0.75 (cl::blm, 0.01f × 25 in float32).
  const gameData = syntheticGameData(['militia', 'scout'], [])
  const ctx = toyContext(gameData, STRAIGHT, accountAt(gameData, 600))
  const hpLog10 = baseHpOf(ctx, 600).baseHpLog10
  // Level damages that give each hero a DPS of 0.6 × HP: many hits, both ranges reach the death point.
  const probe = teamResult(team(['militia', 2, 'balanced', { levelDpsLog10: 10 }], ['scout', 3, 'balanced', { levelDpsLog10: 10 }]), 'dps', ctx).core.heroes
  const levelOf = (hero) => ({ levelDpsLog10: hpLog10 + Math.log10(0.6) - (hero.dps.exponent + Math.log10(hero.dps.mantissa) - 10) })
  const members = team(['militia', 2, 'balanced', levelOf(probe[0])], ['scout', 3, 'balanced', levelOf(probe[1])])
  const saved = teamResult(members, 'dps', { ...ctx, currentShield: { wave: 600, strongClass: 0, weakClass: 2 } })
  const [militia, scout] = saved.core.heroes.map((hero) => hero.dps.mantissa * 10 ** hero.dps.exponent)
  const [kill] = saved.kills.enemies.find((entry) => entry.enemy.id === 'tier1').kills
  assert.equal(kill.regime, 'manyHits')
  const share = (index) => kill.shares.find((entry) => entry.index === index).share
  assert.ok(near(share(0), (1.25 * militia) / (1.25 * militia + 0.75 * scout)))
  assert.ok(near(share(1), (0.75 * scout) / (1.25 * militia + 0.75 * scout)))
  assert.ok(share(1) < scout / (militia + scout), 'the weak class loses share')
  // The account's own pair (TeamAccount.currentShield, read from the save) gives the same single scenario.
  const fromAccount = teamResult(members, 'dps', { ...ctx, account: { ...ctx.account, currentWave: 610, currentShield: { strong: 0, weak: 2 } } })
  assert.deepEqual(fromAccount.kills.wave.scenarios, saved.kills.wave.scenarios)
  // The pair is dated at the run wave (TeamAccount.currentWave): a reference wave in another 50-wave block
  // (700 against 610) does not use it.
  const later = toyContext(gameData, STRAIGHT, { ...accountAt(gameData, 700), currentWave: 610, currentShield: { strong: 0, weak: 2 } })
  assert.equal(teamResult(members, 'dps', later).kills.wave.scenarios.length, 2)
  // Without a pair: every ordered pair of the hero classes of the game data, here classes 0 and 2, 1/2 each.
  const unknown = teamResult(members, 'dps', ctx).kills.enemies.find((entry) => entry.enemy.id === 'tier1').kills
  assert.equal(unknown.length, 2)
  assert.ok(unknown.every((entry) => near(entry.weight, 1 / 2)))
})

test('wave model: HP factors per kind, flat HP, Mimic Chest and extra boss counts, spawn spacing', () => {
  const gameData = syntheticGameData(['militia'], [])
  const members = team(['militia', 0])
  const base = accountAt(gameData, 30)
  const plain = teamResult(members, 'dps', toyContext(gameData, STRAIGHT, base)).kills.wave
  const hp = baseHpOf(toyContext(gameData, STRAIGHT, base), 30).baseHpLog10
  // goals-waves.json: tier factors 1, 1.5, 2 and boss 7.5; per wave 10, 3.6, 1.4 and 0.1; from wave 21 a
  // spawn every 0.8 s after a first delay of 0.1 s; the timed bosses: HP × 12.5, 25 and 150, speeds 2.5, 2.5, 2.
  const expectKinds = (wave, flat, kinds) => {
    assert.deepEqual(wave.enemies.map((enemy) => [enemy.id, enemy.enemyClass, enemy.golden]), kinds.map(([id, enemyClass, golden]) => [id, enemyClass, golden]))
    wave.enemies.forEach((enemy, i) => {
      assert.ok(near(enemy.perWave, kinds[i][3]), `${enemy.id} per wave`)
      assert.ok(near(enemy.hpLog10, hp + Math.log10(flat * kinds[i][4])), `${enemy.id} HP`)
    })
  }
  expectKinds(plain, 1, [['tier1', 'normal', false, 10, 1], ['tier2', 'normal', false, 3.6, 1.5], ['tier3', 'normal', false, 1.4, 2], ['boss', 'boss', false, 0.1, 7.5]])
  assert.equal(plain.spacing, 0.8)
  assert.equal(plain.firstDelay, 0.1)
  assert.deepEqual(plain.timedBosses.map((boss) => [boss.enemyClass, boss.speed]), [['goldBoss', 2.5], ['energyBoss', 2.5], ['expBoss', 2]])
  plain.timedBosses.forEach((boss, i) => assert.ok(near(boss.hpLog10, hp + Math.log10([12.5, 25, 150][i]))))
  // researchEnemyHp 10: flat HP 1 − 10 × 0.03 = 0.7 (upgrade-model.json); runeMasterMimicChance 10: a boss
  // is the Mimic Chest at 10 % (ci::bhm), HP × 1.1; with settingsExtraBossChance, ticketExtraBossChance 20
  // adds a boss to 20 % of the waves (ci::bhl) and makes their spacing × 0.92; masteryEnemySpawnSpeed 2
  // makes it × (1 − 2 × 0.05f) (ci::bee).
  const levels = { researchEnemyHp: 10, runeMasterMimicChance: 10, ticketExtraBossChance: 20, masteryEnemySpawnSpeed: 2 }
  const changed = withFlags(withLevels(base, levels), { settingsExtraBossChance: true })
  const { kills } = teamResult(members, 'dps', toyContext(gameData, STRAIGHT, changed))
  const { wave } = kills
  const bosses = 0.1 + 0.2
  expectKinds(wave, 0.7, [
    ['tier1', 'normal', false, 10, 1], ['tier2', 'normal', false, 3.6, 1.5], ['tier3', 'normal', false, 1.4, 2],
    ['boss', 'boss', false, bosses * 0.9, 7.5], ['boss+golden', 'boss', true, bosses * 0.1, 7.5 * 1.1],
  ])
  assert.ok(near(wave.spacing, 0.8 * (1 - 0.2 + 0.2 * 0.92) * Math.fround(1 - Math.fround(Math.fround(0.05) * 2))))
  // The parts the wave simulation draws from: the plain spacing, the extra boss factor and both chances.
  assert.ok(near(wave.spawnSpacing, 0.8 * Math.fround(1 - Math.fround(Math.fround(0.05) * 2))))
  assert.deepEqual([wave.extraBossFactor, wave.extraBoss, wave.mimic], [0.92, 0.2, 0.1])
  assert.deepEqual([plain.spawnSpacing, plain.extraBoss, plain.mimic], [0.8, 0, 0])
  // The one-shot race plays the same waves: its stream takes the plain spacing, the extra boss chance and
  // its spacing factor from the wave model (race-waves.ts draws the extra boss of each wave from them).
  assert.deepEqual([kills.stream.spacing, kills.stream.extraBoss, kills.stream.extraBossFactor], [wave.spawnSpacing, 0.2, 0.92])
})
