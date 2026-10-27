// Checks a built game-data payload: structurally (every used cell has a numeric amount, every
// milestone has a level, every synergy a required rank, every hero numeric stats, every synergy
// member is a known hero, ...) and, when given, against the expectations recorded for the reviewed
// game build (pipeline/expectations.json). Pure: no file or process access.

/** @typedef {import('./build-game-data.mjs').GameDataPayload} GameDataPayload */

/**
 * @typedef {object} Expectations
 * @property {string} [buildGuid] the one build whose data has been reviewed
 * @property {number} [heroCount]
 * @property {number} [synergyCount]
 * @property {number} [milestoneLevelCount]
 * @property {number} [combatStyleCellCount]
 */

const COUNTED_EXPECTATIONS = [
  ['heroCount', (payload) => payload.heroes?.length ?? 0],
  ['synergyCount', (payload) => payload.synergies?.length ?? 0],
  ['milestoneLevelCount', (payload) => payload.milestoneLevels?.length ?? 0],
  ['combatStyleCellCount', (payload) => Object.keys(payload.combatStyleUnlockRanks ?? {}).length],
]

const PATH_LIKE = /[\\/]/

// The hero fields the app reads as numbers (the other hero fields are text or lists).
const HERO_NUMERIC_STATS = [
  'rarity',
  'heroClassIndex',
  'baseCost',
  'baseDpsRatio',
  'baseAttSpeed',
  'baseRangeRatio',
  'baseCritChance',
  'skillDurationTimeEffect',
  'baseSkillCooldownTime',
  'baseSkillActiveTime',
]

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

// A value as it appears in a message: strings quoted, everything else as String() shows it.
const show = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value))

// The distinct used cells without a numeric baseAmount. A synergy cell is (effect, slot); a
// milestone cell is (effect, index in the hero's milestones) and lists the heroes that use it.
function findMissingAmounts(payload) {
  const heroesByCell = new Map()
  const noteMissing = (cell, heroId) => {
    const heroIds = heroesByCell.get(cell) ?? []
    if (heroId !== undefined) {
      heroIds.push(heroId)
    }

    heroesByCell.set(cell, heroIds)
  }

  for (const synergy of payload.synergies ?? []) {
    if (!isFiniteNumber(synergy.baseAmount)) {
      noteMissing(`synergy:${synergy.effectName}#${synergy.slot}`)
    }
  }

  for (const hero of payload.heroes ?? []) {
    hero.milestones.forEach((milestone, index) => {
      if (!isFiniteNumber(milestone.baseAmount)) {
        noteMissing(`milestone:${milestone.effectName}#${index}`, hero.id)
      }
    })
  }

  return [...heroesByCell].map(([cell, heroIds]) =>
    heroIds.length > 0
      ? `${cell} has no numeric baseAmount (heroes: ${heroIds.join(', ')})`
      : `${cell} has no numeric baseAmount`,
  )
}

function findUnknownMembers(payload) {
  const knownHeroes = new Set((payload.heroes ?? []).map((hero) => hero.id))
  return (payload.synergies ?? []).flatMap((synergy) =>
    synergy.memberIds
      .filter((memberId) => !knownHeroes.has(memberId))
      .map((memberId) => `synergy ${synergy.id} lists unknown hero ${memberId}`),
  )
}

function findBadHeroStats(payload) {
  return (payload.heroes ?? []).flatMap((hero) =>
    HERO_NUMERIC_STATS.filter((stat) => !isFiniteNumber(hero[stat])).map(
      (stat) => `hero ${hero.id}: ${stat} is ${show(hero[stat])}, not a finite number`,
    ),
  )
}

// Grouped by milestone index, so a level missing for every hero is one message.
function findMissingMilestoneLevels(payload) {
  const heroesByIndex = new Map()
  for (const hero of payload.heroes ?? []) {
    hero.milestones.forEach((milestone, index) => {
      if (!isFiniteNumber(milestone.level)) {
        heroesByIndex.set(index, [...(heroesByIndex.get(index) ?? []), hero.id])
      }
    })
  }

  return [...heroesByIndex].map(
    ([index, heroIds]) => `milestone #${index} has no numeric level (heroes: ${heroIds.join(', ')})`,
  )
}

// Grouped by slot and value: the synergies of one slot share their rank.
function findBadRequiredRanks(payload) {
  const countByProblem = new Map()
  for (const synergy of payload.synergies ?? []) {
    if (!isFiniteNumber(synergy.requiredRank)) {
      const problem = `synergy slot ${synergy.slot}: requiredRank is ${show(synergy.requiredRank)}, not a finite number`
      countByProblem.set(problem, (countByProblem.get(problem) ?? 0) + 1)
    }
  }

  return [...countByProblem].map(([problem, count]) => `${problem} (${count} ${count === 1 ? 'synergy' : 'synergies'})`)
}

const isStrictlyAscending = (values) =>
  values.every((value, index) => isFiniteNumber(value) && (index === 0 || value > values[index - 1]))

function findBadLevelLists({ milestoneLevels, rankOptions }) {
  const errors = []

  if (!Array.isArray(milestoneLevels) || milestoneLevels.length === 0) {
    errors.push('milestoneLevels is empty')
  } else if (!milestoneLevels.every(isFiniteNumber)) {
    errors.push(`milestoneLevels has an entry that is not a finite number: [${milestoneLevels.map(show).join(', ')}]`)
  }

  if (!Array.isArray(rankOptions) || rankOptions.length === 0) {
    errors.push('rankOptions is empty')
  } else if (!isStrictlyAscending(rankOptions)) {
    errors.push(`rankOptions is not an ascending list of finite numbers: [${rankOptions.map(show).join(', ')}]`)
  }

  return errors
}

function validateStructure(payload) {
  const errors = []

  const sourcePaths = Object.entries(payload.source ?? {}).filter(([, value]) => typeof value === 'string' && PATH_LIKE.test(value))
  for (const [name] of sourcePaths) {
    errors.push(`source.${name} contains a filesystem path`)
  }

  errors.push(
    ...findMissingAmounts(payload),
    ...findUnknownMembers(payload),
    ...findBadHeroStats(payload),
    ...findMissingMilestoneLevels(payload),
    ...findBadRequiredRanks(payload),
    ...findBadLevelLists(payload),
  )

  if (Object.keys(payload.combatStyleUnlockRanks ?? {}).length === 0) {
    errors.push('combatStyleUnlockRanks is empty')
  }

  return errors
}

function validateExpectations(payload, expectations) {
  const errors = []

  if (expectations.buildGuid !== undefined && expectations.buildGuid !== payload.source?.buildGuid) {
    errors.push(
      `unreviewed build: source.buildGuid is ${payload.source?.buildGuid}, the reviewed build is ${expectations.buildGuid} ` +
        '(review the data and update pipeline/expectations.json)',
    )
  }

  for (const [name, count] of COUNTED_EXPECTATIONS) {
    const actual = count(payload)
    if (expectations[name] !== undefined && expectations[name] !== actual) {
      errors.push(`${name}: expected ${expectations[name]}, got ${actual}`)
    }
  }

  return errors
}

/**
 * @param {GameDataPayload} payload
 * @param {Expectations} [expectations] checked only for the fields it has
 * @returns {string[]} one message per problem; empty when the payload is valid
 */
export function validateGameData(payload, expectations) {
  return [...validateStructure(payload), ...(expectations ? validateExpectations(payload, expectations) : [])]
}
