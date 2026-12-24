// Moving IL evidence from one game build to the next. The model tables cite the game's code as
// `Type::member IL_xxxx`; the obfuscator renames types and methods between builds, so after an
// update every cited name is looked up in the result of `GameIl il-map` (old name → new name).
// Only a method whose body did not change moves by itself (its IL offsets stay valid); every other
// one moves only once a person has re-read it and confirmed its new name.

/**
 * @typedef {{ name: string, similarity: number, callSites: number, votes?: number }} Candidate
 * @typedef {{
 *   status: string, new: string | null, candidates?: Candidate[], changedCallees?: string[],
 *   unplacedFields?: boolean, overloads?: Record<string, MapEntry>,
 * }} MapEntry
 * @typedef {{ types: Record<string, string>, methods: Record<string, MapEntry> }} IlMap
 */

// `Type::member`: the type may be dotted, generic (System.Collections.Generic.List`1) or nested
// (cl/cj, a coroutine's state machine); the member may be a constructor (.ctor). The look-behind keeps
// a ref from starting inside a longer word.
const REF = /(?<![\w.`/])([A-Za-z_][\w.`]*(?:\/[A-Za-z_<][\w.`<>]*)*)::([A-Za-z_.][\w`<>]*)/g

// Obfuscated game types have names of one to three lower-case letters (cl, ci, bt); a nested type
// belongs to the game when its outermost type does.
const GAME_TYPE = /^[a-z]{1,3}(?:\/|$)/

// Statuses whose new name holds without a person re-reading the code. A same-body match that uses an
// obfuscated field il-map could not place (unplacedFields) is not one of them: two fields of that
// type would read alike.
const SELF_MOVING = new Set(['identical', 'field', 'external'])

/**
 * Whether a map entry moves its ref by itself.
 * @param {MapEntry | undefined} entry
 */
export const movesByItself = (entry) => Boolean(entry && SELF_MOVING.has(entry.status) && entry.new && !entry.unplacedFields)

/**
 * Every `Type::member` ref in a text, sorted and without repeats.
 * @param {string} text
 * @returns {string[]}
 */
export function citedRefs(text) {
  const refs = new Set()
  for (const match of text.matchAll(REF)) refs.add(`${match[1]}::${match[2]}`)
  return [...refs].sort()
}

/**
 * The new name of one ref, or null when it may not move yet.
 * @param {string} ref
 * @param {IlMap} map
 * @param {Readonly<Record<string, string>>} confirmed
 * @returns {string | null}
 */
function newNameOf(ref, map, confirmed) {
  if (Object.hasOwn(confirmed, ref)) return confirmed[ref]
  const entry = Object.hasOwn(map.methods, ref) ? map.methods[ref] : undefined
  return movesByItself(entry) ? entry.new : null
}

/**
 * Rewrites every ref of a text to the new build in one pass, so a swap (aa → ab and ab → aa) stays
 * correct and everything else, layout and line endings included, stays byte for byte.
 * A ref the map does not move (a changed method nobody confirmed, an ambiguous or unknown member) or
 * a ref to an obfuscated type the map was not built from stays as it is and is listed in `unresolved`;
 * refs to types outside the game assembly that the map omits (System, UnityEngine, …) stay as they are.
 * @param {string} text
 * @param {IlMap} map
 * @param {Readonly<Record<string, string>>} confirmed  old ref → new ref, after a person re-read the code
 * @returns {{ text: string, unresolved: string[] }}
 */
export function remapText(text, map, confirmed) {
  const unresolved = new Set()
  const out = text.replace(REF, (whole, type) => {
    const moved = newNameOf(whole, map, confirmed)
    // A name with a parameter list (an overload of the new type) is one dump-il and the tables cannot use.
    if (moved !== null && !moved.includes('(')) return moved
    if (moved !== null) {
      unresolved.add(whole)
      return whole
    }
    // The map knows the ref and did not move it (changed, ambiguous, unknown, …), or the ref names an
    // obfuscated type the map was not built from: either way it waits for a person.
    if (Object.hasOwn(map.methods, whole) || GAME_TYPE.test(type)) unresolved.add(whole)
    return whole
  })
  return { text: out, unresolved: [...unresolved].sort() }
}

// Namespaces of other assemblies whose members a table may cite without the map knowing them.
const FOREIGN_NAMESPACES = /^(?:System|UnityEngine|CodeStage)\./

/**
 * The refs of a text the map does not know and remapText would leave as they are without a word: not
 * a game type, not confirmed, and outside System, UnityEngine and CodeStage (BigDouble::xxx by its short
 * name, a library type). A person decides what they are.
 * @param {string} text
 * @param {IlMap} map
 * @param {Readonly<Record<string, string>>} confirmed
 * @returns {string[]}
 */
export function foreignRefs(text, map, confirmed) {
  return citedRefs(text).filter((ref) => {
    const type = ref.slice(0, ref.lastIndexOf('::'))
    return !Object.hasOwn(map.methods, ref) && !Object.hasOwn(confirmed, ref) && !GAME_TYPE.test(type) && !FOREIGN_NAMESPACES.test(type)
  })
}

/**
 * Counts per status, for the report.
 * @param {IlMap} map
 * @param {readonly string[]} refs
 * @returns {Record<string, number>}
 */
export function statusCounts(map, refs) {
  const counts = {}
  for (const ref of refs) {
    const status = Object.hasOwn(map.methods, ref) ? map.methods[ref].status : 'notMapped'
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

/**
 * @typedef {{ ref: string, file: string, path: string, id: string | null }} RefLocation
 */

/**
 * Where a parsed table cites each ref: the JSON path of the string (or key) and the `id` of the
 * nearest enclosing object that has one.
 * @param {unknown} value
 * @param {string} file
 * @returns {RefLocation[]}
 */
export function refLocations(value, file) {
  const found = []
  const cite = (text, path, id) => {
    for (const ref of citedRefs(text)) found.push({ ref, file, path, id })
  }
  const walk = (node, path, id) => {
    if (typeof node === 'string') {
      cite(node, path, id)
    } else if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`, id))
    } else if (node && typeof node === 'object') {
      const ownId = typeof node.id === 'string' ? node.id : id
      for (const [key, item] of Object.entries(node)) {
        const keyPath = path ? `${path}.${key}` : key
        cite(key, keyPath, ownId)
        walk(item, keyPath, ownId)
      }
    }
  }
  walk(value, '', null)
  return found
}

/**
 * The refs whose body is the same but which reach a changed method, grouped by each changed callee,
 * biggest group first: re-reading one callee settles its whole group.
 * @param {IlMap} map
 * @param {readonly string[]} refs
 * @returns {{ callee: string, refs: string[] }[]}
 */
export function calleeGroups(map, refs) {
  const groups = new Map()
  for (const ref of refs) {
    const entry = Object.hasOwn(map.methods, ref) ? map.methods[ref] : undefined
    if (entry?.status !== 'calleesChanged') continue
    for (const callee of entry.changedCallees ?? []) {
      if (!groups.has(callee)) groups.set(callee, [])
      groups.get(callee).push(ref)
    }
  }
  return [...groups]
    .map(([callee, members]) => ({ callee, refs: [...members].sort() }))
    .sort((a, b) => b.refs.length - a.refs.length || (a.callee < b.callee ? -1 : a.callee > b.callee ? 1 : 0))
}

/**
 * The file name of a method's IL dump in the research folders: `<Type>__<method>.il.txt`, every `/`
 * of a nested type written `_` (the rule the IL-backed tests read dumps by, tests/helpers/goals-il.mjs).
 * @param {string} ref
 */
export const ilFileName = (ref) => `${ref.replaceAll('/', '_').replace('::', '__')}.il.txt`

/**
 * The `Type::method` an IL dump was made of, from its `METHOD <return type> <Type>::<name>(…)` header.
 * @param {string} text
 * @returns {string | null}
 */
export function refFromIlHeader(text) {
  const match = /^METHOD \S+ (\S+?)::([^(\s]+)\(/.exec(text)
  return match ? `${match[1]}::${match[2]}` : null
}

/**
 * The values of every `"buildGuid"` field of a table's text.
 * @param {string} text
 * @returns {string[]}
 */
export const buildGuids = (text) => [...text.matchAll(/"buildGuid"\s*:\s*"([^"]*)"/g)].map((match) => match[1])

/**
 * Every new-build name the map gives: each entry's new name and candidates, overloads included.
 * @param {IlMap} map
 * @returns {Set<string>}
 */
export function knownNewNames(map) {
  const names = new Set()
  const add = (entry) => {
    if (entry.new) names.add(entry.new)
    for (const candidate of entry.candidates ?? []) names.add(candidate.name)
    for (const overload of Object.values(entry.overloads ?? {})) add(overload)
  }
  for (const entry of Object.values(map.methods)) add(entry)
  return names
}

/**
 * Sets every `"buildGuid": "<old>"` field to the new build; any other text naming the old build stays.
 * @param {string} text
 * @param {string} oldGuid
 * @param {string} newGuid
 * @returns {{ text: string, count: number }}
 */
export function replaceBuildGuid(text, oldGuid, newGuid) {
  let count = 0
  const field = new RegExp(`("buildGuid"\\s*:\\s*")${oldGuid.replace(/[^0-9A-Za-z]/g, '\\$&')}(")`, 'g')
  const out = text.replace(field, (whole, before, after) => {
    count++
    return `${before}${newGuid}${after}`
  })
  return { text: out, count }
}

// How many places a ref's row lists before it says how many more there are.
const LISTED_LOCATIONS = 6
const LISTED_CANDIDATES = 3

/**
 * A ref's status as the report shows it: a same-body match with an unplaced field is set apart.
 * @param {IlMap} map
 * @param {string} ref
 */
export function reportStatus(map, ref) {
  const entry = Object.hasOwn(map.methods, ref) ? map.methods[ref] : undefined
  if (!entry) return 'notMapped'
  return entry.unplacedFields && SELF_MOVING.has(entry.status) ? `${entry.status} (unplacedFields)` : entry.status
}

const code = (text) => `\`${text}\``

function describeCandidates(entry) {
  const candidates = (entry?.candidates ?? []).slice(0, LISTED_CANDIDATES)
  if (candidates.length === 0) return entry?.new ? code(entry.new) : '–'
  // A field il-map could not place shows the votes of the methods that use it.
  const detail = (c) => (c.votes == null ? `${c.similarity}, ${c.callSites} calls` : `${c.votes} votes, ${c.callSites} uses`)
  return candidates.map((c) => `${code(c.name)} (${detail(c)})`).join('<br>')
}

function describeLocations(locations) {
  const shown = locations.slice(0, LISTED_LOCATIONS).map((l) => `${l.file}: ${code(l.path)}${l.id ? ` [${l.id}]` : ''}`)
  const more = locations.length - shown.length
  return [...shown, ...(more > 0 ? [`… ${more} more`] : [])].join('<br>')
}

function statusTable(map, refs) {
  const counts = {}
  for (const ref of refs) counts[reportStatus(map, ref)] = (counts[reportStatus(map, ref)] ?? 0) + 1
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([status, n]) => `| ${status} | ${n} |`)
  return ['| Status | Refs |', '| --- | ---: |', ...rows]
}

function fileTable(map, locations, openStatuses) {
  const perFile = new Map()
  for (const { file, ref } of locations) {
    if (movesByItself(map.methods[ref])) continue
    const status = reportStatus(map, ref)
    if (!perFile.has(file)) perFile.set(file, new Map())
    const refsOf = perFile.get(file)
    if (!refsOf.has(status)) refsOf.set(status, new Set())
    refsOf.get(status).add(ref)
  }
  const rows = [...perFile].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([file, refsOf]) => `| ${file} | ${openStatuses.map((s) => refsOf.get(s)?.size ?? 0).join(' | ')} |`)
  return [`| File | ${openStatuses.join(' | ')} |`, `| --- |${openStatuses.map(() => ' ---: |').join('')}`, ...rows]
}

function groupTable(map, calleeMap, refs) {
  const rows = calleeGroups(map, refs).map(({ callee, refs: members }) => {
    const entry = Object.hasOwn(calleeMap.methods, callee) ? calleeMap.methods[callee] : undefined
    const similarity = entry?.candidates?.[0]?.similarity ?? '–'
    const only = members.filter((ref) => map.methods[ref].changedCallees.length === 1).length
    return `| ${code(callee)} | ${entry?.status ?? 'not in map'} | ${similarity} | ${members.length} | ${only} | ${members.map(code).join(', ')} |`
  })
  return [
    '| Changed callee | Its status | Similarity | Refs | Only cause | Which |',
    '| --- | --- | ---: | ---: | ---: | --- |',
    ...rows,
  ]
}

function openRefSections(map, byRef, openStatuses) {
  const lines = []
  for (const status of openStatuses) {
    const refs = [...byRef.keys()].filter((ref) => reportStatus(map, ref) === status).sort()
    if (refs.length === 0) continue
    lines.push('', `### ${status} (${refs.length})`, '', '| Ref | New / candidates | changedCallees | Cited in |', '| --- | --- | --- | --- |')
    for (const ref of refs) {
      const entry = map.methods[ref]
      const callees = (entry?.changedCallees ?? []).map(code).join(', ') || '–'
      lines.push(`| ${code(ref)} | ${describeCandidates(entry)} | ${callees} | ${describeLocations(byRef.get(ref))} |`)
    }
  }
  return lines
}

/**
 * The evidence report: status counts over the refs the tables cite, the refs that need a person per
 * file, the calleesChanged refs grouped by their changed callee, and every ref that does not move by
 * itself with its candidates and the places that cite it.
 * @param {{ map: IlMap & { old?: object, new?: object, rounds?: number }, mapPath: string,
 *   locations: RefLocation[], calleeMap?: IlMap, title: string }} input
 * @returns {string}
 */
export function evidenceReport({ map, mapPath, locations, calleeMap = map, title }) {
  const byRef = new Map()
  for (const location of locations) {
    if (!byRef.has(location.ref)) byRef.set(location.ref, [])
    byRef.get(location.ref).push(location)
  }
  const refs = [...byRef.keys()].sort()
  const open = refs.filter((ref) => !movesByItself(map.methods[ref]))
  const openStatuses = [...new Set(open.map((ref) => reportStatus(map, ref)))].sort()
  const files = [...new Set(locations.map((l) => l.file))]
  return [
    `# ${title}`,
    '',
    `- Map: ${code(mapPath)}${map.rounds ? `, ${map.rounds} rounds` : ''}`,
    `- Evidence: ${refs.length} refs cited ${locations.length} times in ${files.length} files`,
    `- Move by themselves: ${refs.length - open.length} (identical, field, external without unplacedFields); need a person: ${open.length}`,
    '', '## Status counts', '', ...statusTable(map, refs),
    '', '## Refs that need a person, per file', '', ...fileTable(map, locations, openStatuses),
    '', '## calleesChanged groups', '',
    'A ref is settled once every changed callee of it has been re-read; "Only cause" counts the refs that callee alone holds back.', '',
    ...groupTable(map, calleeMap, refs),
    '', '## Refs that need a person', ...openRefSections(map, byRef, openStatuses),
    '',
  ].join('\n')
}
