import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { parseAllowlist, parsePersonalPatterns, scanEntries } from '../scripts/check-public.mjs'

// Leak-shaped samples are assembled at runtime so that this file (which the
// scanner also scans) never contains them verbatim.
const BS = String.fromCharCode(92)
const authKeyStored = 'x.unity.services.' + 'authentication.' + 'session' + '_token_h1'
const sessionKeyShort = 'session' + '_token_h1'
const windowsUserPath = 'C:' + BS + 'Users' + BS + 'someone' + BS + 'AppData'
const unixUserPath = '/Users' + '/someone/Library'
const hex40 = '0123456789abcdef'.repeat(3).slice(0, 40)

// Credential-like key names for the secret-assignment rule, with '|' standing in for '_'.
const CREDENTIAL_KEYS = [
  'session|token', 'access|token', 'refresh|token', 'player|id', 'player|name', 'cloud|userid',
  'Installation' + 'Id', 'api|key', 'api' + 'key', 'sec' + 'ret',
].map((key) => key.replace('|', '_'))
const sessionKey = CREDENTIAL_KEYS[0]
const credentialValue = 'Zq7' + 'xW9pL'
// Every assignment form the rule covers, as (key, value) => line.
const ASSIGNMENT_FORMS = [
  (key, value) => key + ' = ' + value,
  (key, value) => key + ': ' + value,
  (key, value) => '"' + key + '": "' + value + '"',
  (key, value) => key + '=' + value,
  (key, value) => "'" + key + "': '" + value + "'",
]

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
const entry = (path, text = '') => ({ path, content: Buffer.from(text) })
const scan = (entries, options = {}) => scanEntries(entries, { personalPatterns: [], ...options })

test('flags forbidden file types', () => {
  const f = scan([entry('forensics/x.dll'), entry('a/NewUserData.json', '{}')])
  assert.deepEqual(f.map((x) => x.rule).sort(), ['forbidden-file', 'forbidden-file'])
})

test('forbidden extensions are matched case-insensitively and cover all forbidden types', () => {
  const paths = ['a.DLL', 'b.unity3d', 'c.resource', 'd.bundle', 'e.reg', 'dir/NewUserData_h1.bin']
  const f = scan(paths.map((p) => entry(p)))
  assert.equal(f.length, paths.length)
  assert.ok(f.every((x) => x.rule === 'forbidden-file'))
})

test('allows images only under public/game-assets', () => {
  const ok = scan([entry('public/game-assets/hero.png')])
  const bad = scan([entry('src/hero.png')])
  assert.equal(ok.length, 0)
  assert.equal(bad[0].rule, 'image-outside-assets')
})

test('image rule covers jpg, jpeg, webp and gif regardless of case', () => {
  const f = scan(['a.JPG', 'b.jpeg', 'c.webp', 'd.gif'].map((p) => entry('docs/' + p)))
  assert.deepEqual(f.map((x) => x.rule), Array(4).fill('image-outside-assets'))
})

test('flags unity auth keys, user paths and device-id hex', () => {
  const text = `${authKeyStored}\n${windowsUserPath}\nid=${hex40}`
  const rules = scan([entry('doc.md', text)]).map((x) => x.rule)
  assert.ok(rules.includes('unity-auth-key'))
  assert.ok(rules.includes('user-path'))
  assert.ok(rules.includes('device-id'))
})

test('unity-auth-key matches the stored key form, not prose that names the fields', () => {
  assert.equal(scan([entry('a.txt', sessionKeyShort)])[0].rule, 'unity-auth-key')
  assert.equal(scan([entry('a.txt', 'UnityInstallationId' + '_h1')])[0].rule, 'unity-auth-key')
  assert.deepEqual(scan([entry('a.txt', 'the session' + '_token and player' + '_id fields are never shipped')]), [])
})

test('user-path flags unix-style home paths and ignores placeholders', () => {
  assert.equal(scan([entry('a.txt', unixUserPath)])[0].rule, 'user-path')
  assert.deepEqual(scan([entry('a.txt', '%USERPROFILE%' + BS + 'AppData' + BS + 'LocalLow')]), [])
})

test('user-path also catches the JSON-escaped form with doubled backslashes', () => {
  const escaped = JSON.stringify({ asset: windowsUserPath + BS + 'data.unity3d' })
  assert.ok(escaped.includes(BS + BS + 'Users'))
  assert.equal(scan([entry('src/data/x.json', escaped)])[0].rule, 'user-path')
})

test('device-id requires exactly 40 hex characters at the boundaries', () => {
  assert.deepEqual(scan([entry('a.txt', 'v=' + hex40.slice(0, 39))]), [])
  assert.deepEqual(scan([entry('a.txt', 'v=' + hex40 + 'a')]), [])
  assert.equal(scan([entry('a.txt', 'v=' + hex40.toUpperCase() + ';')])[0].rule, 'device-id')
})

test('findings report the line number but never echo the matched text', () => {
  const f = scan([entry('doc.md', `ok\nok\nid=${hex40}`)])
  assert.equal(f.length, 1)
  assert.ok(f[0].detail.includes('line 3'))
  assert.ok(!f[0].detail.includes(hex40.slice(0, 8)))
})

test('flags personal patterns from the local file', () => {
  const f = scan([entry('a.md', 'player PlayerX here')], { personalPatterns: ['PlayerX'] })
  assert.equal(f[0].rule, 'personal-pattern')
})

test('personal patterns match case-insensitively, also in paths, and never leak into detail', () => {
  const f = scan([entry('notes/playerx.md', 'by PLAYERX')], { personalPatterns: ['PlayerX'] })
  assert.equal(f.length, 2)
  assert.ok(f.every((x) => x.rule === 'personal-pattern'))
  assert.ok(f.every((x) => !x.detail.toLowerCase().includes('playerx')))
})

test('each personal pattern reports its own correct line numbers', () => {
  const f = scan([entry('a.md', 'beta\nalpha\nalpha')], { personalPatterns: ['alpha', 'beta'] })
  assert.deepEqual(f.map((x) => x.detail), [
    'line 2: personal pattern #1',
    'line 3: personal pattern #1',
    'line 1: personal pattern #2',
  ])
})

test('empty personal patterns are ignored', () => {
  assert.deepEqual(scan([entry('a.md', 'anything')], { personalPatterns: ['', '   '] }), [])
})

test('decodes UTF-16LE content that starts with a BOM', () => {
  const content = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('id=' + hex40, 'utf16le')])
  const f = scan([{ path: 'notes.txt', content }])
  assert.equal(f[0].rule, 'device-id')
})

test('clean entries produce no findings', () => {
  assert.deepEqual(scan([entry('src/App.tsx', 'export {}')]), [])
})

test('secret-assignment flags every assignment form', () => {
  ASSIGNMENT_FORMS.forEach((form, index) => {
    const f = scan([entry('a.txt', form(sessionKey, credentialValue))])
    assert.deepEqual(f.map((x) => x.rule), ['secret-assignment'], `form #${index + 1}`)
  })
})

test('secret-assignment covers every credential-like key, case-insensitively', () => {
  for (const key of CREDENTIAL_KEYS) {
    for (const variant of [key, key.toUpperCase(), key.toLowerCase()]) {
      const f = scan([entry('a.txt', 'x\n' + variant + ' = ' + credentialValue)])
      assert.deepEqual(f.map((x) => [x.rule, x.detail.startsWith('line 2:')]), [['secret-assignment', true]], variant)
    }
  }
})

test('secret-assignment ignores prose, the bare key and empty values', () => {
  const clean = [
    'the session token is stored in the registry and never shipped',
    'the ' + sessionKey + ' field is never shipped',
    sessionKey,
    sessionKey + ':',
    sessionKey + ' = ',
    sessionKey + ' = ""',
    '"' + sessionKey + '": ""',
    "'" + sessionKey + "': ''",
    sessionKey + ' =\n' + credentialValue,
  ]
  clean.forEach((text, index) => assert.deepEqual(scan([entry('a.txt', text)]), [], `sample #${index + 1}`))
})

test('secret-assignment needs a value of at least 4 characters', () => {
  for (const form of ASSIGNMENT_FORMS) {
    assert.deepEqual(scan([entry('a.txt', form(sessionKey, 'abc'))]), [])
    assert.equal(scan([entry('a.txt', form(sessionKey, 'abcd'))]).length, 1)
  }
})

test('secret-assignment needs the key right before the separator; a prefix like client_ still counts', () => {
  const longerKey = sessionKey + 'Name'
  assert.deepEqual(scan([entry('a.ts', longerKey + ' = ' + credentialValue)]), [])
  assert.equal(scan([entry('a.ts', 'client_' + 'sec' + 'ret = ' + credentialValue)])[0].rule, 'secret-assignment')
})

test('secret-assignment findings never echo the key or the value', () => {
  const [finding] = scan([entry('a.txt', ASSIGNMENT_FORMS[2](sessionKey, credentialValue))])
  assert.ok(!finding.detail.includes(credentialValue))
  assert.ok(!finding.detail.includes(sessionKey))
})

test('line findings carry the sha256 of the exact offending line, file findings of the whole file', () => {
  const line = 'id=' + hex40
  const [lineFinding] = scan([entry('docs/a.md', 'ok\r\n' + line + '\r\nok')])
  assert.equal(lineFinding.sha256, sha256(line))
  const [patternFinding] = scan([entry('docs/a.md', 'x\nby PlayerX\n')], { personalPatterns: ['playerx'] })
  assert.equal(patternFinding.sha256, sha256('by PlayerX'))
  const binary = Buffer.from([0, 1, 2, 3])
  const [fileFinding] = scan([{ path: 'x.dll', content: binary }])
  assert.equal(fileFinding.sha256, sha256(binary))
  assert.ok(!lineFinding.detail.includes(lineFinding.sha256), 'the hash is a separate field, not part of the detail')
})

test('allowlist drops a finding when path, rule and line hash all match', () => {
  const line = 'id=' + hex40
  const allow = [{ path: 'docs/a.md', rule: 'device-id', sha256: sha256(line) }]
  const f = scan([entry('docs/a.md', 'intro\n' + line), entry('docs/b.md', line)], { allow })
  assert.deepEqual(f.map((x) => [x.path, x.rule]), [['docs/b.md', 'device-id']])
})

test('allowlist does not cover other rules or other hashes on the same path', () => {
  const line = 'id=' + hex40
  const otherRule = [{ path: 'docs/a.md', rule: 'user-path', sha256: sha256(line) }]
  assert.deepEqual(scan([entry('docs/a.md', line)], { allow: otherRule }).map((x) => x.rule), ['device-id'])
  const allow = [{ path: 'docs/a.md', rule: 'device-id', sha256: sha256(line) }]
  const f = scan([entry('docs/a.md', `${line}\n${windowsUserPath}`)], { allow })
  assert.deepEqual(f.map((x) => x.rule), ['user-path'])
})

test('allowlist still reports the same rule on a new line in the same file', () => {
  const line = 'id=' + hex40
  const allow = [{ path: 'docs/a.md', rule: 'device-id', sha256: sha256(line) }]
  const f = scan([entry('docs/a.md', `${line}\nnew id: ${hex40.toUpperCase()}`)], { allow })
  assert.deepEqual(f.map((x) => [x.rule, x.detail]), [['device-id', 'line 2: 40-character hex string (possible device identifier)']])
})

test('allowlist reports an allowed line once its text is edited', () => {
  const line = 'id=' + hex40
  const allow = [{ path: 'docs/a.md', rule: 'device-id', sha256: sha256(line) }]
  assert.deepEqual(scan([entry('docs/a.md', line)], { allow }), [])
  assert.equal(scan([entry('docs/a.md', line + ' (edited)')], { allow }).length, 1)
})

test('allowlist binds file findings to the whole file content', () => {
  const content = Buffer.from('fake image bytes')
  const allow = [{ path: 'docs/a.png', rule: 'image-outside-assets', sha256: sha256(content) }]
  assert.deepEqual(scan([{ path: 'docs/a.png', content }], { allow }), [])
  assert.equal(scan([{ path: 'docs/a.png', content: Buffer.from('other bytes') }], { allow }).length, 1)
})

test('parsePersonalPatterns drops blanks and comments and trims lines', () => {
  assert.deepEqual(parsePersonalPatterns('# header\n\n  alpha  \r\nbeta\n'), ['alpha', 'beta'])
})

test('parseAllowlist reads path, rule, sha256 and reason from tab-separated lines', () => {
  const hash = sha256('id=' + hex40)
  const text = `# comment\n\ndocs/a.md\tdevice-id\t${hash}\tsample inside a quoted test\r\n`
  assert.deepEqual(parseAllowlist(text), [{ path: 'docs/a.md', rule: 'device-id', sha256: hash, reason: 'sample inside a quoted test' }])
})

test('parseAllowlist rejects the old three-column format with a clear message', () => {
  assert.throws(() => parseAllowlist('# c\ndocs/a.md\tdevice-id\tsample inside a quoted test\n'), /line 2: expected "path<TAB>rule<TAB>sha256<TAB>reason"/)
})

test('parseAllowlist rejects missing fields and malformed hashes', () => {
  const hash = sha256('x')
  assert.throws(() => parseAllowlist('docs/a.md\tdevice-id\n'), /line 1/)
  assert.throws(() => parseAllowlist(`docs/a.md\tdevice-id\t${hash}\t \n`), /line 1/)
  assert.throws(() => parseAllowlist(`docs/a.md\tdevice-id\t${hash.toUpperCase()}\treason\n`), /line 1: .*sha256/)
  assert.throws(() => parseAllowlist(`docs/a.md\tdevice-id\t${hash.slice(1)}\treason\n`), /line 1: .*sha256/)
})
