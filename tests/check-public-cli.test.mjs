// Smoke tests for the check:public CLI. Each case runs a copy of the script inside a throwaway
// git repo under os.tmpdir(); the project repo's own git state is never touched.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { ROOT } from './helpers/env.mjs'

const execFileAsync = promisify(execFile)
const SCRIPT_SOURCE = path.join(ROOT, 'scripts', 'check-public.mjs')

// Keep an outer GIT_DIR / GIT_WORK_TREE (e.g. when run from a hook) from redirecting the temp repo's git calls.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeRepo(t, files) {
  const repo = makeTempDir(t, 'idlehero-cli-')
  fs.mkdirSync(path.join(repo, 'scripts'))
  fs.copyFileSync(SCRIPT_SOURCE, path.join(repo, 'scripts', 'check-public.mjs'))
  execFileSync('git', ['init', '-q'], { cwd: repo, env: childEnv })
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(repo, name), content)
  }
  return repo
}

async function runCli(scriptPath, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath], { cwd, env: childEnv })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return { code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' }
  }
}

test('CLI exits 1 and lists the finding when the repo contains a forbidden file', async (t) => {
  const repo = makeRepo(t, { 'x.dll': '' })
  const result = await runCli(path.join(repo, 'scripts', 'check-public.mjs'), repo)
  assert.equal(result.code, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /x\.dll: \[forbidden-file\]/)
  assert.match(result.stdout, /check:public FAILED/)
})

test('CLI exits 0 and says so when the repo is clean', async (t) => {
  const repo = makeRepo(t, { 'notes.txt': 'nothing sensitive here\n' })
  const result = await runCli(path.join(repo, 'scripts', 'check-public.mjs'), repo)
  assert.equal(result.code, 0, result.stdout + result.stderr)
  // The OK line proves the CLI actually ran; a silent exit 0 would be a fail-open gate.
  assert.match(result.stdout, /check:public OK/)
})

test('CLI prints the finding hash, and an allowlist line with that hash suppresses only that finding', async (t) => {
  const hex40 = '0123456789abcdef'.repeat(3).slice(0, 40)
  const line = 'id=' + hex40
  const repo = makeRepo(t, { 'notes.txt': `${line}\n` })
  const script = path.join(repo, 'scripts', 'check-public.mjs')

  const first = await runCli(script, repo)
  assert.equal(first.code, 1, first.stdout + first.stderr)
  const hash = crypto.createHash('sha256').update(line).digest('hex')
  assert.match(first.stdout, new RegExp(`notes\\.txt: \\[device-id\\] line 1: .* sha256=${hash}`))
  assert.ok(!first.stdout.includes(hex40), 'the matched text is never printed')

  fs.writeFileSync(path.join(repo, '.public-check-allow'), `# reviewed\nnotes.txt\tdevice-id\t${hash}\tsynthetic sample\n`)
  const allowed = await runCli(script, repo)
  assert.equal(allowed.code, 0, allowed.stdout + allowed.stderr)
  assert.match(allowed.stdout, /check:public OK/)

  fs.appendFileSync(path.join(repo, 'notes.txt'), `second ${hex40.toUpperCase()}\n`)
  const newLine = await runCli(script, repo)
  assert.equal(newLine.code, 1, newLine.stdout + newLine.stderr)
  assert.match(newLine.stdout, /notes\.txt: \[device-id\] line 2:/)
  assert.doesNotMatch(newLine.stdout, /line 1:/)
})

test('CLI exits 2 with a clear error on an old three-column allowlist line', async (t) => {
  const repo = makeRepo(t, {
    'notes.txt': 'nothing sensitive here\n',
    '.public-check-allow': 'notes.txt\tdevice-id\tsynthetic sample\n',
  })
  const result = await runCli(path.join(repo, 'scripts', 'check-public.mjs'), repo)
  assert.equal(result.code, 2, result.stdout + result.stderr)
  assert.match(result.stderr, /\.public-check-allow line 1: expected "path<TAB>rule<TAB>sha256<TAB>reason"/)
  assert.doesNotMatch(result.stdout, /check:public OK/)
})

test('CLI still runs and exits 1 when invoked through a symlink or junction to the scripts directory', async (t) => {
  const repo = makeRepo(t, { 'x.dll': '' })
  const linkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-link-'))
  const link = path.join(linkParent, 'scripts-link')
  // Drop the link itself first so the recursive delete can never follow it into the repo copy.
  t.after(() => {
    if (fs.existsSync(link)) {
      try {
        fs.unlinkSync(link)
      } catch {
        fs.rmdirSync(link)
      }
    }
    fs.rmSync(linkParent, { recursive: true, force: true })
  })
  try {
    fs.symlinkSync(path.join(repo, 'scripts'), link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    t.skip(`cannot create a directory link here: ${error.code ?? error.message}`)
    return
  }

  const result = await runCli(path.join(link, 'check-public.mjs'), repo)
  assert.equal(result.code, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /x\.dll: \[forbidden-file\]/)
})
