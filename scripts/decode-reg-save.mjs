import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const regPath = path.join(process.cwd(), 'forensics', 'IdleHeroTD.reg')
const outDir = path.join(process.cwd(), 'forensics')
const outPath = path.join(outDir, 'NewUserData.decoded.json')

const buffer = fs.readFileSync(regPath)
const text = buffer[0] === 0xff && buffer[1] === 0xfe
  ? buffer.toString('utf16le')
  : buffer.toString('utf8')
const lines = text.split(/\r?\n/)
const startIndex = lines.findIndex((line) => line.startsWith('"NewUserData_h991587992"=hex:'))

if (startIndex === -1) {
  throw new Error('NewUserData entry not found in reg export')
}

const hexParts = []

for (let index = startIndex; index < lines.length; index += 1) {
  const line = lines[index]
  const payload = index === startIndex ? line.split('=hex:')[1] : line

  if (!payload) {
    break
  }

  const trimmed = payload.trim()
  const hasContinuation = trimmed.endsWith('\\')
  const normalized = trimmed.replace(/\\$/, '')

  if (!normalized) {
    break
  }

  hexParts.push(normalized)

  if (!hasContinuation) {
    break
  }
}

const hexBlob = hexParts
  .join('')
  .replace(/\s+/g, '')
  .replace(/,+$/g, '')

const bytes = Buffer.from(
  hexBlob
    .split(',')
    .filter(Boolean)
    .map((part) => Number.parseInt(part, 16)),
)

const encoded = bytes.toString('ascii').replace(/\0+$/g, '')
const zipped = Buffer.from(encoded, 'base64')
const json = zlib.gunzipSync(zipped).toString('utf8')

fs.writeFileSync(outPath, json)

console.log(`Encoded length: ${encoded.length}`)
console.log(`Decoded json length: ${json.length}`)
console.log(`Wrote: ${outPath}`)
