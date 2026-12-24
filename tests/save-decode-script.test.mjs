// scripts/decode-reg-save.mjs: parsing of `reg.exe query` output, decoding a save file handed over
// as an argument, and what the command prints and writes (only under forensics/). The registry itself
// is never touched here.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { ROOT } from './helpers/env.mjs'
import { FAKE_IDENTITY, buildRegExport, encodeSave, obscuredInt, textFileBytes } from './helpers/save.mjs'

const { REG_EXE, isInsideForensics, savedBase64FromRegQuery } = await import('../scripts/decode-reg-save.mjs')

const run = promisify(execFile)
const SCRIPT = path.join(ROOT, 'scripts', 'decode-reg-save.mjs')
const REG_EXE_MODULE = path.join(ROOT, 'scripts', 'lib', 'reg-exe.mjs')
// Test files go under forensics/.cache/ (git-ignored), the only place the script may write to.
const SCRATCH_ROOT = path.join(ROOT, 'forensics', '.cache')
const SAVE = { statHighestWave: obscuredInt(321), listHeroDataPrefabs: [], lastVersionPlayed: 17.02, onMapNum: 1 }
const WITH_PERSONAL = { ...SAVE, playerName: FAKE_IDENTITY.playerName, banReason: { fakeValue: 'FAKE-REASON', fakeValueActive: false, inited: true } }

const hexOf = (text) => Buffer.from(text, 'latin1').toString('hex').toUpperCase()
const saveValueLine = (base64) => `    NewUserData_h991587992    REG_BINARY    ${hexOf(base64)}00`

function queryOutput(base64, { onlyMatch }) {
  const head = 'HKEY_CURRENT_USER\\Software\\Swell Games LLC\\IdleHeroTD'
  const others = [
    '    Screenmanager Resolution Width_h182942802    REG_DWORD    0x780',
    `    example_identity_value_h555    REG_BINARY    ${hexOf(FAKE_IDENTITY.sessionToken)}00`,
    `    example_name_value    REG_SZ    ${FAKE_IDENTITY.playerName}`,
  ]
  const lines = onlyMatch
    ? [head, saveValueLine(base64), '', 'End of search: 1 match(es) found.']
    : [head, others[0], others[1], saveValueLine(base64), others[2], '']
  return lines.join('\r\n')
}

async function withTempDir(callback) {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true })
  const dir = fs.mkdtempSync(path.join(SCRATCH_ROOT, 'save-decode-'))
  try {
    return await callback(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const runScript = (args) => run(process.execPath, [SCRIPT, ...args], { cwd: ROOT, maxBuffer: 1 << 24 })

test('reads the save value out of reg.exe query output, in both output shapes', () => {
  const base64 = encodeSave(SAVE)
  assert.equal(savedBase64FromRegQuery(queryOutput(base64, { onlyMatch: true })), base64)
  assert.equal(savedBase64FromRegQuery(queryOutput(base64, { onlyMatch: false })), base64)
})

test('a query output without the save value gives null', () => {
  const output = 'HKEY_CURRENT_USER\\Software\\Swell Games LLC\\IdleHeroTD\r\n    HighestWave_h1358383212    REG_DWORD    0xc8\r\n'
  assert.equal(savedBase64FromRegQuery(output), null)
  assert.equal(savedBase64FromRegQuery(''), null)
})

test('a save value of the wrong registry type is an error', () => {
  const output = '    NewUserData_h991587992    REG_SZ    H4sIAAAA\r\n'
  assert.throws(() => savedBase64FromRegQuery(output), /REG_BINARY/)
})

test('decodes a .txt file, drops the personal fields and writes the json', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'save.txt')
    const output = path.join(dir, 'out.json')
    fs.writeFileSync(input, `${encodeSave(WITH_PERSONAL)}\r\n`)
    const { stdout } = await runScript([input, '--out', output])
    assert.deepEqual(JSON.parse(fs.readFileSync(output, 'utf8')), SAVE)
    assert.ok(!stdout.includes('FAKE-'))
  })
})

test('decodes a UTF-16LE .reg file and never copies the other values', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'export.reg')
    const output = path.join(dir, 'out.json')
    fs.writeFileSync(input, textFileBytes(buildRegExport(encodeSave(WITH_PERSONAL)), 'utf16le'))
    const { stdout, stderr } = await runScript([input, '--out', output])
    const written = fs.readFileSync(output, 'utf8')
    assert.deepEqual(JSON.parse(written), SAVE)
    for (const value of Object.values(FAKE_IDENTITY)) assert.ok(!(written + stdout + stderr).includes(value))
  })
})

test('a file that is not a save exits with 1 and names the reason', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'broken.txt')
    const output = path.join(dir, 'out.json')
    fs.writeFileSync(input, 'FAKE-CONTENT-NOT-A-SAVE')
    await assert.rejects(runScript([input, '--out', output]), (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /not-base64/)
      assert.ok(!error.stderr.includes('FAKE-CONTENT'), 'the input text is not echoed')
      return true
    })
    assert.ok(!fs.existsSync(output), 'nothing is written for a bad input')
  })
})

test('a missing input file exits with 1', async () => {
  await assert.rejects(runScript([path.join(os.tmpdir(), 'idlehero-no-such-file.txt')]), (error) => error.code === 1)
})

test('--out must name a file under forensics/: any other path exits with 2 and writes nothing', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'save.txt')
    fs.writeFileSync(input, encodeSave(SAVE))
    const outside = [
      path.join(os.tmpdir(), 'idlehero-out-of-forensics.json'),
      path.join(ROOT, 'out.json'),
      path.join(ROOT, 'forensics', '..', 'escaped.json'),
      path.join(ROOT, 'forensics'),
      'relative-out.json',
    ]
    for (const output of outside) {
      await assert.rejects(runScript([input, '--out', output]), (error) => {
        assert.equal(error.code, 2, output)
        assert.match(error.stderr, /forensics/)
        return true
      })
      assert.ok(!fs.existsSync(path.resolve(ROOT, output)) || fs.statSync(path.resolve(ROOT, output)).isDirectory(), `nothing written at ${output}`)
    }
  })
})

test('isInsideForensics accepts only paths below forensics/', () => {
  assert.equal(isInsideForensics(path.join(ROOT, 'forensics', 'NewUserData.v17.json')), true)
  assert.equal(isInsideForensics(path.join(ROOT, 'forensics', 'sub', 'x.json')), true)
  assert.equal(isInsideForensics(path.join(ROOT, 'forensics')), false)
  assert.equal(isInsideForensics(path.join(ROOT, 'forensics-other', 'x.json')), false)
  assert.equal(isInsideForensics(path.join(ROOT, 'forensics', '..', 'x.json')), false)
  assert.equal(isInsideForensics(path.join(os.tmpdir(), 'x.json')), false)
})

test('REG_EXE is reg.exe under System32 of the system root', () => {
  const parts = REG_EXE.split(/[\\/]/).map((part) => part.toLowerCase())
  assert.deepEqual(parts.slice(-2), ['system32', 'reg.exe'])
  assert.ok(parts.length >= 4, 'the path has a system root in front')
})

test('the script only ever queries the registry, through the full path of reg.exe', () => {
  const source = fs.readFileSync(SCRIPT, 'utf8')
  const verbs = [...source.matchAll(/execFile\w*\(\s*REG_EXE\s*,\s*\[\s*['"](\w+)['"]/g)].map((match) => match[1])
  assert.deepEqual(verbs, ['query'])
  assert.ok(!/execFile\w*\(\s*['"]/.test(source), 'no program is started by a bare name')
  assert.match(source, /import \{ REG_EXE \} from '\.\/lib\/reg-exe\.mjs'/)
  const shared = fs.readFileSync(REG_EXE_MODULE, 'utf8')
  assert.ok(/process\.env\.SystemRoot/.test(shared) && /['"]System32['"]/.test(shared), 'reg.exe is resolved under SystemRoot')
  assert.ok(!/\b(RegSetValue|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty)\b/i.test(source))
})
