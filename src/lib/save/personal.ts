// Fields that identify the player or hold text the player typed (a nickname can end up in a preset
// name). They are removed from a decoded save right after parsing, before anything else reads it.

/** Identity, device and account integrity fields. */
const PERSONAL_FIELDS: ReadonlySet<string> = new Set([
  'playerName',
  'lastDeviceIdentifier',
  'banTriggers',
  'banReason',
  'successfulServerBan',
  'accCreationDate',
])

/** Names the player types: map presets, spell presets and perk priority presets. */
const TYPED_NAME_FIELD = /^(?:map\d+PresetNames|spellPresetNames|perkPriorityPresetName_\d+)$/

/** Lists of JSON strings with one hero each. Every hero carries the names of its attribute presets. */
const HERO_LIST_FIELD = /^(?:listHeroData(?:Prefabs|Active|Removed)|map\d+Preset\d+HeroData)$/
const HERO_PRESET_NAME_FIELDS: readonly string[] = ['presetName_p1', 'presetName_p2', 'presetName_p3']
const HERO_PRESET_NAME_MARK = 'presetName_p'

// An entry that cannot be read as one hero is emptied: the later read reports it as damaged, and no
// preset name text survives in it.
function withoutHeroPresetNames(entry: unknown): unknown {
  if (typeof entry !== 'string' || !entry.includes(HERO_PRESET_NAME_MARK)) return entry
  let hero: unknown
  try {
    hero = JSON.parse(entry)
  } catch {
    return ''
  }
  if (typeof hero !== 'object' || hero === null || Array.isArray(hero)) return ''
  return JSON.stringify(Object.fromEntries(Object.entries(hero).filter(([key]) => !HERO_PRESET_NAME_FIELDS.includes(key))))
}

/** A copy of a parsed save without personal fields and typed names. Anything that is not an object is returned as it is. */
export function dropPersonalData(parsed: unknown): unknown {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return parsed
  const kept = Object.entries(parsed).filter(([key]) => !PERSONAL_FIELDS.has(key) && !TYPED_NAME_FIELD.test(key))
  return Object.fromEntries(
    kept.map(([key, value]) => [key, HERO_LIST_FIELD.test(key) && Array.isArray(value) ? value.map(withoutHeroPresetNames) : value]),
  )
}
