// Turkish and English names of the weekly tasks, by member of the game's WeeklyTasks enum
// (pipeline/progress-model.json weeklyTasks members). The game titles each task with its own text
// (MissionsWeeklyCell_<member>_title); these short names follow the member names.
import type { Names } from './advisor-names'

export const WEEKLY_TASK_NAMES: Readonly<Record<string, Names>> = {
  reachWaveOnMap: { tr: 'Haritada dalgaya ulaş', en: 'Reach a wave on a map' },
  passTotalWaves: { tr: 'Dalga geç', en: 'Pass waves' },
  passWavesWithHero: { tr: 'Bir hero ile dalga geç', en: 'Pass waves with a hero' },
  passWavesWithSynergy: { tr: 'Bir hero sinerjisiyle dalga geç', en: "Pass waves with a hero's synergy" },
  killEnemies: { tr: 'Düşman öldür', en: 'Kill enemies' },
  killBosses: { tr: 'Boss öldür', en: 'Kill bosses' },
  killUltraBosses: { tr: 'Ultra boss öldür', en: 'Kill ultra bosses' },
  killsWithHeroType: { tr: 'Bir hero sınıfıyla öldür', en: 'Kills with a hero class' },
  killsWithSkills: { tr: "Skill'lerle öldür", en: 'Kills with skills' },
  killsWithSpells: { tr: 'Büyülerle öldür', en: 'Kills with spells' },
  killsWithCrit: { tr: "Crit'lerle öldür", en: 'Kills with crits' },
  debuffEnemies: { tr: 'Düşmanlara debuff ver', en: 'Debuff enemies' },
  buffHeroes: { tr: "Hero'lara buff ver", en: 'Buff heroes' },
  goldProcEnemies: { tr: "Altın proc'u", en: 'Gold procs' },
  expProcEnemies: { tr: "EXP proc'u", en: 'EXP procs' },
  energyProcWaves: { tr: "Enerji proc'lu dalga", en: 'Energy proc waves' },
  claimDailyGifts: { tr: 'Günlük hediye al', en: 'Claim daily gifts' },
  claimDailyTasks: { tr: 'Günlük görev al', en: 'Claim daily tasks' },
  buyUpgrades1: { tr: 'Upgrade al (1)', en: 'Buy upgrades (1)' },
  buyUpgrades2: { tr: 'Upgrade al (2)', en: 'Buy upgrades (2)' },
  automationResources: { tr: 'Otomasyon kaynakları', en: 'Automation resources' },
  automationPrestigeAndBossKills: { tr: 'Otomasyon: prestij ve boss', en: 'Automation: prestige and boss kills' },
  instantSkillAndSpells: { tr: 'Anında skill ve büyü', en: 'Instant skills and spells' },
  freeSkips: { tr: 'Bedava atlama', en: 'Free skips' },
  goldenUltraKills: { tr: 'Altın ultra öldürme', en: 'Golden ultra kills' },
  supremeBossKills: { tr: 'Supreme boss öldür', en: 'Supreme boss kills' },
}
