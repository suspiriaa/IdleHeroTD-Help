// The site is a static build that may be served under a sub-path (a project page such as
// https://<user>.github.io/<repo>/). These checks keep every URL relative to the page and keep the
// upgrade guide's cells out of the chunk the team screen loads first.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const ASSETS = path.join(DIST, 'assets')
const hasBuild = fs.existsSync(path.join(DIST, 'index.html'))
const needsBuild = hasBuild ? {} : { skip: 'requires a production build in dist/ (npm run build)' }

const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8')

/** The entry chunk index.html loads as a module script. */
function entryChunk() {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  const match = /<script type="module"[^>]*src="([^"]+)"/.exec(html)
  assert.ok(match, 'index.html loads one module script')
  return fs.readFileSync(path.join(DIST, match[1]), 'utf8')
}

test('vite uses a relative base so the site works under a sub-path', () => {
  assert.match(read('vite.config.ts'), /base:\s*'\.\/'/)
})

test('assetUrl builds every game picture path on the base URL, never from the site root', () => {
  const source = read('src/components/assets.ts')
  assert.match(source, /\$\{import\.meta\.env\.BASE_URL\}game-assets\//)
  assert.doesNotMatch(source, /['"`]\/game-assets/)
})

test('the built index.html refers to its scripts, styles and icon relatively', needsBuild, () => {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1])
  assert.ok(urls.length > 0, 'index.html refers to at least one file')
  for (const url of urls) {
    if (/^(?:https?:|data:|#)/.test(url)) continue
    assert.ok(!url.startsWith('/'), `${url} is relative to the page`)
  }
})

/** Cell names of upgrade-data.json that no other file the page bundles contains: they mark its cells in a chunk. */
function upgradeCellMarkers() {
  const upgradeData = JSON.parse(read('src/data/upgrade-data.json'))
  const others = [
    read('pipeline/upgrade-model.json'),
    read('src/data/game-data.json'),
    read('src/data/map-data.json'),
    read('src/i18n.ts'),
    ...fs.readdirSync(path.join(ROOT, 'pipeline', 'team-model')).map((name) => read(`pipeline/team-model/${name}`)),
  ]
  const names = Object.values(upgradeData.trees).flatMap((tree) => tree.cells.map((cell) => cell.cell))
  return [...new Set(names)].filter((name) => name.length >= 8 && others.every((text) => !text.includes(name)))
}

test('the game data sits in a chunk of its own, not in the entry chunk', needsBuild, () => {
  const markers = upgradeCellMarkers()
  assert.ok(markers.length >= 5, `enough cell names mark upgrade-data.json (${markers.length})`)
  const found = markers.filter((marker) => entryChunk().includes(marker))
  assert.deepEqual(found, [], 'the data loads from the game-data chunk, which stays cached when only the code changes')
  const chunks = fs.readdirSync(ASSETS).filter((name) => name.endsWith('.js'))
  const dataChunk = chunks.find((name) => name.startsWith('game-data-'))
  assert.ok(dataChunk, 'a game-data chunk exists')
  const data = fs.readFileSync(path.join(ASSETS, dataChunk), 'utf8')
  assert.ok(markers.every((marker) => data.includes(marker)), 'the upgrade cells are in the game-data chunk')
})

test('every chunk stays under its size ceiling', needsBuild, () => {
  // The data chunk may pass Vite's 500 kB warning (vite.config.ts raises the limit for it); every
  // other chunk must stay under the warning, so a code chunk that grows is noticed.
  const limitKb = Number(/DATA_CHUNK_LIMIT_KB\s*=\s*(\d+)/.exec(read('vite.config.ts'))?.[1])
  assert.ok(limitKb > 0, 'vite.config.ts names the data chunk limit')
  for (const name of fs.readdirSync(ASSETS).filter((file) => file.endsWith('.js'))) {
    const kb = fs.statSync(path.join(ASSETS, name)).size / 1000
    const ceiling = name.startsWith('game-data-') ? limitKb : 500
    assert.ok(kb < ceiling, `${name} is ${kb.toFixed(0)} kB, under ${ceiling} kB`)
  }
})

test('the guide screen has its own chunk, loaded when the guide opens', needsBuild, () => {
  const chunks = fs.readdirSync(ASSETS).filter((name) => name.endsWith('.js'))
  assert.ok(chunks.some((name) => name.startsWith('AdvisorScreen-')), 'an AdvisorScreen chunk exists')
  assert.ok(!entryChunk().includes('advisor__build'), "the guide's markup is not in the entry chunk")
})
