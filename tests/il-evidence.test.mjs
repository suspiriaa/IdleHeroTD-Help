import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calleeGroups, citedRefs, evidenceReport, foreignRefs, ilFileName, refFromIlHeader, refLocations, remapText, replaceBuildGuid,
} from '../scripts/pipeline/il-evidence-lib.mjs'

// A small il-map result in the shape `GameIl il-map` writes.
const MAP = {
  types: { aa: 'ab', ab: 'aa', cl: 'cl', ci: 'ci' },
  methods: {
    'cl::bju': { status: 'identical', new: 'cl::bkb' },
    'ci::bcq': { status: 'identical', new: 'ci::bcv' },
    'aa::x': { status: 'identical', new: 'ab::y' },
    'ab::y': { status: 'identical', new: 'aa::x' },
    'ci::bdm': { status: 'changed', new: 'ci::bdr', candidates: [{ name: 'ci::bdr', similarity: 0.8, callSites: 3 }] },
    'ci::bez': { status: 'calleesChanged', new: 'ci::bfe', changedCallees: ['ci::bdm'] },
    'cl::heroName': { status: 'field', new: 'cl::heroName' },
    'aa::range': { status: 'field', new: 'ab::range' },
    'System.Math::Round': { status: 'external', new: 'System.Math::Round' },
  },
}

test('remapText swaps names in one pass', () => {
  const { text, unresolved } = remapText('a cl::bju IL_0069 and aa::x then ab::y, aa::range', MAP, {})
  assert.equal(text, 'a cl::bkb IL_0069 and ab::y then aa::x, ab::range')
  assert.deepEqual(unresolved, [])
})

test('remapText leaves a changed method unresolved unless confirmed', () => {
  const source = 'ci::bdm IL_0010 (calls ci::bez)'
  const open = remapText(source, MAP, {})
  assert.equal(open.text, source)
  assert.deepEqual(open.unresolved, ['ci::bdm', 'ci::bez'])
  const confirmed = remapText(source, MAP, { 'ci::bdm': 'ci::bdr', 'ci::bez': 'ci::bfe' })
  assert.equal(confirmed.text, 'ci::bdr IL_0010 (calls ci::bfe)')
  assert.deepEqual(confirmed.unresolved, [])
})

test('remapText reports a game ref the map does not know', () => {
  const { unresolved } = remapText('zz::q and cl::nope', MAP, {})
  assert.deepEqual(unresolved, ['cl::nope', 'zz::q'])
})

test('remapText keeps the file byte-identical when nothing maps differently', () => {
  const source = '{\n  "evidence": "cl::heroName IL_0001; System.Math::Round",\n  "x": 1\r\n}\n'
  const { text, unresolved } = remapText(source, MAP, {})
  assert.equal(text, source)
  assert.deepEqual(unresolved, [])
})

test('citedRefs finds refs in evidence, il objects and readBy arrays', () => {
  const json = JSON.stringify({
    evidence: 'cq::bml IL_0012, loop 3 IL_0E6F-IL_107A; read by cl::bju IL_0069',
    il: { read: 'cf::bar IL_0079', apply: 'cl::Update IL_0915' },
    readBy: ['cl::bjw IL_0026', 'System.Math::Round'],
  })
  assert.deepEqual(citedRefs(json), [
    'System.Math::Round', 'cf::bar', 'cl::Update', 'cl::bju', 'cl::bjw', 'cq::bml',
  ])
})

test('citedRefs keeps dotted and generic type names whole', () => {
  assert.deepEqual(
    citedRefs('System.Collections.Generic.List`1::Add and BreakInfinity.BigDouble::op_Multiply; cl::.ctor'),
    ['BreakInfinity.BigDouble::op_Multiply', 'System.Collections.Generic.List`1::Add', 'cl::.ctor'],
  )
})

test('nested types (coroutine state machines) are one ref and move as one', () => {
  const map = { types: { cl: 'cl', 'cl/cj': 'cl/cm' }, methods: { 'cl/cj::MoveNext': { status: 'identical', new: 'cl/cm::MoveNext' } } }
  assert.deepEqual(citedRefs('cl/cj::MoveNext IL_0100'), ['cl/cj::MoveNext'])
  assert.deepEqual(remapText('cl/cj::MoveNext IL_0100', map, {}), { text: 'cl/cm::MoveNext IL_0100', unresolved: [] })
})

test('a readable game type with an obfuscated method still needs a confirmed new name when its body changed', () => {
  const map = {
    types: {},
    methods: {
      'BreakInfinity.BigDouble::ccw': { status: 'changed', new: 'BreakInfinity.BigDouble::cdl' },
      'SteamManager::bwk': { status: 'identical', new: 'SteamManager::bwz' },
      'cl::Speed': { status: 'unknown', new: null },
    },
  }
  const { text, unresolved } = remapText('BreakInfinity.BigDouble::ccw, SteamManager::bwk, cl::Speed', map, {})
  assert.equal(text, 'BreakInfinity.BigDouble::ccw, SteamManager::bwz, cl::Speed')
  assert.deepEqual(unresolved, ['BreakInfinity.BigDouble::ccw', 'cl::Speed'])
})

test('remapText leaves refs to types outside the game untouched even when the map omits them', () => {
  const source = 'UnityEngine.Mathf::Floor then cl::bju'
  const { text, unresolved } = remapText(source, MAP, {})
  assert.equal(text, 'UnityEngine.Mathf::Floor then cl::bkb')
  assert.deepEqual(unresolved, [])
})

test('remapText waits for a person on a same-body match that uses a field il-map could not place', () => {
  const map = { types: {}, methods: { 'cl::bju': { status: 'identical', new: 'cl::bkb', unplacedFields: true } } }
  assert.deepEqual(remapText('cl::bju IL_0010', map, {}), { text: 'cl::bju IL_0010', unresolved: ['cl::bju'] })
  assert.deepEqual(remapText('cl::bju IL_0010', map, { 'cl::bju': 'cl::bkb' }), { text: 'cl::bkb IL_0010', unresolved: [] })
})

test('an overloaded name moves when all its overloads go to one new name, and waits otherwise', () => {
  const map = {
    types: {},
    methods: {
      'ci::bdm': { status: 'identical', new: 'ci::bdr', overloads: { 'ci::bdm(System.Int32)': { status: 'identical', new: 'ci::bdr(System.Int32)' } } },
      'ci::bdn': { status: 'ambiguous', new: null, overloads: { 'ci::bdn(System.Int32)': { status: 'identical', new: 'ci::bds' } } },
    },
  }
  assert.deepEqual(remapText('ci::bdm and ci::bdn', map, {}), { text: 'ci::bdr and ci::bdn', unresolved: ['ci::bdn'] })
})

test('refLocations names the file, the JSON path and the nearest id of every cited ref', () => {
  const table = { entries: [{ id: 'gold.mult', il: { read: 'cf::bar IL_0079' } }], note: 'see cl::bju', 'cq::bml': 1 }
  assert.deepEqual(refLocations(table, 'goals.json'), [
    { ref: 'cf::bar', file: 'goals.json', path: 'entries[0].il.read', id: 'gold.mult' },
    { ref: 'cl::bju', file: 'goals.json', path: 'note', id: null },
    { ref: 'cq::bml', file: 'goals.json', path: 'cq::bml', id: null },
  ])
})

test('calleeGroups puts every calleesChanged ref under each callee that changed, biggest group first', () => {
  const map = {
    types: {},
    methods: {
      'cl::a': { status: 'calleesChanged', changedCallees: ['ei::.cctor'] },
      'cl::b': { status: 'calleesChanged', changedCallees: ['ei::.cctor', 'ci::bdm'] },
      'cl::c': { status: 'identical', changedCallees: [] },
    },
  }
  assert.deepEqual(calleeGroups(map, ['cl::a', 'cl::b', 'cl::c']), [
    { callee: 'ei::.cctor', refs: ['cl::a', 'cl::b'] },
    { callee: 'ci::bdm', refs: ['cl::b'] },
  ])
})

test('ilFileName and refFromIlHeader follow the dump naming of the research folders', () => {
  assert.equal(ilFileName('cl/cj::MoveNext'), 'cl_cj__MoveNext.il.txt')
  assert.equal(ilFileName('bt::yj'), 'bt__yj.il.txt')
  assert.equal(ilFileName('a/b/c::MoveNext'), 'a_b_c__MoveNext.il.txt')
  assert.equal(refFromIlHeader('METHOD System.Void cl/cj::MoveNext()\n0000: nop\n'), 'cl/cj::MoveNext')
  assert.equal(refFromIlHeader('METHOD System.Collections.Generic.List`1<cl> bt::yj(System.Int32,cl)\n'), 'bt::yj')
  assert.equal(refFromIlHeader('not a dump'), null)
})

test('replaceBuildGuid changes only buildGuid fields that name the old build', () => {
  const source = '{\n  "buildGuid": "old1",\n  "note": "old1",\n  "x": { "buildGuid" : "other" }\n}\n'
  assert.deepEqual(replaceBuildGuid(source, 'old1', 'new2'), {
    text: '{\n  "buildGuid": "new2",\n  "note": "old1",\n  "x": { "buildGuid" : "other" }\n}\n',
    count: 1,
  })
})

test('evidenceReport counts statuses, groups calleesChanged refs and lists what needs a person with its places', () => {
  const map = {
    types: {},
    methods: {
      'cl::a': { status: 'identical', new: 'cl::a2' },
      'cl::b': { status: 'calleesChanged', new: 'cl::b2', changedCallees: ['ei::.cctor'] },
      'ci::bdm': { status: 'changed', new: 'ci::bdr', candidates: [{ name: 'ci::bdr', similarity: 0.97, callSites: 4 }] },
      'cl::heroName': { status: 'field', new: 'cl::heroName' },
      'ca::hpSlider': { status: 'field', new: null },
      'by::hbe': { status: 'ambiguous', new: null, candidates: [{ name: 'by::hbz', similarity: 0, callSites: 5, votes: 1 }] },
    },
  }
  const calleeMap = { types: {}, methods: { 'ei::.cctor': { status: 'changed', candidates: [{ similarity: 0.93 }] } } }
  const locations = [
    { ref: 'cl::a', file: 'goals.json', path: 'x', id: null },
    { ref: 'cl::b', file: 'goals.json', path: 'y.il', id: 'gold' },
    { ref: 'ci::bdm', file: 'skills.json', path: 'z', id: null },
    { ref: 'cl::heroName', file: 'skills.json', path: 'f1', id: null },
    { ref: 'ca::hpSlider', file: 'skills.json', path: 'f2', id: null },
    { ref: 'by::hbe', file: 'goals.json', path: 'w', id: null },
  ]
  const text = evidenceReport({ map, mapPath: 'map.json', locations, calleeMap, title: 'T' })
  assert.match(text, /^# T\n/)
  assert.match(text, /\| identical \| 1 \|/)
  assert.match(text, /\| `ei::\.cctor` \| changed \| 0\.93 \| 1 \| 1 \| `cl::b` \|/)
  assert.match(text, /### changed \(1\)/)
  assert.match(text, /\| `ci::bdm` \| `ci::bdr` \(0\.97, 4 calls\) \| – \| skills\.json: `z` \|/)
  assert.match(text, /goals\.json: `y\.il` \[gold\]/)
  assert.doesNotMatch(text, /`cl::a`/)
  // Per file, only the refs that need a person count: the field that moves by itself does not.
  assert.match(text, /\| skills\.json \| 0 \| 0 \| 1 \| 1 \|/)
  assert.match(text, /`by::hbz` \(1 votes, 5 uses\)/)
})

test('remapText leaves a new name with a parameter list unresolved: dump-il cannot resolve it', () => {
  const map = { types: {}, methods: { 'cl::bju': { status: 'identical', new: 'cl::bkb(System.Int32)' } } }
  const { text, unresolved } = remapText('cl::bju IL_0001', map, {})
  assert.equal(text, 'cl::bju IL_0001')
  assert.deepEqual(unresolved, ['cl::bju'])
})

test('foreignRefs lists cited refs the map lacks, except System, UnityEngine, CodeStage and game types', () => {
  const text = 'BigDouble::cfx IL_0001; TMPro.TMP_Text::set_text; System.Math::Max; UnityEngine.Time::get_deltaTime; '
    + 'CodeStage.AntiCheat.ObscuredTypes.ObscuredInt::op_Implicit; cl::nope; System.Math::Round; Fx.Big::kb'
  const map = { types: {}, methods: { 'System.Math::Round': { status: 'external', new: 'System.Math::Round' }, 'Fx.Big::kb': { status: 'identical', new: 'Fx.Big::kc' } } }
  assert.deepEqual(foreignRefs(text, map, {}), ['BigDouble::cfx', 'TMPro.TMP_Text::set_text'])
  assert.deepEqual(foreignRefs(text, map, { 'BigDouble::cfx': 'BigDouble::cfy' }), ['TMPro.TMP_Text::set_text'])
})
