// Builds the app's src/data/game-data.json payload from the two extractor outputs: master.json
// (heroes, synergies, milestone levels and combat style unlocks read from the game assets) and
// amounts.json (exact synergy and milestone amounts computed from the game's own code).
//
// Pure: no file or process access. Amounts are taken verbatim; a used cell without an amount is an
// error (MissingAmountError), never filled from a neighbouring slot.

/**
 * @typedef {object} BuildSource
 * @property {string} buildGuid
 * @property {string | null} steamBuildId
 * @property {string} unityVersion
 * @property {string | null} label
 */

/**
 * @typedef {object} GameDataPayload
 * @property {BuildSource} source
 * @property {number[]} rankOptions
 * @property {number[]} milestoneLevels
 * @property {Record<string, number>} combatStyleUnlockRanks combat style name to the rank that unlocks it
 * @property {Array<{ id: string, milestones: Array<{ level: number, effectName: string, baseAmount: number | null }> }>} heroes
 *   (plus the hero's name, text and numeric stats; see buildHero)
 * @property {Array<{ id: string, effectName: string, slot: number, requiredRank: number, baseAmount: number | null, memberIds: string[] }>} synergies
 *   merged: one record per (effect, member set), whoever owns it (the current recommendation engine reads these)
 * @property {OwnedSynergy[]} ownedSynergies one record per (owner, slot), in hero order then slot order
 */

/**
 * A synergy as the game holds it: in one slot of its owner hero, activated once per owner instance.
 * @typedef {object} OwnedSynergy
 * @property {string} id `<ownerHeroId>:<slot>:<effectName>`
 * @property {string} ownerHeroId the hero whose slot lists the synergy
 * @property {string[]} memberHeroIds the owner, then the partners in the slot's field order (a hero can repeat)
 * @property {number} slot
 * @property {number} requiredRank the rank tier of the slot (0 for the first tier); each member's own rank must reach it
 * @property {string} effectName
 * @property {'global' | 'personal'} scope from the effect name's suffix, as for the merged records (every
 *   HeroUpgrade member the game has carries one; only synthetic test names without a suffix give 'special')
 * @property {number} amount base amount of the (effect, slot) cell, the same value as the merged baseAmount
 */

const effectTokenLabels = {
  damage: 'Damage',
  attSpeed: 'Attack Speed',
  range: 'Range',
  critChance: 'Crit Chance',
  critDmg: 'Crit Damage',
  skillPower: 'Skill Power',
  skillDuration: 'Skill Duration',
  skillCd: 'Skill Cooldown',
  killGold: 'Kill Gold',
  killExp: 'Kill Exp',
  superCritChance: 'Super Crit Chance',
  superCritDmg: 'Super Crit Damage',
  ultraCritChance: 'Ultra Crit Chance',
  ultraCritDmg: 'Ultra Crit Damage',
  goldSuperChance: 'Gold Super Chance',
  goldSuperAmount: 'Gold Super Amount',
  goldUltraChance: 'Gold Ultra Chance',
  goldUltraAmount: 'Gold Ultra Amount',
  expSuperChance: 'Exp Super Chance',
  expSuperAmount: 'Exp Super Amount',
  expUltraChance: 'Exp Ultra Chance',
  expUltraAmount: 'Exp Ultra Amount',
  energySuperChance: 'Energy Super Chance',
  energySuperAmount: 'Energy Super Amount',
  energyUltraChance: 'Energy Ultra Chance',
  energyUltraAmount: 'Energy Ultra Amount',
  energyIncome: 'Energy Income',
  bossGold: 'Boss Gold',
  bossExp: 'Boss Exp',
  powerMageEnergy: 'Power Mage Energy',
  shadowRunes: 'Shadow Runes',
  alienTech: 'Alien Tech',
  ultraBossDmg: 'Ultra Boss Damage',
  battlepassExp: 'Battlepass Exp',
  wavePerkBonus: 'Wave Perk Bonus',
  bossDmg: 'Boss Damage',
  instantSkillChance: 'Instant Skill Chance',
  goblinHoarderGold: 'Goblin Hoarder Gold',
  instantSpell: 'Instant Spell',
  instantspell: 'Instant Spell',
}

function getScope(effectName) {
  if (effectName.endsWith('_global')) {
    return 'global'
  }

  if (effectName.endsWith('_personal')) {
    return 'personal'
  }

  return 'special'
}

function getBaseToken(effectName) {
  return effectName.replace(/_(global|personal)$/, '')
}

function getEffectFamily(effectName) {
  const baseToken = getBaseToken(effectName)
  const familyMap = [
    ['damage', 'damage'],
    ['attSpeed', 'attack-speed'],
    ['range', 'range'],
    ['critChance', 'crit'],
    ['critDmg', 'crit'],
    ['superCritChance', 'super-crit'],
    ['superCritDmg', 'super-crit'],
    ['ultraCritChance', 'ultra-crit'],
    ['ultraCritDmg', 'ultra-crit'],
    ['skillPower', 'skill'],
    ['skillDuration', 'skill'],
    ['skillCd', 'skill-cd'],
    ['killGold', 'gold-flat'],
    ['bossGold', 'gold-boss'],
    ['goldSuperChance', 'gold-super'],
    ['goldSuperAmount', 'gold-super'],
    ['goldUltraChance', 'gold-ultra'],
    ['goldUltraAmount', 'gold-ultra'],
    ['killExp', 'exp-flat'],
    ['bossExp', 'exp-boss'],
    ['expSuperChance', 'exp-super'],
    ['expSuperAmount', 'exp-super'],
    ['expUltraChance', 'exp-ultra'],
    ['expUltraAmount', 'exp-ultra'],
    ['energyIncome', 'energy-income'],
    ['energySuperChance', 'energy-super'],
    ['energySuperAmount', 'energy-super'],
    ['energyUltraChance', 'energy-ultra'],
    ['energyUltraAmount', 'energy-ultra'],
    ['powerMageEnergy', 'energy-special'],
    ['bossDmg', 'boss-damage'],
    ['ultraBossDmg', 'boss-damage'],
    ['battlepassExp', 'exp-special'],
    ['goblinHoarderGold', 'gold-special'],
    ['instantSkillChance', 'instant-skill'],
    ['instantSpell', 'instant-spell'],
    ['instantspell', 'instant-spell'],
    ['shadowRunes', 'utility'],
    ['alienTech', 'utility'],
    ['wavePerkBonus', 'utility'],
  ]

  for (const [prefix, family] of familyMap) {
    if (baseToken.startsWith(prefix)) {
      return family
    }
  }

  return 'misc'
}

function toLabel(effectName) {
  const baseToken = getBaseToken(effectName)
  const scope = getScope(effectName)
  const label = effectTokenLabels[baseToken] ?? baseToken.replaceAll('_', ' ')

  if (scope === 'special') {
    return label
  }

  return `${label} (${scope})`
}

function getTags(effectName) {
  const baseToken = getBaseToken(effectName)
  const lowerToken = baseToken.toLowerCase()
  const tags = new Set()

  if (
    lowerToken.includes('damage') ||
    lowerToken.includes('bossdmg') ||
    lowerToken.includes('ultrabossdmg') ||
    lowerToken.includes('skillpower') ||
    lowerToken.includes('range')
  ) {
    tags.add('dps')
  }

  if (lowerToken.includes('gold')) {
    tags.add('gold')
  }

  if (lowerToken.includes('attspeed')) {
    tags.add('attack-speed')
  }

  if (lowerToken.includes('energy')) {
    tags.add('energy')
  }

  if (lowerToken.includes('skillcd')) {
    tags.add('cooldown')
  }

  if (lowerToken.includes('crit')) {
    tags.add('crit')
  }

  if (
    lowerToken.includes('skill') ||
    lowerToken.includes('instantspell')
  ) {
    tags.add('skill')
  }

  if (lowerToken.includes('exp') || lowerToken.includes('battlepass')) {
    tags.add('exp')
  }

  if (tags.size === 0) {
    tags.add('utility')
  }

  return [...tags]
}

/** Thrown when a cell the master data uses has no amount in amounts.json. */
export class MissingAmountError extends Error {
  /** @param {string[]} cells every missing used cell, sorted, as `synergy:<effect>#<slot>` or `milestone:<effect>#<index>` */
  constructor(cells) {
    super(`No amount for ${cells.length} used cell(s): ${cells.join(', ')}`)
    this.name = 'MissingAmountError'
    this.cells = cells
  }
}

const cellName = (kind, effectName, position) => `${kind}:${effectName}#${position}`

// The amount of one cell, or null when amounts.json has no finite number for it.
function lookupAmount(amounts, kind, effectName, position) {
  const byEffect = amounts?.[kind]
  if (!byEffect || !Object.hasOwn(byEffect, effectName)) {
    return null
  }

  const byPosition = byEffect[effectName]
  if (!Object.hasOwn(byPosition, position)) {
    return null
  }

  const amount = byPosition[position]
  return Number.isFinite(amount) ? amount : null
}

// Only the build identity is carried over, so nothing else the caller holds (a local path) can leak in.
function buildSource(source) {
  const { buildGuid, steamBuildId = null, unityVersion, label = null } = source ?? {}
  for (const [name, value] of [['buildGuid', buildGuid], ['unityVersion', unityVersion]]) {
    if (typeof value !== 'string' || value === '') {
      throw new TypeError(`source.${name} must be a non-empty string`)
    }
  }

  return { buildGuid, steamBuildId, unityVersion, label }
}

function buildCombatStyleUnlockRanks(combatStyleUnlocks) {
  if (!Array.isArray(combatStyleUnlocks)) {
    throw new TypeError('master.combatStyleUnlocks is missing (expected [{ style, rankReq }, ...])')
  }

  return Object.fromEntries(combatStyleUnlocks.map((unlock) => [unlock.style, unlock.rankReq]))
}

// The level a hero's milestone unlocks at. A milestone without a level would read as unlocked in
// the app, so it is an error rather than null.
function milestoneLevel(milestoneLevels, hero, index) {
  const level = milestoneLevels[index]
  if (level === undefined || level === null) {
    throw new RangeError(
      `hero ${hero.id}: milestone #${index} has no level (master.milestoneRequiredLevels has ${milestoneLevels.length})`,
    )
  }

  return level
}

function buildHero(hero, milestoneLevels, amountFor) {
  return {
    id: hero.id,
    name: hero.name,
    rarity: hero.rarity,
    heroClassIndex: hero.heroClassIndex,
    baseCost: hero.baseCost,
    baseDpsRatio: hero.baseDpsRatio,
    baseAttSpeed: hero.baseAttSpeed,
    baseRangeRatio: hero.baseRangeRatio,
    baseCritChance: hero.baseCritChance,
    skillTitle: hero.skillTitle,
    skillPowerBonusEffect: hero.skillPowerBonusEffect,
    skillDurationTimeEffect: hero.skillDurationTimeEffect,
    baseSkillCooldownTime: hero.baseSkillCooldownTime,
    baseSkillActiveTime: hero.baseSkillActiveTime,
    milestones: hero.milestoneUpgrades.map((upgrade, index) => ({
      level: milestoneLevel(milestoneLevels, hero, index),
      effectName: upgrade.name,
      effectToken: getBaseToken(upgrade.name),
      effectFamily: getEffectFamily(upgrade.name),
      effectLabel: toLabel(upgrade.name),
      tags: getTags(upgrade.name),
      baseAmount: amountFor('milestone', upgrade.name, index),
    })),
  }
}

// Every hero lists the synergies it belongs to, so a synergy appears once per member; keep it once.
function buildSynergies(heroes, amountFor) {
  const synergyMap = new Map()
  for (const hero of heroes) {
    for (const synergy of hero.synergies) {
      const sortedHeroIds = [...synergy.memberIds].sort()
      const id = `${synergy.upgradeName}::${sortedHeroIds.join('+')}`
      if (!synergyMap.has(id)) {
        synergyMap.set(id, {
          id,
          effectName: synergy.upgradeName,
          effectToken: getBaseToken(synergy.upgradeName),
          effectFamily: getEffectFamily(synergy.upgradeName),
          effectLabel: toLabel(synergy.upgradeName),
          tags: getTags(synergy.upgradeName),
          scope: getScope(synergy.upgradeName),
          slot: synergy.slot,
          requiredRank: synergy.requiredRank === 0 ? 1 : synergy.requiredRank,
          baseAmount: amountFor('synergy', synergy.upgradeName, synergy.slot),
          memberIds: sortedHeroIds,
          memberNames: [...synergy.members].sort(),
          memberCount: sortedHeroIds.length,
        })
      }
    }
  }

  // An explicit locale keeps the order the same on every machine (the default follows the OS locale).
  return [...synergyMap.values()].sort((left, right) => {
    if (left.requiredRank !== right.requiredRank) {
      return left.requiredRank - right.requiredRank
    }

    if (left.memberCount !== right.memberCount) {
      return left.memberCount - right.memberCount
    }

    return left.effectLabel.localeCompare(right.effectLabel, 'en')
  })
}

// The master data lists each synergy under the hero whose slot holds it, so that hero is the owner.
// Members and rank come over unchanged: memberIds are the owner and the partners its slot points to,
// requiredRank is the tier of the slot read from the synergy cells (0 stays 0 here).
function buildOwnedSynergies(heroes, amountFor) {
  return heroes.flatMap((hero) =>
    hero.synergies.map((synergy) => ({
      id: `${hero.id}:${synergy.slot}:${synergy.upgradeName}`,
      ownerHeroId: hero.id,
      memberHeroIds: [...synergy.memberIds],
      slot: synergy.slot,
      requiredRank: synergy.requiredRank,
      effectName: synergy.upgradeName,
      scope: getScope(synergy.upgradeName),
      amount: amountFor('synergy', synergy.upgradeName, synergy.slot),
    })),
  )
}

/**
 * @param {object} input
 * @param {object} input.master master.json (see scripts/extract-master-data.py), with combatStyleUnlocks
 * @param {object} input.amounts amounts.json (`GameIl amounts`): only its `synergy` and `milestone` maps are read
 * @param {BuildSource} input.source identity of the game build the data comes from
 * @returns {GameDataPayload}
 * @throws {MissingAmountError} when a synergy or milestone cell the heroes use has no amount
 * @throws {RangeError} when a hero has more milestones than master.milestoneRequiredLevels has levels
 */
export function buildGameData({ master, amounts, source }) {
  const payloadSource = buildSource(source)
  const combatStyleUnlockRanks = buildCombatStyleUnlockRanks(master.combatStyleUnlocks)
  const milestoneLevels = [...master.milestoneRequiredLevels]

  const missingCells = new Set()
  const amountFor = (kind, effectName, position) => {
    const amount = lookupAmount(amounts, kind, effectName, position)
    if (amount === null) {
      missingCells.add(cellName(kind, effectName, position))
    }

    return amount
  }

  const heroes = master.heroes.map((hero) => buildHero(hero, milestoneLevels, amountFor))
  const synergies = buildSynergies(master.heroes, amountFor)
  const ownedSynergies = buildOwnedSynergies(master.heroes, amountFor)

  if (missingCells.size > 0) {
    throw new MissingAmountError([...missingCells].sort())
  }

  // ownedSynergies goes last, so the fields before it are written exactly as they were without it.
  return {
    source: payloadSource,
    rankOptions: [...master.rankOptions],
    milestoneLevels,
    combatStyleUnlockRanks,
    heroes,
    synergies,
    ownedSynergies,
  }
}
