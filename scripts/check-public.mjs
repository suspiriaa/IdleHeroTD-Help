// Public-safety scanner: refuses files and text that must never ship in the open-source repo.
// scanEntries() is pure; everything that touches git or the file system lives in the CLI section.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FORBIDDEN_EXTENSIONS = new Set(['.dll', '.unity3d', '.resource', '.bundle', '.reg'])
const FORBIDDEN_BASENAME_PREFIX = 'newuserdata'
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const ASSET_DIR = 'public/game-assets/'

// Credential-like key names. The [_] classes keep this file from matching its own patterns.
const SECRET_KEYS = [
  'session[_]token', 'access[_]token', 'refresh[_]token', 'player[_]id', 'player[_]name', 'cloud[_]userid',
  'installationid', 'api[_]key', 'apikey', 'secret',
]
const QUOTE = `["']`
// Key, optional closing quote, = or :, optional opening quote, then a value of 4+ characters that
// are neither space nor quote, all on one line. Prose, the bare key and empty values do not match.
const SECRET_ASSIGNMENT = new RegExp(
  `(?<![A-Za-z0-9])(?:${SECRET_KEYS.join('|')})${QUOTE}?[ \\t]*[:=][ \\t]*${QUOTE}?[^\\s"']{4,}`,
  'gi',
)

// Character classes like [_] keep this file from matching its own patterns.
const CONTENT_RULES = [
  {
    rule: 'unity-auth-key',
    pattern: /unity\.services\.authentication\.\w+|(?:session[_]token|player[_]id|player[_]name|cloud[_]userid|InstallationId)_h\d+/g,
    detail: 'stored Unity auth/device key name',
  },
  {
    rule: 'user-path',
    // \\+ also covers the doubled backslashes of JSON-escaped Windows paths.
    pattern: /[A-Za-z]:\\+Users\\+[^\\\s]+|\/Users\/[^/\s]+\//g,
    detail: 'user-specific home path',
  },
  {
    rule: 'device-id',
    pattern: /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gi,
    detail: '40-character hex string (possible device identifier)',
  },
  {
    rule: 'secret-assignment',
    pattern: SECRET_ASSIGNMENT,
    detail: 'credential-like key assigned a value',
  },
]

function decodeContent(buffer) {
  const hasUtf16Bom = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe
  return hasUtf16Bom ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf8')
}

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex')

// Line lookup for match positions: the 1-based line number of an index, and a line's exact text
// (without its \n or \r\n terminator).
function createLineIndex(text) {
  const starts = [0]
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  return {
    lineAt(index) {
      let low = 0
      let high = starts.length - 1
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (starts[middle] <= index) low = middle
        else high = middle - 1
      }
      return low + 1
    },
    lineText(line) {
      const end = line < starts.length ? starts[line] - 1 : text.length
      const raw = text.slice(starts[line - 1], end)
      return raw.endsWith('\r') ? raw.slice(0, -1) : raw
    },
  }
}

function extensionOf(filePath) {
  return path.posix.extname(filePath).toLowerCase()
}

function checkFileType(filePath) {
  const extension = extensionOf(filePath)
  const baseName = path.posix.basename(filePath).toLowerCase()
  if (FORBIDDEN_EXTENSIONS.has(extension)) {
    return { rule: 'forbidden-file', detail: `forbidden file type (${extension})` }
  }
  if (baseName.startsWith(FORBIDDEN_BASENAME_PREFIX)) {
    return { rule: 'forbidden-file', detail: 'forbidden file name (save data)' }
  }
  if (IMAGE_EXTENSIONS.has(extension) && !filePath.startsWith(ASSET_DIR)) {
    return { rule: 'image-outside-assets', detail: `image outside ${ASSET_DIR}` }
  }
  return null
}

// A match in the path is a file finding (hash of the whole file); a match in the text is a line finding.
function scanPersonalPatterns(filePath, fileSha256, text, patterns) {
  const findings = []
  const lowerPath = filePath.toLowerCase()
  const lowerText = text === null ? null : text.toLowerCase()
  // Lowercasing can change the string length (e.g. a dotted capital I) but never the line breaks,
  // so line numbers come from the lowercased text and line content from the original.
  const lowerLines = lowerText === null ? null : createLineIndex(lowerText)
  const lines = text === null ? null : createLineIndex(text)
  patterns.forEach((pattern, index) => {
    const needle = pattern.trim().toLowerCase()
    if (!needle) return
    const label = `personal pattern #${index + 1}`
    if (lowerPath.includes(needle)) {
      findings.push({ path: filePath, rule: 'personal-pattern', detail: `path: ${label}`, sha256: fileSha256 })
    }
    if (lowerText === null) return
    for (let at = lowerText.indexOf(needle); at !== -1; at = lowerText.indexOf(needle, at + needle.length)) {
      const line = lowerLines.lineAt(at)
      const sha256 = sha256Hex(lines.lineText(line))
      findings.push({ path: filePath, rule: 'personal-pattern', detail: `line ${line}: ${label}`, sha256 })
    }
  })
  return findings
}

function scanContent(filePath, text) {
  const findings = []
  const lines = createLineIndex(text)
  for (const { rule, pattern, detail } of CONTENT_RULES) {
    for (const match of text.matchAll(pattern)) {
      const line = lines.lineAt(match.index)
      findings.push({ path: filePath, rule, detail: `line ${line}: ${detail}`, sha256: sha256Hex(lines.lineText(line)) })
    }
  }
  return findings
}

const isAllowed = (finding, allow) =>
  allow.some((entry) => entry.path === finding.path && entry.rule === finding.rule && entry.sha256 === finding.sha256)

/**
 * Every finding carries `sha256`, the lowercase hex SHA-256 of the exact offending line (UTF-8, without
 * its line terminator) for line findings, or of the whole file's bytes for file findings (forbidden-file,
 * image-outside-assets, a personal pattern in the path). An allow entry drops a finding only when its
 * path, rule and sha256 all match, so a new or edited line is reported again.
 * @param {Array<{ path: string, content: Buffer }>} entries repo-relative paths with forward slashes
 * @param {{ personalPatterns?: string[], allow?: Array<{ path: string, rule: string, sha256: string }> }} options
 * @returns {Array<{ path: string, rule: string, detail: string, sha256: string }>}
 */
export function scanEntries(entries, { personalPatterns = [], allow = [] } = {}) {
  const findings = []
  for (const { path: filePath, content } of entries) {
    const fileSha256 = sha256Hex(content)
    const typeFinding = checkFileType(filePath)
    if (typeFinding) findings.push({ path: filePath, ...typeFinding, sha256: fileSha256 })

    // Forbidden files and images are binary; their bytes are not worth scanning as text.
    const isBinary = typeFinding !== null || IMAGE_EXTENSIONS.has(extensionOf(filePath))
    const text = isBinary ? null : decodeContent(content)
    findings.push(...scanPersonalPatterns(filePath, fileSha256, text, personalPatterns))
    if (text !== null) findings.push(...scanContent(filePath, text))
  }
  return findings.filter((finding) => !isAllowed(finding, allow))
}

export function parsePersonalPatterns(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

const ALLOWLIST_FORMAT = 'path<TAB>rule<TAB>sha256<TAB>reason'
const SHA256_HEX = /^[0-9a-f]{64}$/

export function parseAllowlist(text) {
  const entries = []
  text.split(/\r?\n/).forEach((rawLine, index) => {
    if (!rawLine.trim() || rawLine.trimStart().startsWith('#')) return
    const where = `.public-check-allow line ${index + 1}`
    const [entryPath, rule, sha256, ...reasonParts] = rawLine.split('\t').map((field) => field.trim())
    const reason = reasonParts.join('\t').trim()
    if (!entryPath || !rule || !sha256 || !reason) {
      throw new Error(
        `${where}: expected "${ALLOWLIST_FORMAT}" (the old 3-column format without sha256 is no longer ` +
          'accepted; copy the sha256 that check:public prints with the finding)',
      )
    }
    if (!SHA256_HEX.test(sha256)) {
      throw new Error(`${where}: sha256 must be 64 lowercase hex characters (expected "${ALLOWLIST_FORMAT}")`)
    }
    entries.push({ path: entryPath, rule, sha256, reason })
  })
  return entries
}

// ---- CLI: git and file system access ----

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PERSONAL_PATTERNS_FILE = 'forensics/public-check.local.txt'
const ALLOWLIST_FILE = '.public-check-allow'
const GIT_MAX_BUFFER = 1024 * 1024 * 1024

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, maxBuffer: GIT_MAX_BUFFER })
}

function splitNulList(buffer) {
  return buffer.toString('utf8').split('\0').filter(Boolean)
}

function readOptionalText(relativePath) {
  try {
    return fs.readFileSync(path.join(ROOT, relativePath), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function loadPersonalPatterns() {
  const text = readOptionalText(PERSONAL_PATTERNS_FILE)
  if (text === null) {
    console.warn(`warning: ${PERSONAL_PATTERNS_FILE} not found; the personal-pattern rule is skipped`)
    return []
  }
  return parsePersonalPatterns(text)
}

function loadAllowlist() {
  const text = readOptionalText(ALLOWLIST_FILE)
  return text === null ? [] : parseAllowlist(text)
}

function collectWorktreeEntries() {
  const files = splitNulList(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']))
  const entries = []
  for (const file of new Set(files)) {
    try {
      entries.push({ path: file, content: fs.readFileSync(path.join(ROOT, file)) })
    } catch (error) {
      // Tracked-but-deleted files and directories (e.g. submodules) have nothing to scan.
      if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error
    }
  }
  return entries
}

function collectStagedEntries() {
  const files = splitNulList(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']))
  return files.map((file) => ({ path: file, content: git(['show', `:${file}`]) }))
}

function dedupeFindings(findings) {
  const seen = new Set()
  return findings.filter((finding) => {
    const key = `${finding.path}\t${finding.rule}\t${finding.detail}\t${finding.sha256}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function main() {
  const personalPatterns = loadPersonalPatterns()
  const allow = loadAllowlist()
  const entries = [...collectWorktreeEntries(), ...collectStagedEntries()]
  const findings = dedupeFindings(scanEntries(entries, { personalPatterns, allow }))

  if (findings.length === 0) {
    console.log(`check:public OK (${new Set(entries.map((entry) => entry.path)).size} files scanned)`)
    return
  }
  // The hash identifies the reviewed line (or file) for .public-check-allow without printing its text.
  for (const finding of findings) {
    console.log(`${finding.path}: [${finding.rule}] ${finding.detail} sha256=${finding.sha256}`)
  }
  console.log(`check:public FAILED: ${findings.length} finding(s)`)
  process.exitCode = 1
}

// Node resolves the main module through symlinks and junctions, so compare real paths. A plain
// path.resolve() comparison would silently skip main() (exit 0) when the script is run through a link.
function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
}

if (isMainModule()) {
  try {
    main()
  } catch (error) {
    console.error(`check:public error: ${error.message}`)
    process.exitCode = 2
  }
}
