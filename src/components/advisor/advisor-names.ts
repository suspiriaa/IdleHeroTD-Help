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
}
