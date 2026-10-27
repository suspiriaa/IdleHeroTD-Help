import fs from 'node:fs'
import path from 'node:path'

const savePath = path.join(process.cwd(), 'forensics', 'NewUserData.decoded.json')
const outPath = path.join(process.cwd(), 'forensics', 'NewUserData.heroes.json')

const heroIds = [
  'militia',
  'viking',
  'ninja',
  'assassin',
  'peacekeeper',
  'samurai',
  'paladin',
  'gladiator',
  'berserker',
  'chieftan',
  'champion',
  'warlord',
  'apprentice',
  'druid',
  'sorcerer',
  'witch',
  'wizard',
  'elementalist',
  'battlemage',
  'spelldancer',
  'skymage',
  'warlock',
  'templar',
  'necromancer',
  'scout',
  'hunter',
  'forester',
  'archer',
  'ranger',
  'arbalest',
  'sniper',
  'rogue',
  'ballista',
  'crusader',
  'captain',
  'warden',
  'praetorian',
  'titan',
  'sovereign',
  'dicemaster',
  'deadeye',
  'veteran',
]

const combatStyles = [
  'balanced',
  'attacker',
  'longshot',
  'skiller',
  'goldFarmer',
  'crowdControl',
  'expFarmer',
  'heavyHitter',
  'kingSlayer',
  'magus',
  'synergizer',
  'goldProducer',
  'expProducer',
  'economist',
  'legionnaire',
  'archmage',
  'goldFactory',
  'capitalist',
  'commander',
  'terminator',
  'tycoon',
  'expFactory',
  'grandArcanist',
  'industrialist',
  'commerceBaron',
  'annihilator',
  'businessMagnate',
  'grandMaster',
]

const statFields = [
  'numCards',
  'rank',
  'rankExp',
  'rankPoints',
  'rankDamage',
  'rankAttSpeed',
  'rankRange',
  'rankCritChance',
  'rankCritDmg',
  'rankSkillPower',
  'rankSkillCooldown',
  'rankKillGold',
  'rankKillExp',
  'rankSuperCritChance',
  'rankSuperCritDmg',
  'rankSuperGoldChance',
  'rankSuperGoldAmount',
  'rankUltraCritChance',
  'rankUltraCritDmg',
  'rankUltraGoldChance',
  'rankUltraGoldAmount',
  'rankSkillPower2',
  'rankHoarderGold',
  'rankProducerEnergy',
  'rankTrainerExp',
  'rankBossGold',
  'rankBossExp',
  'rankUltraBossDmg',
  'rankDamage2',
  'rankKillGold2',
  'rankKillExp2',
  'rankEnergyIncome',
  'rankSuperExpChance',
  'rankSuperExpAmount',
  'rankSuperEnergyChance',
  'rankSuperEnergyAmount',
  'level',
  'placementNum',
  'skillsUsed',
  'currRunFreeLevels',
]

function decodeObscuredInt(value) {
  if (
    value
    && typeof value === 'object'
    && Number.isInteger(value.currentCryptoKey)
    && Number.isInteger(value.hiddenValue)
  ) {
    return value.currentCryptoKey ^ value.hiddenValue
  }

  return value
}

function simplifyHero(hero) {
  const simplified = {
    heroId: heroIds[hero.heroId] ?? hero.heroId,
    heroIndex: hero.heroId,
    combatStyle: combatStyles[hero.combatStyle] ?? hero.combatStyle,
    combatStyleIndex: hero.combatStyle,
  }

  for (const field of statFields) {
    simplified[field] = decodeObscuredInt(hero[field])
  }

  return simplified
}

function parseHeroList(entries) {
  return entries.map((entry) => simplifyHero(JSON.parse(entry)))
}

function parsePresetMap(save) {
  const presetKeys = Object.keys(save).filter((key) => /^map\d+Preset\d+HeroData$/.test(key))
  const presets = {}

  for (const key of presetKeys) {
    presets[key] = parseHeroList(save[key])
  }

  return presets
}

const save = JSON.parse(fs.readFileSync(savePath, 'utf8'))

const payload = {
  meta: {
    playerName: save.playerName,
    lastVersionPlayed: save.lastVersionPlayed,
    onMapNum: save.onMapNum,
    onWaveNum: decodeObscuredInt(save.onWaveNum),
    playerLevel: decodeObscuredInt(save.playerLevel),
    topLevelKeyCount: Object.keys(save).length,
  },
  activeHeroes: parseHeroList(save.listHeroDataActive),
  heroPrefabs: parseHeroList(save.listHeroDataPrefabs),
  removedHeroes: parseHeroList(save.listHeroDataRemoved ?? []),
  presets: parsePresetMap(save),
}

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))

console.log(`Wrote: ${outPath}`)
console.log(`Active heroes: ${payload.activeHeroes.length}`)
console.log(`Hero prefabs: ${payload.heroPrefabs.length}`)
console.log(`Presets: ${Object.keys(payload.presets).length}`)
