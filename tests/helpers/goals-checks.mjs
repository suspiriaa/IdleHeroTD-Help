// Checks of goals.json and goals-waves.json against the local IL dumps: the new-wave gates, the wave
// composition, the clear test, the kill rules and the enemy constants. Each export runs inside one test.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { branchTarget, calls, fieldOf, intOperand, loads, numericOperand } from './goals-il.mjs'
import {
  BIGDOUBLE_FILE, ENEMY_CLASS_FILE, GOALS_FILE, MAP_DATA, WAVES_FILE, ZN_FILE, byTerm, callersMap, checkSay, ilOf, readJson, refOf,
} from './goals-model.mjs'

// k = wave % 10 (0 = boss wave): tier 1 / 2 / 3 counts, the boss, enemies and HP in base-HP units
export const COMPOSITION = {
  1: [10, 0, 0, 0, 10, 10], 2: [10, 1, 0, 0, 11, 11.5], 3: [10, 2, 0, 0, 12, 13], 4: [10, 3, 0, 0, 13, 14.5], 5: [10, 5, 0, 0, 15, 17.5],
  6: [10, 5, 1, 0, 16, 19.5], 7: [10, 5, 2, 0, 17, 21.5], 8: [10, 5, 3, 0, 18, 23.5], 9: [10, 5, 4, 0, 19, 25.5], 0: [10, 5, 4, 1, 20, 33],
}

// The rows between a conditional branch at `ref` and its target.
const skipped = (ref) => {
  const { rows, i } = refOf(ref)
  const end = rows.findIndex((row) => row.off === branchTarget(rows[i]))
  assert.ok(/^(b|brtrue|brfalse)/.test(rows[i].op) && end > i, `${ref}: a forward branch`)
  return rows.slice(i + 1, end)
}
const offsetOf = (ref) => parseInt(ref.split(' IL_')[1], 16)

export function checkNewWaveGates() {
  const { gold, energy, exp } = readJson(GOALS_FILE)
  // exp: a killer, not a trainer, and onWaveNum > statCurrRunHighestWave, else the kill exp block is skipped
  const { killer, notTrainer, read } = exp.gate.il
  assert.ok(calls(refOf(killer).row, 'UnityEngine.Object::op_Inequality'), 'exp: the killer is checked')
  assert.equal(intOperand(refOf(notTrainer).row), 4, 'exp: EnemyClass 4 (expBoss) is excluded')
  const gate = refOf(read)
  assert.ok(loads(gate.row, 'bt::statCurrRunHighestWave') && /^ble/.test(gate.rows[gate.i + 1].op), 'exp: onWaveNum <= highest skips')
  const expBlock = skipped(`${gate.method} IL_${gate.rows[gate.i + 1].off}`)
  assert.ok(expBlock.some((row) => calls(row, 'by::bac')) && expBlock.some((row) => calls(row, 'cl::bmd')), 'exp: the skipped block pays the killer')
  // the trainer branch is the target of the exp gates and has no wave condition
  const trainer = refOf(exp.trainer.gate.il.branch)
  assert.equal(branchTarget(gate.rows[gate.i + 1]), trainer.row.off, 'exp: a failed gate falls to the trainer check')
  const bne = trainer.rows.slice(trainer.i, trainer.i + 6).findIndex((row) => /^bne/.test(row.op)) + trainer.i
  assert.ok(loads(trainer.rows[bne - 2], 'by::enemyClass') && intOperand(trainer.rows[bne - 1]) === 4, 'trainer: enemyClass 4 (expBoss)')
  const trainerBlock = skipped(`${trainer.method} IL_${trainer.rows[bne].off}`)
  assert.ok(!trainerBlock.some((row) => loads(row, 'bt::statCurrRunHighestWave')), 'trainer: no wave gate')
  assert.ok(trainerBlock.some((row) => loads(row, 'cq::listActiveHeroes')) && trainerBlock.some((row) => calls(row, 'by::bac')), 'trainer: every active hero')
  // gold: from the kill branch to the zu call nothing reads the run's highest wave
  const kill = refOf(gold.gate.il.killBranch)
  const zu = refOf(gold.gate.il.goldCall)
  assert.ok(calls(zu.row, 'by::baa') && zu.i > kill.i, 'gold: zu after the kill branch')
  assert.ok(!kill.rows.slice(kill.i, zu.i).some((row) => /HighestWave/.test(row.arg)), 'gold: no wave gate')
  // the kill energy terms (tags, mimic, power mage) are paid in by::zt after the kill branch and before the
  // exp gate, with no read of the run's highest wave on the way
  for (const term of energy.perKill.filter((t) => t.newWaveOnly === false)) {
    const site = refOf(term.il.site)
    assert.equal(site.method, 'by::zt', `${term.term}: paid in by::zn`)
    assert.ok(site.i > kill.i && site.i < gate.i, `${term.term}: between the kill branch and the exp gate`)
    assert.ok(!kill.rows.slice(kill.i, site.i).some((row) => loads(row, 'bt::statCurrRunHighestWave')), `${term.term}: no wave gate`)
  }
  // the gold base is bay(onWaveNum), stored at each wave advance and read by by::baa
  const waveGold = gold.perKill.find((t) => t.term === 'waveGold')
  const set = refOf(waveGold.il.set)
  assert.ok(set.row.op === 'stfld' && fieldOf(set.row) === 'cf::baseGoldDrop' && calls(set.rows[set.i - 1], 'cf::bbh'), 'gold: baseGoldDrop = cf::bbh(wave)')
  assert.ok(loads(set.rows[set.i - 3], 'bt::onWaveNum'), 'gold: of the current wave')
  // energy: the per-wave sum grows only inside the new-wave block of cf::bbd
  const egate = refOf(energy.gate.il.read)
  assert.ok(loads(egate.row, 'bt::statCurrRunHighestWave') && /^ble/.test(egate.rows[egate.i + 1].op), 'energy: new waves only')
  const add = refOf(energy.gate.il.sum)
  assert.ok(add.i > egate.i && add.row.off < branchTarget(egate.rows[egate.i + 1]) && add.row.op === 'add', 'energy: summed inside the block')
  // the run's highest wave is set to 0 at prestige
  const reset = refOf(exp.gate.runHighestWave.il)
  assert.ok(intOperand(reset.rows[reset.i - 1]) === 0 && reset.row.op === 'stfld' && fieldOf(reset.row) === 'bt::statCurrRunHighestWave', 'reset at prestige')
  assert.ok(!ilOf('bv::zh').some((row) => row.op === 'stfld' && fieldOf(row) === 'bt::statCurrRunHighestWave'), 'a defeat keeps it')
}

// The guard of a bz::baj spawn call: "k >= N || k == 0" (ldloc.1 ldc N bge … ldloc.1 brtrue skip).
function spawnCalls(rows, from, to) {
  const list = []
  for (let i = from; i <= to; i++) {
    if (!calls(rows[i], 'bz::bak')) continue
    const tier = /useList(\d)/.exec(rows[i - 3].arg)?.[1]
    const boss = intOperand(rows[i - 2]) === 1
    let guard = null
    for (let k = i - 1; k > i - 24; k--) if (rows[k].op === 'ldloc.1' && /^bge/.test(rows[k + 2]?.op ?? '')) { guard = intOperand(rows[k + 1]); break }
    list.push({ tier: Number(tier), boss, guard })
  }
  return list
}

export function checkWaveComposition() {
  const { waveComposition, enemy } = readJson(WAVES_FILE)
  const terms = byTerm(waveComposition.terms)
  const rows = ilOf('bz::baj')
  const from = refOf(terms.kOfWave.il.k).i
  const to = refOf(terms.bossOnK0.il.branch).i
  const spawns = spawnCalls(rows, from, to)
  assert.equal(intOperand(refOf(terms.tier1Count.il.k).row), 10, 'tier 1: a loop of 10')
  for (const [k, expected] of Object.entries(COMPOSITION)) {
    const kv = Number(k)
    const count = (tier) => spawns.filter((s) => s.tier === tier && !s.boss && s.guard !== null && (kv >= s.guard || kv === 0)).length
    const loopCount = spawns.filter((s) => s.tier === 1 && s.guard === null).length * 10
    assert.deepEqual([loopCount, count(2), count(3), kv === 0 ? 1 : 0], expected.slice(0, 4), `k = ${k} from bz::bad`)
  }
  // the guards: kAtLeast is the list of "k >= N" guards of the tier's spawn calls, in IL order
  for (const [term, tier] of [['tier2Guards', 2], ['tier3Guards', 3]]) {
    const guards = spawns.filter((s) => s.tier === tier && !s.boss).map((s) => s.guard)
    assert.deepEqual(terms[term].kAtLeast, guards, `${term}: the guards of the useList${tier} spawns`)
    assert.equal(intOperand(refOf(terms[term].il.k).row), guards[0], `${term}: il.k holds the first guard`)
  }
  const bossCall = refOf(terms.bossOnK0.il.call)
  assert.ok(calls(bossCall.row, 'bz::bak') && intOperand(bossCall.rows[bossCall.i - 2]) === 1, 'boss spawn')
  assert.ok(/brfalse/.test(refOf(terms.bossOnK0.il.branch).row.op), 'boss on k = 0')
  // the HP factors: the evolution or class guard right before each constant
  for (const term of waveComposition.hpMultipliers.filter((t) => t.il?.k)) {
    const { rows: zg, i } = refOf(term.il.k)
    if (term.enemyClass === undefined && term.evolution === undefined) continue
    const guard = zg.slice(Math.max(0, i - 8), i).reverse().find((row) => intOperand(row) !== null)
    assert.equal(intOperand(guard), term.enemyClass ?? term.evolution, `hp ${term.term}: guard`)
  }
  const spacing = refOf(byTerm(enemy.spawn).spacing.il.read)
  assert.ok(calls(spacing.row, 'by::zm'), 'the delay goes to by::zm')
}

export function checkClearTest() {
  const terms = byTerm(readJson(GOALS_FILE).damage.clearTest.terms)
  // bt::yp multiplies the team DPS by 0.1f into a local and hands it to cf::bbd as the third argument
  const op = refOf(terms.clearFactor.il.op)
  assert.ok(calls(refOf(terms.clearFactor.il.k).rows[refOf(terms.clearFactor.il.k).i + 1], 'BreakInfinity.BigDouble::cfp') && /^stloc/.test(op.rows[op.i + 1].op), 'teamDps × 0.1f is stored')
  const passes = refOf(terms.clearFactor.il.passes)
  assert.ok(calls(passes.row, 'cf::bbd') && passes.rows[passes.i - 1].arg === op.rows[op.i + 1].arg, 'cf::bbd gets the product as its third argument')
  // cf::bbd: the wave HP (a local, first bt.baseEnemyHp_big) is compared with that argument after the wave is
  // completed; HP above it, with a positive argument, ends the offline waves
  const start = refOf(terms.compare.il.scope)
  assert.ok(loads(start.row, 'bt::baseEnemyHp_big') && /^stloc/.test(start.rows[start.i + 1].op), 'the wave HP starts from bt.baseEnemyHp_big')
  const cmp = refOf(terms.compare.il.read)
  assert.ok(calls(cmp.row, 'BreakInfinity.BigDouble::cgd') && cmp.rows[cmp.i - 1].op === 'ldarg.3' && cmp.rows[cmp.i - 2].op === 'ldloc.s', 'waveHp > argument 3')
  assert.ok(/^brfalse/.test(cmp.rows[cmp.i + 1].op), 'not above: the next wave')
  assert.ok(cmp.rows[cmp.i + 2].op === 'ldarg.3' && calls(cmp.rows[cmp.i + 5], 'BreakInfinity.BigDouble::cgd') && /^brtrue/.test(cmp.rows[cmp.i + 6].op), 'above, with a positive argument: the offline waves end')
  // no wave % 10 and no 0.05 factor anywhere around the test (the v17.02 test had both)
  const around = cmp.rows.slice(cmp.i - 120, cmp.i + 8)
  assert.ok(!around.some((row) => row.op === 'ldc.r4' && Number(row.arg) === 0.05), 'no (1 − 0.05 k′) factor')
  // BigDouble::cgd is the strict "greater than": equal exponents compare the mantissas with cgt
  const cgd = ilOf('BreakInfinity.BigDouble::cgd')
  const same = cgd.findIndex((row) => row.op === 'bne.un.s')
  assert.ok(calls(cgd[same - 1], 'BreakInfinity.BigDouble::ceq') && cgd[same + 5].op === 'cgt' && cgd[same + 6].op === 'ret', 'cgd compares the mantissas with cgt')
}

// The killer argument of a by::zt call: `arg` is the instruction that pushes it, a few rows before the call.
function killerArg({ ref, arg }) {
  const call = refOf(ref)
  const first = refOf(arg)
  assert.ok(calls(call.row, 'by::zt') && first.rows === call.rows && first.i < call.i && first.i >= call.i - 16, `${ref}: calls by::zt, ${arg} pushes its killer`)
  return first.row
}
const typeOf = (method) => method.split('::')[0]

export function checkKillRules() {
  const { killRules } = readJson(GOALS_FILE)
  const { il } = killRules.lastHit
  const reduce = refOf(il.reduce)
  assert.ok(reduce.row.op === 'stfld' && fieldOf(reduce.row) === 'by::currHp' && calls(reduce.rows[reduce.i - 1], 'BreakInfinity.BigDouble::cfs'), 'HP is reduced')
  const dead = refOf(il.deadCheck)
  assert.ok(calls(dead.row, 'BreakInfinity.BigDouble::cgc') && loads(dead.rows[dead.i - 3], 'by::currHp') && dead.i > reduce.i, 'the same hit checks currHp <= 0')
  const overkill = refOf(il.overkill)
  assert.ok(loads(overkill.row, 'by::currHp') && calls(overkill.rows[overkill.i + 3], 'BreakInfinity.BigDouble::cgc'), 'a hit on a dead enemy returns')
  const cited = new Set()
  // attacks, splash, skills and bleeds pass the hero (ldarg / ldloc, or a field that holds it)
  const heroSites = [['attack', il.attack], ...Object.entries(killRules.sourceHero.il)]
  for (const [kind, sites] of heroSites) {
    for (const site of sites) {
      const row = killerArg(site)
      assert.ok(row.op === site.hero || loads(row, site.hero), `${kind} ${site.ref}: the killer is ${site.hero}`)
      cited.add(site.ref)
      if (!site.owner) continue
      // a coroutine keeps its hero in a local: the field of the state machine, of type cl, stored to that local (the projectile manager reads it from the pooled projectile, whose fromHero field is of another class)
      const owner = refOf(site.owner)
      assert.ok(owner.method === refOf(site.ref).method && owner.row.op === 'ldfld' && owner.row.arg.startsWith('cl ') && (fieldOf(owner.row).startsWith(`${typeOf(owner.method)}::`) || fieldOf(owner.row).endsWith('::fromHero')), `${site.owner}: the hero field of the coroutine`)
      assert.equal(owner.rows[owner.i + 1].op, `st${site.hero.slice(2)}`, `${site.owner}: kept in ${site.hero}`)
    }
  }
  for (const site of killRules.noKiller.il.calls) {
    assert.equal(killerArg(site).op, 'ldnull', `${site.ref}: with a null killer`)
    cited.add(site.ref)
  }
  // the hero-range spell hit: 0.99 × currHp, at most currHp − 1, handed to by::bah (the by/bx coroutine)
  const { cap } = killRules.noKiller.il
  assert.equal(numericOperand(refOf(cap.factor).row), 0.99, 'the spell hit is 0.99 × currHp')
  const compare = refOf(cap.compare)
  assert.ok(calls(compare.row, 'BreakInfinity.BigDouble::cge') && loads(compare.rows[compare.i - 1], 'by::currHp'), 'hit >= currHp is checked')
  const minusOne = compare.rows.slice(compare.i + 1, compare.i + 7)
  assert.ok(/^brfalse/.test(minusOne[0].op) && minusOne.some((row) => intOperand(row) === 1) && minusOne.some((row) => calls(row, 'BreakInfinity.BigDouble::cfs')), 'then the hit is currHp − 1')
  assert.ok(calls(refOf(cap.start).row, 'by::bah') && ilOf('by::bah').some((row) => row.op === 'newobj' && row.arg.includes('by/bx::.ctor')), 'by::bah starts by/bx')
  // every live by::zt call site is one of the cited ones
  const sites = fs.readFileSync(ZN_FILE, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'))
  const live = sites.filter(([, , , , state]) => state === 'live').map(([method, off]) => `${method} ${off}`)
  assert.ok(live.length >= 13, `${live.length} live by::zt sites`)
  for (const ref of live) assert.ok(cited.has(ref), `${ref}: a live by::zt call missing from killRules`)
  for (const ref of killRules.supportHeroes.il.zero) {
    const zero = refOf(ref)
    assert.ok(loads(zero.row, 'cp::targetSkillSupport') && calls(zero.rows[zero.i + 3], 'BreakInfinity.BigDouble::cfn') && intOperand(zero.rows[zero.i + 2]) === 0, `${ref}: support damage 0`)
  }
  const credit = refOf(killRules.expCredit.il.credit)
  assert.ok(calls(credit.row, 'cl::bmd') && credit.rows[credit.i - 2].op === 'ldarg.1', 'exp goes to the killer instance')
  const pool = refOf(killRules.expCredit.il.pool)
  assert.ok(pool.row.op === 'stfld' && fieldOf(pool.row) === 'cp::rankExp', 'cl::bmd adds to rankExp')
  assert.deepEqual(pool.rows.slice(0, 3).map((row) => (row.op === 'ldarg.0' ? 'this' : fieldOf(row))), ['this', 'cl::prefabHero', 'cl::heroData'], 'of the hero type (prefabHero), shared by its copies')
}
export function checkEnemy() {
  const { enemy } = readJson(WAVES_FILE)
  const names = fs.readFileSync(ENEMY_CLASS_FILE, 'utf8').match(/\b\w+(?=,|\s*\})/g)
  for (const term of enemy.walk) {
    if (!term.enemyClasses || term.term === 'normal') continue
    const { rows, i } = refOf(term.il.k)
    const guards = []
    for (let k = i - 1; k >= 0 && rows[k].op !== 'stloc.0'; k--) if (loads(rows[k], 'by::enemyClass')) guards.push(names[intOperand(rows[k + 1])])
    assert.deepEqual(guards.sort(), [...term.enemyClasses].sort(), `walk ${term.term}: classes`)
  }
  for (const term of enemy.leaks.livesLost.filter((t) => t.enemyClass !== undefined)) {
    const { rows, i } = refOf(term.il.k)
    const guard = rows.slice(i - 5, i).findLast((row) => loads(row, 'by::enemyClass'))
    const value = guard ? intOperand(rows[rows.indexOf(guard) + 1]) ?? 0 : null
    assert.equal(names[value], term.enemyClass, `leak ${term.term}: class`)
  }
  // cf::bbc: gameSpeedEffect by gameSpeedWithTempEffects, each step "speed <= limit: store k"
  for (const step of enemy.gameSpeedEffect.steps) {
    const k = refOf(step.il.k)
    assert.ok(k.rows[k.i + 1].op === 'stfld' && fieldOf(k.rows[k.i + 1]) === 'cf::gameSpeedEffect', `${step.term}: stored to cf.gameSpeedEffect`)
    if (step.atMost === null) continue
    const limit = refOf(step.il.limit)
    assert.ok(numericOperand(limit.row) === step.atMost && loads(limit.rows[limit.i - 1], 'cf::gameSpeedWithTempEffects') && /^bgt/.test(limit.rows[limit.i + 1].op), `${step.term}: up to ${step.atMost}`)
    assert.ok(limit.i < k.i && k.i - limit.i <= 4, `${step.term}: the limit guards the constant`)
  }
  // the targeting priorities: each branch names the instruction of its comparison, inside the block of
  // cl::bmg guarded by targetPriority == key (0: brtrue; 1, 2: ldc n bne; 3: what is left after 2)
  const priority = byTerm(enemy.targeting).priority
  const ble = ilOf('cl::bmg')
  const blocks = {}
  ble.forEach((row, k) => {
    if (!loads(row, 'cp::targetPriority')) return
    const zero = /^brtrue/.test(ble[k + 1].op)
    const branch = zero ? ble[k + 1] : ble[k + 2]
    blocks[zero ? 0 : intOperand(ble[k + 1])] = [ble.indexOf(branch) + 1, ble.findIndex((r) => r.off === branchTarget(branch))]
  })
  blocks[3] = [blocks[2][1], ble.length]
  for (const [key, branch] of Object.entries(priority.priorities)) {
    assert.ok(priority.formula.includes(`${key}${key === '0' ? ' (default)' : ''} the ${branch.text.split(' (')[0]}`), `priority ${key} is in the formula`)
    checkSay(branch, `priority ${key}`)
    const { i, rows } = refOf(branch.il)
    assert.ok(rows === ble && i >= blocks[key][0] && i < blocks[key][1], `priority ${key}: ${branch.il} is in its branch of cl::ble`)
  }
  // lanes: one entry per map of src/data/map-data.json, same key and path count, Random.Range in cf::bbg
  const mapData = readJson(MAP_DATA).maps
  assert.deepEqual(enemy.lanes.paths.map((p) => [p.onMapNum, p.key, p.paths]), mapData.map((m, i) => [i, m.key, m.paths.length]), 'lanes match map-data.json')
  const bax = ilOf('cf::bbg')
  for (const { onMapNum, paths, il } of enemy.lanes.paths) {
    if (paths === 1) continue
    const { rows, i } = refOf(il)
    assert.ok(calls(rows[i], 'UnityEngine.Random::Range') && intOperand(rows[i - 1]) === paths && intOperand(rows[i - 2]) === 0, `map ${onMapNum}: one of ${paths} paths`)
    assert.ok(rows === bax, `map ${onMapNum}: in cf::bax`)
  }
}

// Methods without call sites: started by the engine (unity-message, ui-handler), by name (invoke) or as a
// coroutine body created by `via`.
export function checkLiveMethods(cited) {
  const live = callersMap()
  for (const method of cited) {
    const entry = live.get(method)
    assert.ok(entry, `${method}: listed in probes/callers.txt`)
    if (entry.kind === 'invoke') {
      assert.ok(live.get(entry.via)?.callers > 0, `${method}: invoked by ${entry.via}, which has callers`)
      assert.ok(ilOf(entry.via).some((row) => row.op === 'ldstr' && row.arg === `"${method.split('::')[1]}"`), `${entry.via} names ${method}`)
      continue
    }
    if (entry.kind === 'coroutine') {
      assert.ok(live.get(entry.via)?.callers > 0, `${method}: created by ${entry.via}, which has callers`)
      assert.ok(ilOf(entry.via).some((row) => row.op === 'newobj' && row.arg.includes(`${typeOf(method)}::.ctor`)), `${entry.via} creates ${typeOf(method)}`)
      continue
    }
    assert.ok(entry.callers > 0 || ['unity-message', 'ui-handler'].includes(entry.kind), `${method}: ${entry.callers} callers`)
  }
}

// The overkill guard of cl::bml: the HeroId set of cl::bmn, by::zp on the branch where cl::bmn is false,
// the mark skips, the futureHp stores of its lifecycle, the wind-up floor of cl::bkv and the aura timer.
export function checkTargetingGuard() {
  const { enemy } = readJson(WAVES_FILE)
  const targeting = byTerm(enemy.targeting)
  const heroNames = fs.readFileSync(ENEMY_CLASS_FILE.replace('EnemyClass.cs', 'HeroId.cs'), 'utf8').match(/\b\w+(?=,|\s*\})/g)
  // cl::bmn: every HeroId constant compared with cl.heroId, and the table's heroes cite their own
  const bll = ilOf('cl::bmn')
  const listed = bll.flatMap((row, k) => (loads(row, 'cl::heroId') && intOperand(bll[k + 1]) !== null ? [heroNames[intOperand(bll[k + 1])]] : []))
  const { skillReady, overkillGuard, eligible } = targeting
  assert.deepEqual(skillReady.heroes.map((entry) => entry.hero).sort(), [...listed].sort(), 'skillReady heroes: the HeroId constants of cl::bmn')
  for (const { hero, il } of skillReady.heroes) {
    const { rows, i, row } = refOf(il)
    assert.ok(heroNames[intOperand(row)] === hero && loads(rows[i - 1], 'cl::heroId'), `skillReady: ${il} is HeroId.${hero}`)
  }
  // cl::bml: cl::bmn, then the branch taken when it is false lands on the by::zp call
  const ready = refOf(skillReady.il.call)
  assert.ok(calls(ready.row, 'cl::bmn') && /^brfalse/.test(ready.rows[ready.i + 1].op), 'cl::bml calls cl::bmn and branches when it is false')
  assert.equal(branchTarget(ready.rows[ready.i + 1]), refOf(overkillGuard.il.call).rows[refOf(overkillGuard.il.call).i - 1].off, 'the false branch loads the enemy for by::zp')
  assert.ok(calls(refOf(overkillGuard.il.call).row, 'by::zp') && /^brtrue/.test(refOf(overkillGuard.il.branch).row.op), 'by::zp gates the target')
  for (const ref of [eligible.il.markSkip, eligible.il.supportMark]) assert.ok(calls(refOf(ref).row, 'cl::bmm'), `${ref} calls cl::blk`)
  const support = refOf(eligible.il.supportMark)
  assert.ok(support.rows.slice(support.i - 6, support.i).some((row) => loads(row, 'cp::targetSkillSupport')), 'the support mark skip is guarded by targetSkillSupport')
  // futureHp: stored at the spawn, the attack, the hit and every frame
  const lifecycle = byTerm(enemy.futureHp)
  const stores = (ref) => refOf(ref).row.op === 'stfld' && fieldOf(refOf(ref).row) === 'by::futureHp'
  assert.ok(stores(lifecycle.futureHpSpawn.il.op), 'futureHp is set at the spawn')
  for (const id of ['futureHpFire', 'futureHpHit', 'futureHpFrame']) assert.ok(stores(lifecycle[id].il.site), `${id}: stores futureHp`)
  assert.ok(stores(lifecycle.futureHpReset.says.find((say) => say.op === 'stfld').il), 'futureHpReset: stores futureHp')
  assert.ok(fieldOf(refOf(lifecycle.futureHpReset.il.op).row) === 'by::hde', 'futureHpReset: the timer is by.hde')
  // cl::bkv: hev starts from 1 and takes attSpeed only above 1
  const { floor } = byTerm(enemy.projectile).windUp
  const start = refOf(floor.start)
  assert.ok(numericOperand(start.row) === floor.value && /^stloc/.test(start.rows[start.i + 1].op), 'windUp floor: the start value')
  const compare = refOf(floor.il)
  assert.ok(numericOperand(compare.row) === floor.value && loads(compare.rows[compare.i - 1], 'cl::attSpeed') && /^ble/.test(compare.rows[compare.i + 1].op), 'windUp floor: attSpeed > floor')
  // by::Update: the aura timer (real seconds) is compared with 0.1 alone (v17.02: 0.2 × gameSpeedEffect), reset and followed by by::bag
  const aura = byTerm(enemy.auras).auraRefresh
  const k = refOf(aura.il.k)
  assert.ok(numericOperand(k.row) === aura.value && loads(k.rows[k.i - 1], 'by::hdf') && /^blt/.test(k.rows[k.i + 1].op), 'auraRefresh: timer < 0.1')
  assert.ok(!k.rows.slice(k.i - 6, k.i + 3).some((row) => loads(row, 'cf::gameSpeedEffect')), 'auraRefresh: no gameSpeedEffect factor')
  assert.ok(fieldOf(refOf(aura.il.op).row) === 'by::hdf', 'auraRefresh: the timer is by.hdf')
}
