// Checks of goals-account-*.json (every save-field read of the goal methods) and goals-maps.json (map
// perks, Astral groups, placement bonuses). The table checks need no game files; the IL checks re-read the
// local dumps with the same classifier the tables were written with.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { ACCOUNT_OPS, ASTRAL_MODES, accountReads, calls, fieldOf, intOperand, loads, perkShape } from './goals-il.mjs'
import {
  ACCOUNT_FILES, ACCOUNT_FIXTURE, ACCOUNT_GOALS, ASTRAL_FILE, CELLS_FILE, IL_REF, INPUTS_FILE, MAPS_FILE, MAP_DATA, READERS_FILE, UPGRADE_MODEL, byTerm, callersMap,
  checkTerm, ilOf, isFiniteNumber, near, readJson, refOf,
} from './goals-model.mjs'

const MAP_GUARD = /^(onMapNum|map\dPerks_equipped|map\dSlots_equipped)$/
const VALUE_KEYS = ['k', 'index', 'scale', 'base', 'size', 'step', 'factor', 'enum']
const NO_CONSTANT = ['mulField', 'automation', 'wavePerk', 'gate', 'scaledLinear']
export const accountTables = () => ACCOUNT_GOALS.map((goal, i) => ({ goal, table: readJson(ACCOUNT_FILES[i]) }))
export const accountEntries = () => accountTables().flatMap(({ table }) => table.entries)
const methodOf = (ref) => ref.split(' IL_')[0]
const ilRefs = (entry) => Object.values(entry.il).flat()

// "effect M IL_x k IL_y[,IL_z]" of an upgrade-model entry (or of its perLevelBonus).
function upgradeEffect(evidence) {
  const match = /effect (\S+::\S+) IL_([0-9A-F]{4})(?: k IL_([0-9A-F]{4})(?:,IL_([0-9A-F]{4}))?)?/.exec(evidence ?? '')
  return match && { method: match[1], read: `${match[1]} IL_${match[2]}`, k: match[3] && `${match[1]} IL_${match[3]}`, k2: match[4] && `${match[1]} IL_${match[4]}` }
}

export function checkAccountTables() {
  const upgrades = readJson(UPGRADE_MODEL).upgrades
  const ids = new Set()
  const linked = new Set()
  for (const { goal, table } of accountTables()) {
    assert.deepEqual(table.ops, ACCOUNT_OPS, `${goal}: ops`)
    assert.ok(table.notes.length > 0 && Object.keys(table.methods).length > 0, `${goal}: notes and methods`)
    for (const entry of table.entries) {
      const at = `${goal} ${entry.id}`
      assert.ok(!ids.has(entry.id), `${at}: unique id`)
      ids.add(entry.id)
      assert.equal(entry.goal, goal, `${at}: goal`)
      assert.ok(table.methods[entry.method], `${at}: method listed`)
      assert.ok(ACCOUNT_OPS[entry.op], `${at}: op ${entry.op}`)
      assert.ok(entry.id.startsWith(`${entry.method}:${entry.field}`), `${at}: id`)
      for (const ref of ilRefs(entry)) assert.ok(IL_REF.test(ref) && methodOf(ref) === entry.method, `${at}: il ${ref}`)
      assert.equal(entry.evidence, `${entry.method} ${[...new Set(ilRefs(entry).map((r) => r.split(' ')[1]))].join(' ')}`, `${at}: evidence`)
      // every constant names its instruction; an upgrade term takes k from upgrade-model.json instead
      // (addLinear adds the level itself when there is no constant: k = 1 without il.k)
      for (const key of VALUE_KEYS.filter((k) => k in entry)) {
        const implicit = key === 'k' && entry.op === 'addLinear' && entry.k === 1 && !entry.il.k
        assert.ok(isFiniteNumber(entry[key]) && (entry.il[key] || implicit), `${at}: ${key} and il.${key}`)
      }
      if (entry.op === 'astralGroup') assert.ok(ASTRAL_MODES[entry.mode], `${at}: mode ${entry.mode}`)
      if (!entry.upgrade) {
        if (!NO_CONSTANT.includes(entry.op)) assert.ok(isFiniteNumber(entry.k), `${at}: k`)
        continue
      }
      assert.ok(!('k' in entry), `${at}: k comes from ${entry.upgrade}`)
      const upgrade = upgrades.find((u) => u.id === entry.upgrade)
      assert.ok(upgrade, `${at}: upgrade ${entry.upgrade}`)
      const part = entry.upgradePart === 'perLevelBonus' ? upgrade.perLevelBonus : upgrade
      assert.equal(part.saveField, entry.field, `${at}: the field of ${entry.upgrade}`)
      const effect = upgradeEffect(part.evidence)
      assert.ok([entry.il.read, ...(entry.il.also ?? [])].includes(effect.read), `${at}: the read of ${entry.upgrade}`)
      // scaledLinear: its c is the base of the scaleFactor term of the same upgrade (checked on the IL)
      if (effect.k && entry.op !== 'scaledLinear') assert.equal(effect.k, entry.il.k, `${at}: the k of ${entry.upgrade}`)
      if (effect.k2) assert.equal(effect.k2, entry.il.scale, `${at}: the scale of ${entry.upgrade}`)
      if (entry.op === 'scaleFactor') assert.equal(upgradeEffect(upgrade.evidence).k, entry.il.base, `${at}: the base is the k of ${entry.upgrade}`)
      linked.add(`${entry.upgrade}${entry.upgradePart ? `.${entry.upgradePart}` : ''}`)
    }
  }
  assert.ok(ids.size >= 380, `${ids.size} account terms`)
  // every upgrade whose effect is one of these methods is linked (and its per-level bonus)
  const methods = new Set(accountEntries().map((e) => e.method))
  for (const upgrade of upgrades) {
    if (methods.has(upgradeEffect(upgrade.evidence)?.method)) assert.ok(linked.has(upgrade.id), `${upgrade.id}: no account entry`)
    if (upgrade.perLevelBonus && methods.has(upgradeEffect(upgrade.perLevelBonus.evidence)?.method)) assert.ok(linked.has(`${upgrade.id}.perLevelBonus`), `${upgrade.id}: no perLevelBonus entry`)
  }
}

// The scan of the save reads (tests/fixtures/goals-account-reads.json) is covered: every read is an entry
// or a further load of one, except the map guards (goals-maps.json).
export function checkAccountCoverage() {
  const fixture = readJson(ACCOUNT_FIXTURE)
  const entries = accountEntries()
  assert.deepEqual(Object.keys(fixture.methods).sort(), [...new Set(entries.map((e) => e.method))].sort(), 'the fixture scans the goal methods')
  const covered = new Set(entries.flatMap((e) => [e.il.read, ...(e.il.also ?? [])]))
  let reads = 0
  for (const [method, list] of Object.entries(fixture.methods)) {
    for (const item of list) {
      const [field, off] = item.split(' ')
      reads++
      if (MAP_GUARD.test(field)) continue
      assert.ok(covered.has(`${method} ${off}`), `${method} ${item}: a save read without an account entry`)
    }
  }
  for (const entry of entries) assert.ok(fixture.methods[entry.method].includes(`${entry.field} ${entry.il.read.split(' ')[1]}`), `${entry.id}: read in the fixture`)
  assert.ok(reads >= 600, `${reads} reads`)
}

// Each method re-read: the fixture is a fresh scan, and the classifier gives the same entries (field, op,
// constants and their instructions); upgrade terms match upgrade-model.json's per-level values.
export function checkAccountIl() {
  const fixture = readJson(ACCOUNT_FIXTURE)
  const upgrades = readJson(UPGRADE_MODEL).upgrades
  const byMethod = new Map()
  for (const entry of accountEntries()) byMethod.set(entry.method, [...(byMethod.get(entry.method) ?? []), entry])
  let count = 0
  for (const [method, entries] of byMethod) {
    const rows = ilOf(method)
    const scan = rows.filter((r) => /^ld(s)?fld$/.test(r.op) && /^bt::/.test(fieldOf(r)) && !/::Instance$/.test(r.arg)).map((r) => `${fieldOf(r).slice(4)} IL_${r.off}`)
    assert.deepEqual(fixture.methods[method], scan, `${method}: the fixture is the scan of its IL`)
    const reads = accountReads(rows)
    assert.equal(entries.length, reads.length, `${method}: one entry per read`)
    reads.forEach((read, n) => {
      const entry = entries[n]
      const at = `${entry.id}`
      const ref = (i) => (i === null || i === undefined ? undefined : `${method} IL_${rows[i].off}`)
      assert.equal(entry.field, read.field, `${at}: field`)
      assert.equal(entry.op, read.op, `${at}: op from the IL`)
      assert.equal(entry.il.read, ref(read.row), `${at}: read`)
      assert.deepEqual(entry.il.also ?? [], read.alsoRows.map(ref), `${at}: further loads`)
      for (const [key, row] of [['k', 'kRow'], ['index', 'indexRow'], ['scale', 'scaleRow'], ['base', 'baseRow'], ['size', 'sizeRow'], ['use', 'useRow'], ['step', 'stepRow'], ['factor', 'factorRow'], ['enum', 'enumRow']]) {
        assert.equal(entry.il[key], ref(read[row]), `${at}: il.${key}`)
      }
      for (const key of [...VALUE_KEYS, 'mode', 'uses']) {
        if (read[key] === undefined) { assert.ok(!(key in entry), `${at}: no ${key}`); continue }
        const fromUpgrade = entry.upgrade && (key === 'k' || (['base', 'scale'].includes(key) && ['scaleFactor', 'triangularMul'].includes(entry.op)))
        if (!fromUpgrade) assert.ok(entry[key] === read[key] || near(entry[key], read[key]), `${at}: ${key} ${entry[key]} is ${read[key]} in the IL`)
      }
      if (entry.upgrade) {
        const upgrade = upgrades.find((u) => u.id === entry.upgrade)
        if (entry.op === 'mulLinear') assert.ok(near(read.k, upgrade.perLevel), `${at}: k ${read.k} is perLevel of ${upgrade.id}`)
        if (entry.op === 'scaleFactor') assert.ok(near(read.k, upgrade.perLevelBonus.perLevel) && near(read.base, upgrade.perLevel), `${at}: perLevel and perLevelBonus of ${upgrade.id}`)
        if (entry.op === 'triangularMul') assert.ok(near(read.k * read.scale, upgrade.perLevel), `${at}: k × scale is perLevel of ${upgrade.id}`)
        if (entry.op === 'scaledLinear') assert.equal(entries[n - 1].upgrade, entry.upgrade, `${at}: c is the scaleFactor before it`)
      }
      count++
    })
  }
  assert.ok(count >= 380, `${count} account terms re-read`)
}

// ---- goals-maps.json ----

// How each shape reads in the effect text of a perk row and of a placement bonus.
const PERK_TEXT = { mulPct: /x\(1\+v\/100\)/, mulReducePct: /x\(1-v\/100\)/, addPct: /\+= v\/100/, add: /\+= v(?!\/)/, pct: /v\/100/, chance: /p=v\/100/ }
const SLOT_TEXT = { mulPct: /× \(1 \+ v\/100\)/, mulReducePct: /× \(1 − v\/100\)/, addPct: /\+ v\/100/, add: /\+ v(?!\/)/ }
const GOALS = ['damage', 'gold', 'energy', 'exp', 'other']

export function checkMapTables() {
  const { mapPerks, placementBonuses } = readJson(MAPS_FILE)
  const entries = accountEntries()
  // the goal of each goal method: the account tables, then goals-inputs.json (damage, gold, energy, exp)
  const inputs = Object.entries(readJson(INPUTS_FILE).methods).filter(([, m]) => GOALS.includes(m.goal)).map(([method, m]) => [method, m.goal])
  const goalOf = new Map([...inputs, ...entries.map((e) => [e.method, e.goal])])
  // the maps are those of src/data/map-data.json, in its order
  assert.deepEqual(mapPerks.maps.map((m) => [m.onMapNum, m.key, m.name, m.prefix]), readJson(MAP_DATA).maps.map((m) => [m.index, m.key, m.nameEn, `map${m.index + 1}`]), 'maps')
  // ep::bsu: no mapPerkBonus for map4_bossRushSkip (29) and the map7 groups (48 to 54)
  const noBonus = [29, 48, 49, 50, 51, 52, 53, 54]
  for (const perk of mapPerks.perks) {
    const map = mapPerks.maps.find((m) => m.onMapNum === perk.onMapNum)
    assert.ok(perk.perk.startsWith(`${map.prefix}_`), `${perk.perk}: on map ${map.key}`)
    assert.equal(perk.scope, 'account', `${perk.perk}: an account level`)
    const { baseAmt: b, statAmt: s } = perk.cell
    assert.equal(perk.valueAtLevel, noBonus.includes(perk.enumIndex) ? `${b} + ${s} × L (no mapPerkBonus)` : `round((${b} + ${s} × L) × mapPerkBonus)`, `${perk.perk}: value`)
    assert.equal(perk.levelField, `${map.prefix}Perks_${perk.perk.slice(map.prefix.length + 1)}`, `${perk.perk}: level field`)
    assert.ok(perk.goals.length > 0 && perk.goals.every((g) => GOALS.includes(g)) && perk.effect.length > 5, `${perk.perk}: goals and effect`)
    const { baseAmt, statAmt, maxLevel } = perk.cell
    assert.deepEqual(perk.range, [Math.floor(baseAmt + 0.5), Math.floor(baseAmt + statAmt * maxLevel + 0.5)], `${perk.perk}: range`)
    if (perk.onMapNum < 6) assert.ok(perk.readers.length > 0 && perk.readers.every((r) => IL_REF.test(r)), `${perk.perk}: readers`)
    assert.equal(perk.shapes.length, perk.readers.length, `${perk.perk}: one shape per reader`)
    perk.shapes.forEach((shape) => {
      assert.ok(mapPerks.shapes[shape], `${perk.perk}: shape ${shape}`)
      assert.match(perk.effect, PERK_TEXT[shape], `${perk.perk}: the effect states ${shape}`)
    })
    // a reader that is an account goal method serves that goal
    for (const reader of perk.readers) {
      const goal = goalOf.get(methodOf(reader))
      if (goal && goal !== 'other') assert.ok(perk.goals.includes(goal), `${perk.perk}: read by ${methodOf(reader)}, a ${goal} method`)
    }
  }
  const { astral } = mapPerks
  assert.deepEqual(astral.modes, ASTRAL_MODES, 'Astral modes')
  assert.deepEqual(astral.groups.map((g) => g.enumValue), [0, 1, 2, 3, 4, 5, 6])
  for (const group of astral.groups) {
    const perk = mapPerks.perks.find((p) => p.levelField === group.levelField)
    assert.ok(perk && perk.effect.includes(`groups[${group.group}]`) && perk.goals.join() === group.goals.join(), `${group.group}: its perk row`)
    assert.ok(group.bonuses.length === 5 || group.bonuses.length === 6, `${group.group}: bonuses`)
    for (const bonus of group.bonuses) {
      const at = `${group.group} ${bonus.method}`
      assert.ok(ASTRAL_MODES[bonus.mode] && isFiniteNumber(bonus.size) && bonus.k === 0.1, `${at}: mode, size, k`)
      for (const ref of Object.values(bonus.il)) assert.ok(IL_REF.test(ref) && methodOf(ref) === bonus.method, `${at}: il ${ref}`)
      const entry = entries.find((e) => e.method === bonus.method && e.field === group.levelField)
      assert.equal(bonus.entry, entry?.id, `${at}: the account entry`)
      if (!entry) continue
      assert.deepEqual([entry.op, entry.mode, entry.size, entry.k, entry.il], ['astralGroup', bonus.mode, bonus.size, bonus.k, bonus.il], `${at}: same as ${entry.id}`)
      if (entry.goal !== 'other') assert.ok(group.goals.includes(entry.goal), `${at}: serves ${entry.goal}`)
    }
    assert.equal(group.penalty.status, 'verified', `${group.group}: penalty`)
  }
  for (const bonus of placementBonuses.bonuses) {
    assert.equal(bonus.scope, 'personal', `${bonus.bonus}: the hero on the slot`)
    assert.match(bonus.reader, IL_REF, `${bonus.bonus}: reader`)
    assert.equal(bonus.valuePct, `${bonus.cell.statAmt} × level (max ${bonus.cell.statAmt * bonus.cell.maxLevel})`, `${bonus.bonus}: valuePct`)
    assert.ok(mapPerks.shapes[bonus.shape] && SLOT_TEXT[bonus.shape], `${bonus.bonus}: shape ${bonus.shape}`)
    assert.match(bonus.effect, SLOT_TEXT[bonus.shape], `${bonus.bonus}: the effect states ${bonus.shape}`)
    assert.ok(bonus.goals.length > 0 && bonus.goals.every((g) => GOALS.includes(g)), `${bonus.bonus}: goals`)
    const goal = goalOf.get(methodOf(bonus.reader))
    if (goal && goal !== 'other') assert.ok(bonus.goals.includes(goal), `${bonus.bonus}: read by a ${goal} method`)
  }
}

// rows that compare bt.onMapNum with the map (map 0: onMapNum followed by brtrue)
const onMap = (rows, map) => rows.some((row, k) => loads(row, 'bt::onMapNum') && (intOperand(rows[k + 1]) === map || (map === 0 && /^brtrue/.test(rows[k + 1]?.op ?? ''))))
const tsv = (file) => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'))
const groupCompare = (rows, i, enumValue) => loads(rows[i], 'hu::astralMapPerks') && (intOperand(rows[i + 1]) === enumValue || (enumValue === 0 && /^brtrue/.test(rows[i + 1].op)))

// The obfuscated class names of the cell trees change with every build, so the two map trees are the ones
// whose cells carry a perk or a mapPlacementBonus; their class is the one the level read is stored on.
function cellTrees(trees) {
  const all = Object.values(trees)
  return { perkTree: all.find((tree) => tree.cells.some((cell) => 'perk' in cell)), slotTree: all.find((tree) => tree.cells.some((cell) => 'mapPlacementBonus' in cell)) }
}
// The classes of the map perk panel and the stats panel, which only show a perk level (probes/astral-readers.txt
// kind display). Obfuscated names of the reviewed build (v17.1: ep the perk cells and their level read, gm the stats panel): update with the build.
const DISPLAY_PANELS = /^(ep|gm)::/

export function checkMapIl() {
  const { mapPerks, placementBonuses } = readJson(MAPS_FILE)
  const cells = readJson(CELLS_FILE).trees
  const { perkTree, slotTree } = cellTrees(cells)
  const cited = new Set()
  for (const perk of mapPerks.perks) {
    perk.readers.forEach((ref, n) => {
      const { rows, i } = refOf(ref)
      assert.ok(calls(rows[i], 'ci::bjn') && intOperand(rows[i - 1]) === perk.enumIndex, `${perk.perk}: ${ref} reads it`)
      const before = rows.slice(Math.max(0, i - 40), i)
      assert.ok(before.some((row) => loads(row, `bt::${mapPerks.maps[perk.onMapNum].prefix}Perks_equipped`)), `${perk.perk}: only when equipped`)
      assert.ok(onMap(before, perk.onMapNum), `${perk.perk}: only on map ${perk.onMapNum}`)
      assert.equal(perkShape(rows, i), perk.shapes[n], `${perk.perk}: ${ref} arithmetic`)
      cited.add(ref)
    })
    const level = refOf(perk.levelIl)
    assert.ok(loads(level.row, `bt::${perk.levelField}`) && fieldOf(level.rows[level.i + 1]) === `${perkTree.class}::currLevel`, `${perk.perk}: level field`)
    const cell = perkTree.cells.find((c) => c.perk === perk.enumIndex)
    assert.deepEqual([cell.baseAmt, cell.statAmt, cell.maxLevel, Boolean(cell.isDefaultPerk)], [perk.cell.baseAmt, perk.cell.statAmt, perk.cell.maxLevel, perk.defaultEquipped], `${perk.perk}: cell`)
  }
  for (const bonus of placementBonuses.bonuses) {
    const { rows, i } = refOf(bonus.reader)
    const enumAt = rows.slice(i - 6, i).findLast((row) => intOperand(row) !== null)
    assert.ok(calls(rows[i], 'ci::bjo') && intOperand(enumAt) === bonus.enumIndex, `${bonus.bonus}: ${bonus.reader}`)
    assert.equal(perkShape(rows, i), bonus.shape, `${bonus.bonus}: ${bonus.reader} arithmetic`)
    cited.add(bonus.reader)
    const cell = slotTree.cells.find((c) => c.mapPlacementBonus === bonus.enumIndex)
    assert.deepEqual([cell.statAmt, cell.maxLevel, cell.waveReq], [bonus.cell.statAmt, bonus.cell.maxLevel, bonus.cell.waveReq], `${bonus.bonus}: cell`)
  }
  // the other way round: every ci::bjn / ci::bjo call of a live method is cited (map7: the Astral groups)
  const live = callersMap()
  for (const [method, callee, off, member] of tsv(READERS_FILE)) {
    if (!(live.get(method)?.callers > 0)) continue
    assert.ok(calls(refOf(`${method} ${off}`).row, callee), `${method} ${off} calls ${callee}`)
    if (callee === 'ci::bjn' && member.startsWith('map7')) continue
    assert.ok(cited.has(`${method} ${off}`), `${method} ${off}: a live reader of ${callee} missing from the model`)
  }
  for (const map of mapPerks.maps) {
    for (const term of map.fixed) {
      const { rows, i } = refOf(term.il.k)
      assert.ok(onMap(rows.slice(i - 8, i), map.onMapNum), `${map.key}.${term.term}: only on map ${map.onMapNum}`)
    }
  }
  // Astral: the bonuses are every live read of the group level (astral-readers.txt), re-read with the
  // classifier; the group compares and the penalty sit behind hr.astralMapPerks == the group
  const readers = tsv(ASTRAL_FILE)
  for (const group of mapPerks.astral.groups) {
    const effect = readers.filter(([field, , , , kind]) => field === group.levelField && kind === 'effect').map(([, method, off]) => `${method} ${off}`)
    assert.deepEqual(group.bonuses.map((b) => b.il.read).sort(), effect.sort(), `${group.group}: every live reader`)
    for (const bonus of group.bonuses) {
      const rows = ilOf(bonus.method)
      const read = accountReads(rows).find((r) => r.field === group.levelField)
      const ref = (i) => `${bonus.method} IL_${rows[i].off}`
      assert.deepEqual([read.op, read.mode, read.size, read.k], ['astralGroup', bonus.mode, bonus.size, bonus.k], `${group.group} ${bonus.method}: shape from the IL`)
      assert.deepEqual([ref(read.row), ref(read.kRow), ref(read.sizeRow), ref(read.useRow)], [bonus.il.read, bonus.il.k, bonus.il.size, bonus.il.use], `${group.group} ${bonus.method}: instructions`)
      const guard = rows.slice(Math.max(0, read.row - 8), read.row)
      assert.ok(guard.some((row, k) => groupCompare(guard, k, group.enumValue)), `${group.group} ${bonus.method}: behind the group compare`)
    }
    for (const ref of group.il) {
      const { rows, i } = refOf(ref)
      assert.ok(groupCompare(rows, i, group.enumValue), `${group.group}: ${ref}`)
    }
    const { rows, i } = refOf(group.penalty.il.read)
    assert.ok(groupCompare(rows, i, group.enumValue), `${group.group}: the penalty is behind the group compare`)
    assert.ok(refOf(group.penalty.il.k).i - i <= 5, `${group.group}: the penalty constant follows the compare`)
  }
  for (const [field, method, , , kind] of readers) if (kind === 'display') assert.ok(DISPLAY_PANELS.test(method), `${field} ${method}: display only`)
  // ep::bsu returns false (no mapPerkBonus) for the perks it compares with; those rows say so
  const bru = ilOf('ep::bsu')
  const noBonus = bru.flatMap((row, k) => (loads(row, `${cellTrees(readJson(CELLS_FILE).trees).perkTree.class}::perk`) && /^bne/.test(bru[k + 2]?.op ?? '') ? [intOperand(bru[k + 1])] : []))
  assert.deepEqual(mapPerks.perks.filter((p) => p.valueAtLevel.includes('no mapPerkBonus')).map((p) => p.enumIndex).sort((a, b) => a - b), noBonus, 'ep::bsu')
  const active = refOf(mapPerks.astral.activeGroup.il)
  assert.ok(active.row.op === 'stfld' && fieldOf(active.row) === 'hu::astralMapPerks', 'the group comes from Remote Config')
  assert.ok(active.rows.slice(active.i - 4, active.i).some((row) => row.arg === '"Map7PerksGroup"'), 'key Map7PerksGroup')
  const gate = refOf(byTerm(placementBonuses.rules).waveGate.il.k)
  assert.ok(gate.rows.slice(gate.i - 3, gate.i).some((row) => loads(row, 'bt::statHighestWave')) && /^bge/.test(gate.rows[gate.i + 1].op), 'below 25000 the bonus is 0')
  for (const term of placementBonuses.rules) checkTerm(term, `placement ${term.term}`)
}
