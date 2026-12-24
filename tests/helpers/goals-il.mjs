// IL helpers for the goals tables (pipeline/team-model/goals*.json): reading GameIl dump-il files,
// instruction operands, and the shape of each save-field read in a goal method (the account terms).
import fs from 'node:fs'
import path from 'node:path'

export const METHOD = String.raw`[\w.]+(?:/[\w.]+)?::[\w.]+`
export const ilFileName = (method) => `${method.replaceAll('/', '_').replace('::', '__')}.il.txt`

export function parseIl(text) {
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    if (match) rows.push({ off: match[1], op: match[2], arg: match[3] ?? '' })
  }
  return rows
}
export const readIlRows = (dir, method) => parseIl(fs.readFileSync(path.join(dir, ilFileName(method)), 'utf8'))

export function intOperand(row) {
  const short = /^ldc\.i4\.(m?\d)$/.exec(row?.op ?? '')
  if (short) return short[1] === 'm1' ? -1 : Number(short[1])
  return row && /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : null
}
export const numericOperand = (row) => (row?.op === 'ldc.r4' || row?.op === 'ldc.r8' ? Number(row.arg) : intOperand(row))
export const fieldOf = (row) => row.arg.split(' ').at(-1)
export const loads = (row, field) => /^ld(s)?fld$/.test(row?.op ?? '') && fieldOf(row) === field
export const calls = (row, method) => /^call/.test(row?.op ?? '') && row.arg.includes(`${method}(`)
export const branchTarget = (row) => /IL_([0-9A-F]{4})/.exec(row?.arg ?? '')?.[1]

// ---- account terms: every read of a save field (bt::) in a goal method, with its shape ----

// Rows that only move values (the singleton, Obscured conversions, conv) are left out of a statement.
const isNoise = (row) => (/^ld(s)?fld$/.test(row.op) && /::Instance$/.test(row.arg)) || /ObscuredTypes\.Obscured\w+::op_Implicit/.test(row.arg) || /^conv\./.test(row.op) || row.op === 'nop'
const ends = (row) => /^(st(loc|fld)|ret$|br|beq|bne|ble|bge|blt|bgt)/.test(row.op)

// A statement: the row indexes from one store, return or branch to the next, without the noise rows.
export function statements(rows) {
  const list = []
  let cur = []
  rows.forEach((row, i) => {
    if (!isNoise(row)) cur.push(i)
    if (ends(row)) { list.push(cur); cur = [] }
  })
  if (cur.length) list.push(cur)
  return list
}

// The token of a row: $field (a save field), =Type::field (another field), #value, acc (a local or an
// argument), call:Type::method, store, or the opcode without .s / .un.
export function token(row) {
  if (/^ld(s)?fld$/.test(row.op)) {
    const field = fieldOf(row)
    return field.startsWith('bt::') ? `$${field.slice(4)}` : `=${field}`
  }
  if (/^ldc\./.test(row.op)) return `#${numericOperand(row)}`
  if (/^ld(loc|arg)/.test(row.op)) return 'acc'
  if (/^call/.test(row.op)) return `call:${/(\S+::\w+)\(/.exec(row.arg)?.[1] ?? row.arg}`
  if (/^st(loc|fld)/.test(row.op) || row.op === 'ret') return 'store'
  return row.op.replace(/\.s$/, '').replace(/\.un$/, '')
}
// CDX keeps the v17.02 name of this call (BigDouble::cdx); in v17.1 the float32-to-BigDouble call is BigDouble::cfp.
const CDX = 'call:BreakInfinity.BigDouble::cfp'
const CEB = 'call:BreakInfinity.BigDouble::cft'
const ITEM = 'call:System.Collections.Generic.List`1<System.Boolean>::get_Item'
const isMul = (t) => t === 'mul' || t === CEB
const EXCLUDED = /^bt::(onMapNum|map\dPerks_equipped|map\dSlots_equipped)$/

// The ops of the account terms, with what the constant k means in each.
export const ACCOUNT_OPS = {
  mulLinear: 'the running value × (1 + k × L)',
  mulReduceLinear: 'the running value × (1 − k × L)',
  addLinear: 'the running value + k × L (k = 1 without a constant)',
  addRounded: 'the running value + round(k × L) (ci::bby)',
  baseLinear: 'a factor base + k × L kept for the next term (base is the constant before k)',
  scaleFactor: 'a per-level constant c × (1 + k × L) kept for the next term (upgrade-model perLevelBonus)',
  scaledLinear: 'the running value × (1 + c × L) or + c × L, c from the term before',
  mulField: 'the running value × L (a stored multiplier); L = 0, a field with no stored value as in a neutral account, counts as 1',
  mulStep: 'the running value × (1 + k × floor(L / step))',
  astralGroup: 'P = mapPerkBonus × (1 + k × L) × ci::bfv(); the next statement applies size × P as its mode says (astralModes)',
  flagPurchase: 'the running value × ci::bjr(k) when the purchase flag is set',
  flagMul: 'the running value × k when the flag is set',
  flagAdd: 'the running value + k when the flag is set',
  triangularMul: 'the running value × scale × k × L(L + 1) / 2 when L > 0',
  triangularAdd: 'the running value + k × L(L + 1) / 2 when L > 0',
  threshold: 'a branch on L > k (spell tiers)',
  automation: 'with automation on, the running value × cf.autoIdle… (cf::bba)',
  automationAmount: 'cf.autoIdle…Amount += k × L × ci::bje(enum)',
  automationStep: 'n = L / k; super amount += 0.01 × n × ci::bje(enum) × factor, super chance += n × ci::bje(enum)',
  gate: 'a flag that guards a block (no constant of its own)',
  wavePerk: 'a wave perk card of the run (cf.wavePerkEffect)',
}

// How an Astral group level is used: the statement after it that reads cf.mapPerkBonus and calls ci::bfv.
// The statement is "[running value] [1] P-part size tail"; the tokens around the size give the mode.
export const ASTRAL_MODES = {
  addRounded: 'the running value + round(size × P)',
  add: 'the running value + size × P',
  mul1p: 'the running value × (1 + size × P)',
  mul1m: 'the running value × (1 − size × P)',
  mul1pRounded: 'round(the running value × (1 + size × P))',
  factor1p: 'a factor 1 + size × P kept for a later product',
}
const ASTRAL_TAILS = [
  ['addRounded', /^acc #(\S+) =cf::mapPerkBonus mul acc mul call:ci::bfv mul call:ci::bby add store$/],
  ['addRounded', /^acc =cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul call:ci::bby add store$/],
  ['add', /^acc =cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul add store$/],
  ['mul1p', /^acc #1 (?:acc )?=cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul add (?:mul|call:BreakInfinity\.BigDouble::cfp call:BreakInfinity\.BigDouble::cft) store$/],
  ['mul1m', /^acc #1 =cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul sub mul store$/],
  ['mul1pRounded', /^acc (?:conv\.r4 )?#1 =cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul add mul call:ci::bby store$/],
  ['factor1p', /^#1 =cf::mapPerkBonus acc mul call:ci::bfv mul #(\S+) mul add store$/],
]
function astralUse(rows, stmts, s) {
  for (let x = s + 1; x < Math.min(stmts.length, s + 3); x++) {
    const U = stmts[x].map((r) => token(rows[r]))
    if (!U.includes('=cf::mapPerkBonus') || !U.includes('call:ci::bfv')) continue
    const line = U.join(' ')
    for (const [mode, re] of ASTRAL_TAILS) {
      const m = re.exec(line)
      if (!m) continue
      const i = U.indexOf(`#${m[1]}`, mode === 'addRounded' && U[1] !== '=cf::mapPerkBonus' ? 1 : U.indexOf('call:ci::bfv'))
      return { mode, size: Number(m[1]), sizeRow: stmts[x][i], useRow: stmts[x][U.indexOf('call:ci::bfv')] }
    }
    return { mode: 'unknown' }
  }
  return { mode: 'unknown' }
}

// The shape of the read at rows[i] (statement s of stmts): {op, k, kRow, …extra constants and their rows}.
function shapeOf(rows, stmts, s, i) {
  const field = fieldOf(rows[i]).slice(4)
  const tokens = (k) => (stmts[k] ?? []).map((r) => token(rows[r]))
  const T = tokens(s)
  const j = stmts[s].indexOf(i)
  const after = T.slice(j + 1)
  const prev = T[j - 1]
  const rowAt = (k, idx) => stmts[k][idx]
  const num = (t) => Number(t.slice(1))
  const isConst = (t) => t?.startsWith('#')
  // a flag, or an entry of a flag list: the next statement applies the constant
  const indexed = isConst(after[0]) && after[1] === ITEM
  if (/^br(false|true)$/.test(T.at(-1)) && (after.length === 1 || (indexed && after.length === 3))) {
    const extra = indexed ? { index: num(after[0]), indexRow: rowAt(s, j + 1) } : {}
    const N = tokens(s + 1)
    if (N.some((t) => /^=cf::autoIdle/.test(t))) return { op: 'automation', uses: N.find((t) => /^=cf::autoIdle/.test(t)).slice(1), ...extra }
    const c = N.findIndex(isConst)
    if (N[0] === 'acc' && c === 1 && N[2] === '#0' && N[3] === 'call:ci::bjr' && N.slice(4).some(isMul)) return { op: 'flagPurchase', k: num(N[1]), kRow: rowAt(s + 1, 1), ...extra }
    if (N[0] === 'acc' && c === 1 && N.at(-1) === 'store') {
      const rest = N.slice(2, -1)
      const k = { k: num(N[1]), kRow: rowAt(s + 1, 1), ...extra }
      if (rest.length === 1 && rest[0] === 'add') return { op: 'flagAdd', ...k }
      if ((rest.length === 1 && rest[0] === 'mul') || (rest.length === 2 && rest[0] === CDX && rest[1] === CEB)) return { op: 'flagMul', ...k }
    }
    return { op: 'gate', ...extra }
  }
  // "L > n": a triangular term or a wave perk card (n = 0), or a spell tier
  if (isConst(after[0]) && /^ble/.test(after[1]) && after.length === 2) {
    if (num(after[0]) !== 0) return { op: 'threshold', k: num(after[0]), kRow: rowAt(s, j + 1) }
    const N = tokens(s + 1)
    if (N.includes('=cf::wavePerkEffect')) return { op: 'wavePerk' }
    if (N.join(' ') === `${N[0]} $${field} $${field} #1 add mul #2 div mul store` && isConst(N[0])) {
      const U = tokens(s + 2)
      const tri = { k: num(N[0]), kRow: rowAt(s + 1, 0) }
      if (U.join(' ') === 'acc acc add store') return { op: 'triangularAdd', ...tri }
      if (U[0] === 'acc' && U[1] === 'acc' && isConst(U[2]) && U[3] === 'mul' && U.slice(4).some(isMul)) return { op: 'triangularMul', ...tri, scale: num(U[2]), scaleRow: rowAt(s + 2, 2) }
    }
    return { op: 'custom' }
  }
  if (T.at(-1) !== 'store') return { op: 'custom' }
  // the automation amounts of cf::bba
  if (T.some((t) => /^=cf::autoIdle\w*Amount$/.test(t)) && isConst(prev) && isConst(after[0]) && after[1] === 'call:ci::bje') {
    return { op: 'automationAmount', k: num(prev), kRow: rowAt(s, j - 1), enum: num(after[0]), enumRow: rowAt(s, j + 1) }
  }
  if (after.join(' ') === '#3 div store') {
    const N = tokens(s + 2)
    const f = N.findIndex((t, x) => isConst(t) && N[x + 1] === 'mul' && N[x + 2] === 'mul')
    return { op: 'automationStep', k: 3, kRow: rowAt(s, j + 1), factor: num(N[f]), factorRow: rowAt(s + 2, f), enum: num(N[f - 3]), enumRow: rowAt(s + 2, f - 3) }
  }
  // c × (1 + k × L) kept in a local (a per-level bonus of the next term)
  if (j === 2 && isConst(T[0]) && prev === '#1' && isConst(after[0]) && after.slice(1).join(' ') === 'mul add mul store') {
    return { op: 'scaleFactor', k: num(after[0]), kRow: rowAt(s, j + 1), base: num(T[0]), baseRow: rowAt(s, 0) }
  }
  // base + k × L kept in a local
  if (j === 2 && isConst(T[0]) && isConst(prev) && after.join(' ') === 'mul add store') {
    return { op: 'baseLinear', k: num(prev), kRow: rowAt(s, j - 1), base: num(T[0]), baseRow: rowAt(s, 0) }
  }
  // (1 ± k × L) folded into the running value, or kept as a factor
  if (prev === '#1') {
    const hasK = isConst(after[0])
    const k = hasK ? { k: num(after[0]), kRow: rowAt(s, j + 1) } : { k: 1, kRow: null }
    const rest = hasK ? after.slice(1) : after
    if (hasK && rest[0] !== 'mul') {
      if (rest[0] === 'div' && isConst(rest[1]) && rest[2] === 'mul' && rest[3] === 'add') return { op: 'mulStep', k: num(rest[1]), kRow: rowAt(s, j + 3), step: k.k, stepRow: k.kRow }
      return { op: 'custom' }
    }
    if (!hasK && rest[0] === 'acc' && rest[1] === 'mul' && rest[2] === 'add' && rest.slice(3).some(isMul)) return { op: 'scaledLinear', mode: 'mul' }
    const combine = hasK ? rest[1] : rest[0]
    const tail = (hasK ? rest.slice(2) : rest.slice(1))
    if (combine === 'add' && tail[0] === 'store' && field.startsWith('map7Perks_')) return { op: 'astralGroup', ...k, ...astralUse(rows, stmts, s) }
    if (combine === 'add' && tail.some(isMul)) return { op: 'mulLinear', ...k }
    if (combine === 'sub' && tail.some(isMul)) return { op: 'mulReduceLinear', ...k }
    if (!hasK && combine === 'add' && !tail.some(isMul)) return { op: 'addLinear', ...k }
    return { op: 'custom' }
  }
  if (after[0] === 'add') return { op: 'addLinear', k: 1, kRow: null }
  if (isConst(after[0]) && after[1] === 'mul' && after[2] === 'add') return { op: 'addLinear', k: num(after[0]), kRow: rowAt(s, j + 1) }
  if (isConst(after[0]) && after[1] === 'mul' && after[2] === 'call:ci::bby' && after[3] === 'add') return { op: 'addRounded', k: num(after[0]), kRow: rowAt(s, j + 1) }
  if (after[0] === 'acc' && after[1] === 'mul' && after[2] === 'add') return { op: 'scaledLinear', mode: 'add' }
  if (isMul(after[0]) || (after[0] === CDX && after[1] === CEB)) return { op: 'mulField' }
  return { op: 'custom' }
}

// Every read of a save field in a method: {field, row, op, k, kRow, …}. A field read twice in one statement
// (L(L + 1)) counts once; the statement after a "L > n" guard of the same field belongs to the guard.
export function accountReads(rows) {
  const stmts = statements(rows)
  const out = []
  const isLoadOf = (r, field) => /^ld(s)?fld$/.test(rows[r].op) && fieldOf(rows[r]) === field
  stmts.forEach((stmt, s) => {
    for (const i of stmt) {
      if (!/^ld(s)?fld$/.test(rows[i].op)) continue
      const field = fieldOf(rows[i])
      if (!field.startsWith('bt::') || field === 'bt::Instance' || EXCLUDED.test(field)) continue
      // a further load of the read that owns it: the same statement, or the statement after its guard
      const before = stmts[s - 1] ?? []
      const owner = stmt.find((r) => r < i && isLoadOf(r, field)) ?? (/^ble/.test(rows[before.at(-1)]?.op ?? '') ? before.find((r) => isLoadOf(r, field)) : undefined)
      const owned = owner === undefined ? undefined : out.find((read) => read.row === owner || read.alsoRows.includes(owner))
      if (owned) { owned.alsoRows.push(i); continue }
      out.push({ field: field.slice(4), row: i, alsoRows: [], ...shapeOf(rows, stmts, s, i) })
    }
  })
  return out
}

// ---- the op and scope of a goals term, from the IL ----

// The instruction that applies each op (il.op of a term).
const isBranch = (row) => /^(br|beq|bne|ble|bge|blt|bgt)/.test(row.op)
const isStore = (row) => /^st(loc|fld|arg)/.test(row.op) || row.op === 'ret'
export const OP_FAMILY = {
  base: (row) => isStore(row) || /^call/.test(row.op),
  mul: (row) => row.op === 'mul' || calls(row, 'BreakInfinity.BigDouble::cft'),
  div: (row) => row.op === 'div' || calls(row, 'BreakInfinity.BigDouble::cfu'),
  add: (row) => row.op === 'add' || calls(row, 'BreakInfinity.BigDouble::cfr'),
  sum: (row) => row.op === 'add' || calls(row, 'BreakInfinity.BigDouble::cfr'),
  pow: (row) => calls(row, 'System.Math::Pow'),
  chance: (row) => calls(row, 'UnityEngine.Random::Range'),
  expect: (row) => row.op === 'sub',
  round: (row) => ['System.Math::Round', 'BreakInfinity.BigDouble::cfc', 'ci::bby', 'UnityEngine.Mathf::Round'].some((m) => calls(row, m)),
  gate: isBranch,
  cap: (row) => /^(cgt|ble)/.test(row.op),
  floor: (row) => /^(clt|bge)/.test(row.op),
  count: (row) => calls(row, 'bz::bak') || /^blt/.test(row.op) || isStore(row),
  interval: (row) => isStore(row) || ['add', 'sub', 'div'].includes(row.op),
  speed: isStore,
  threshold: isBranch,
}

// The scope a field gives a term: its class (bt account, cq team, cl / cp personal, by enemy), with the
// wave state as enemy and the cached account and automation values of cf as account.
const WAVE_FIELDS = new Set(['bt::onWaveNum', 'bt::baseEnemyHp_big', 'bt::savedEnemyHpBeginningOfWave_big', 'bt::statCurrRunHighestWave', 'bt::strongDmgType', 'bt::weakDmgType', 'cf::enemyShieldAmount', 'cf::enemyWeaknessAmount', 'cf::baseGoldDrop'])
const CF_ACCOUNT = /^(cf::(gameSpeedWithTempEffects|gameSpeedEffect|autoIdle\w+|mapPerkBonus|masteryPower)|hu::astralMapPerks)$/
const CF_TEAM = /^cf::(avgEnergySuperUltraBonus)$/
const CF_PERSONAL = /^cf::(arbalestMasteryEnergy)$/
export function fieldScope(field) {
  if (WAVE_FIELDS.has(field)) return 'enemy'
  if (CF_ACCOUNT.test(field)) return 'account'
  if (CF_TEAM.test(field)) return 'team'
  if (CF_PERSONAL.test(field)) return 'personal'
  return { bt: 'account', cq: 'team', cl: 'personal', cp: 'personal', by: 'enemy' }[field.split('::')[0].split('/')[0]]
}

// ---- map perks and placement bonuses ----

// The arithmetic right after a ci::bjn / ci::bjo call at rows[i]: × (1 + v/100), × (1 − v/100), + v/100,
// + v, v/100 used further on, or a roll. A 1 loaded earlier in the same statement makes it a factor.
export function perkShape(rows, i) {
  const after = rows.slice(i + 1, i + 5).map((r) => (r.op === 'ldc.r4' ? `ldc.r4 ${r.arg}` : r.op)).join(' | ')
  let one = false
  for (let k = i - 1; k >= 0 && !ends(rows[k]); k--) if (rows[k].op === 'ldc.r4' && rows[k].arg === '1') one = true
  if (/^conv\.r4 \| ldc\.r4 0\.01 \| mul \| add/.test(after)) return one ? 'mulPct' : 'addPct'
  if (/^conv\.r4 \| ldc\.r4 0\.01 \| mul \| sub/.test(after) && one) return 'mulReducePct'
  if (/^conv\.r4 \| ldc\.r4 0\.01 \| mul \| stloc/.test(after)) return 'pct'
  if (/^add/.test(after)) return 'add'
  if (/^(bge|blt)/.test(after)) return 'chance'
  return 'other'
}
