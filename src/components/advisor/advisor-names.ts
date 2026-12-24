// Display names of the upgrade guide, Turkish and English. English upgrade names follow the
// game's own upgrade names (the `upgrade` field of the cells: "damage", "gold drop", "enemy hp
// skip chance", ...); the Turkish ones are short.
import type { Lang } from '../../i18n'

export type Names = Readonly<Record<Lang, string>>

/** Upgrade kinds: the part of a model upgrade id after the tree, without its trailing number. */
export const UPGRADE_KIND_NAMES: Readonly<Record<string, Names>> = {
  damage: { tr: 'Hasar', en: 'Damage' },
  gold: { tr: 'Altın', en: 'Gold Drop' },
  enemyHp: { tr: 'Düşman HP', en: 'Enemy HP' },
  enemyHpSkip: { tr: 'HP atlama şansı', en: 'Enemy HP Skip Chance' },
  enemyHpScaling: { tr: 'Düşman HP ölçeği', en: 'Enemy HP Scaling' },
  heroLevelCost: { tr: 'Hero seviye maliyeti', en: 'Hero Level Cost' },
  damageProgressive: { tr: 'Hasar (artan)', en: 'Damage (Progressive)' },
  goldProgressive: { tr: 'Altın (artan)', en: 'Gold Drop (Progressive)' },
}

export const TREE_NAMES: Readonly<Record<string, Names>> = {
  research: { tr: 'Araştırma', en: 'Research' },
  prestige: { tr: 'Prestij', en: 'Prestige' },
  tech: { tr: 'Tech', en: 'Tech' },
  supremeTech: { tr: 'Supreme Tech', en: 'Supreme Tech' },
  tournament: { tr: 'Turnuva', en: 'Tournament' },
  weekly: { tr: 'Haftalık', en: 'Weekly' },
  ultimus: { tr: 'Ultimus', en: 'Ultimus' },
  gems: { tr: 'Gem', en: 'Gems' },
  mastery: { tr: 'Mastery', en: 'Mastery' },
}

export const CURRENCY_NAMES: Readonly<Record<string, Names>> = {
  gold: { tr: 'Altın', en: 'Gold' },
  energy: { tr: 'Enerji', en: 'Energy' },
  exp: { tr: 'EXP', en: 'EXP' },
  gems: { tr: 'Gem', en: 'Gems' },
  prestigePoints: { tr: 'Prestij puanı', en: 'Prestige points' },
  tech: { tr: 'Tech puanı', en: 'Tech points' },
  techSupreme: { tr: 'Supreme tech puanı', en: 'Supreme tech points' },
  tournamentPoints: { tr: 'Turnuva puanı', en: 'Tournament points' },
  tickets: { tr: 'Bilet', en: 'Tickets' },
  tokensBlue: { tr: 'Mavi jeton', en: 'Blue tokens' },
  tokensRed: { tr: 'Kırmızı jeton', en: 'Red tokens' },
  tokensGreen: { tr: 'Yeşil jeton', en: 'Green tokens' },
  tokensSupreme: { tr: 'Supreme jeton', en: 'Supreme tokens' },
  masteryPoints: { tr: 'Mastery puanı', en: 'Mastery points' },
}

/** The English name of one of a currency whose name is a plural ("1 gem"); Turkish keeps the name as it is. */
export const CURRENCY_ONE_EN: Readonly<Record<string, string>> = {
  gems: 'Gem',
  prestigePoints: 'Prestige point',
  tech: 'Tech point',
  techSupreme: 'Supreme tech point',
  tournamentPoints: 'Tournament point',
  tickets: 'Ticket',
  tokensBlue: 'Blue token',
  tokensRed: 'Red token',
  tokensGreen: 'Green token',
  tokensSupreme: 'Supreme token',
  masteryPoints: 'Mastery point',
}

/** The game's HeroClass enum: melee, mage, range (by::zm stores 0, 1, 2 as ultimusClass). */
export const HERO_CLASS_NAMES: ReadonlyArray<Names> = [
  { tr: 'Yakın dövüş', en: 'Melee' },
  { tr: 'Büyücü', en: 'Mage' },
  { tr: 'Menzilli', en: 'Ranged' },
]

/** Save fields and derived values the ban rules compare. */
export const BAN_FIELD_NAMES: Readonly<Record<string, Names>> = {
  statMoneySpent: { tr: 'Gerçek para harcaması', en: 'Real money spent' },
  statDailyGiftsClaimed: { tr: 'Alınan günlük hediye', en: 'Daily gifts claimed' },
  statHighestWave: { tr: 'En iyi dalga', en: 'Best wave' },
  statHighestHeroLevel: { tr: 'En yüksek hero seviyesi', en: 'Highest hero level' },
  statMostEnergyHeld: { tr: 'En çok tutulan enerji', en: 'Most energy held' },
  resGems: { tr: 'Gem bakiyesi', en: 'Gem balance' },
  statGemsSpent: { tr: 'Harcanan gem', en: 'Gems spent' },
  playerLevel: { tr: 'Oyuncu seviyesi', en: 'Player level' },
  heroRankSum: { tr: 'Hero rank toplamı', en: 'Sum of hero ranks' },
  'resGold_big.exponent': { tr: 'Altın bakiyesinin üssü', en: 'Gold balance exponent' },
  resGold_big: { tr: 'Altın bakiyesi', en: 'Gold balance' },
  resTechPts: { tr: 'Tech puanı bakiyesi', en: 'Tech point balance' },
  resTournPts: { tr: 'Turnuva puanı bakiyesi', en: 'Tournament point balance' },
  resWeeklyTickets: { tr: 'Bilet bakiyesi', en: 'Ticket balance' },
  baseEnemyHp_big: { tr: 'Düşman HP', en: 'Enemy HP' },
  ticketRankExp1: { tr: 'Haftalık rank exp 1 seviyesi', en: 'Weekly rank exp 1 level' },
  killExpFlat: { tr: 'Öldürme başına exp', en: 'Exp per kill' },
  maxRankBeforeAscension: { tr: 'Ascension öncesi en yüksek rank', en: 'Highest rank before ascension' },
  iapDamage: { tr: 'Mağaza hasar paketi', en: 'Store damage pack' },
  iapKillGold: { tr: 'Mağaza altın paketi', en: 'Store gold pack' },
  iapKillExp: { tr: 'Mağaza exp paketi', en: 'Store exp pack' },
  iapPrestigePower: { tr: 'Mağaza prestij paketi', en: 'Store prestige pack' },
  iapBattlepassExp: { tr: 'Mağaza battle pass exp paketi', en: 'Store battle pass exp pack' },
  gemsPrestigePower: { tr: 'Gem prestige power seviyesi', en: 'Gems prestige power level' },
  statTimePlayed: { tr: 'Oynama süresi', en: 'Time played' },
  gameSpeedNormal: { tr: 'Oyun hızı', en: 'Game speed' },
  gameSpeedWithTempEffects: { tr: 'Geçici etkili oyun hızı', en: 'Game speed with temporary effects' },
  timeScale: { tr: 'Zaman ölçeği', en: 'Time scale' },
  cellLevel: { tr: 'Hücre seviyesi', en: 'Cell level' },
}

/** Short names of the guard terms of ban rules, for the one-line bracket ("while daily gifts < 10 and ..."). */
export const BRACKET_FIELD_NAMES: Readonly<Record<string, Names>> = {
  statDailyGiftsClaimed: { tr: 'günlük hediye', en: 'daily gifts' },
  statMoneySpent: { tr: 'harcama', en: 'money spent' },
  statHighestWave: { tr: 'en iyi dalga', en: 'best wave' },
  statTimePlayed: { tr: 'oynama süresi', en: 'time played' },
}

/** A note under a spend statistic: what else in the game adds to it. */
export const SPEND_NOTES: Readonly<Record<string, Names>> = {
  statGemsSpent: { tr: 'Oyundaki diğer gem harcamaları da bu sayıya eklenir', en: 'Any other gem spending in the game counts too' },
}

/**
 * Systems the model leaves out, keyed by the start of their model entry (the text before the first
 * colon or parenthesis), so a longer note in the model keeps its name.
 */
export const NOT_MODELLED_NAMES: Readonly<Record<string, Names>> = {
  runes: { tr: 'Runeler: rastgele düşer, satın alınmaz', en: 'Runes: random drops, not bought' },
  'rune master upgrades': { tr: "Rune master upgrade'leri", en: 'Rune master upgrades' },
  'map perks and map placement slots': { tr: "Harita perk'leri ve yerleşim slotları", en: 'Map perks and placement slots' },
  'hero attributes and ascension': { tr: "Hero attribute'ları ve ascension", en: 'Hero attributes and ascension' },
  spells: { tr: 'Büyüler', en: 'Spells' },
  'leaderboard icons': { tr: 'Liderlik ikonları', en: 'Leaderboard icons' },
  workshop: { tr: 'Workshop', en: 'Workshop' },
  automation: { tr: 'Otomasyon', en: 'Automation' },
  'wave perks': { tr: "Dalga perk'leri: yalnızca o koşuda geçerli", en: 'Wave perks: they last one run' },
  'crit and attack speed': { tr: 'Kritik ve saldırı hızı: hero başına durum ister', en: 'Crit and attack speed: they need per-hero state' },
  'income upgrades': {
    tr: "Gelir upgrade'leri: enerji, exp, prestij ve jeton geliri (dolaylı etki)",
    en: 'Income upgrades: energy, exp, prestige power and token rewards (indirect effect)',
  },
  'numeric effect of enemy shields': {
    tr: 'Düşman kalkanının sayısal etkisi: kart yalnızca uyarır',
    en: 'Numeric effect of enemy shields: the card only warns',
  },
  'supreme tech bonus cells': {
    tr: "Supreme tech bonus hücreleri: tech upgrade'lerinin girdisi, tek başına önerilmez",
    en: 'Supreme tech bonus cells: inputs of the tech upgrades, not recommended alone',
  },
  'divine procs': {
    tr: "Divine proc'lar: divine kritik hero başına durum ister, divine altın/exp/enerji gelirdir; hepsi 70000. dalgada açılır",
    en: 'Divine procs: divine crit needs per-hero state, divine gold/exp/energy is income; all open at wave 70000',
  },
  'synergy and milestone bonus cells': {
    tr: 'Sinerji ve milestone bonus hücreleri: takımın sinerji ve milestone tutarlarını artırır, takım motorunda hesaplanır',
    en: "Synergy and milestone bonus cells: they raise the team's synergy and milestone amounts, counted by the team engine",
  },
  runtimeHeroStatBanChecks: {
    tr: 'Oyunun çalışırken hero istatistiklerine baktığı ban kontrolleri (hasar, saldırı hızı, yetenek süresi)',
    en: "The game's run-time ban checks on hero stats (damage, attack speed, skill cooldown)",
  },
}

/** Assumptions behind the numbers; an id that carries a list after a colon has `{list}` in its text. */
export const ASSUMPTION_NAMES: Readonly<Record<string, Names>> = {
  damageLimitedAtBest: {
    tr: 'Hesap, en iyi dalganda hasar sınırında olduğunu varsayar',
    en: 'Assumes you are damage-limited at your best wave',
  },
  expectedSkip: {
    tr: 'HP atlama şansı ortalama etkisiyle hesaplanır',
    en: 'The HP skip chance counts with its average effect',
  },
  rateOnlyForEnergy: {
    tr: "Saatlik oran yalnızca enerji için save'de var; diğer paralarda yalnızca bakiye harcanır",
    en: 'Only energy has an hourly rate in the save; other currencies spend their balance only',
  },
  rateOnlyFor: {
    tr: "Saatlik oran yalnızca şu paralar için save'de var: {list}",
    en: 'Only these currencies have an hourly rate in the save: {list}',
  },
  noRates: {
    tr: "Save'de saatlik oran yok; yalnızca bakiyeler harcanır",
    en: 'The save has no hourly rates; only balances are spent',
  },
  runtimeBanRulesSkipped: {
    tr: 'Yalnızca oyun çalışırken görülen değerlere bakan ban kuralları kontrol edilmedi: {list}',
    en: 'Ban rules that read values only the running game has were not checked: {list}',
  },
  banRulesWithoutData: {
    tr: 'Verisi sitede olmayan ban kuralları kontrol edilmedi: {list}',
    en: 'Ban rules without data on this site were not checked: {list}',
  },
  overMaxModelledCellsOnly: {
    tr: "Seviye üst sınırı kuralları yalnızca hesaba katılan upgrade'ler için kontrol edildi",
    en: 'Level cap rules were checked for the modelled upgrades only',
  },
}

/**
 * Ban rules of the game by family (`banRules[*].id` in the model): the numbered brackets of one check
 * share a name. The first pattern that matches names the rule.
 */
export const BAN_RULE_GROUPS: ReadonlyArray<readonly [RegExp, Names]> = [
  [/^Spend(\d+)$/, { tr: 'Gerçek para harcama kontrolü', en: 'Real money spend check' }],
  [/^Wave(\d+|_)$/, { tr: 'En iyi dalga kontrolü', en: 'Best wave check' }],
  [/^(Hero\d+|HLevel_\d+)$/, { tr: 'Hero seviye kontrolü', en: 'Hero level check' }],
  [/^Energy(\d+|_99)$/, { tr: 'Enerji kontrolü', en: 'Energy check' }],
  [/^Gems(\d+|_99)$/, { tr: 'Gem bakiye kontrolü', en: 'Gem balance check' }],
  [/^(GemsUpg\d+|GemsSpent)$/, { tr: 'Gem harcama kontrolü', en: 'Gem spend check' }],
  [/^GemUpg_99$/, { tr: 'Gem prestige power kontrolü', en: 'Gems prestige power check' }],
  [/^PlayerLvl\d+$/, { tr: 'Oyuncu seviyesi kontrolü', en: 'Player level check' }],
  [/^(Ranks\d+|1Rank_99)$/, { tr: 'Rank kontrolü', en: 'Rank check' }],
  [/^Gold_(99)?$/, { tr: 'Altın kontrolü', en: 'Gold check' }],
  [/^TechPts99$/, { tr: 'Tech puanı kontrolü', en: 'Tech point check' }],
  [/^TournPts99$/, { tr: 'Turnuva puanı kontrolü', en: 'Tournament point check' }],
  [/^Tickets99$/, { tr: 'Bilet kontrolü', en: 'Ticket check' }],
  [/^EnemyHp99$/, { tr: 'Düşman HP kontrolü', en: 'Enemy HP check' }],
  [/^WeeklyExp99$/, { tr: 'Haftalık rank exp kontrolü', en: 'Weekly rank exp check' }],
  [/^Iaps_99_(all|any)$/, { tr: 'Mağaza paketi kontrolü', en: 'Store pack check' }],
  [/^(GS_Normal|GS_Adjusted|Time)$/, { tr: 'Oyun hızı kontrolü', en: 'Game speed check' }],
  [/^OverMax_Spells$/, { tr: 'Büyü seviye kontrolü', en: 'Spell level check' }],
  [/^OverMax_(Research|Prestige|Tourn|Weekly|Ultimus)$/, { tr: 'Upgrade seviye üst sınırı kontrolü', en: 'Upgrade level cap check' }],
]
