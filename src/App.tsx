import { useMemo, useState } from 'react'
import gameDataJson from './data/game-data.json'
import { getAvailableSynergies, getHeroMilestonePreview, selectBestRecommendation } from './lib/team-builder'
import type { EffectKey, GameDataset, SynergyRecord } from './lib/types'

const gameData = gameDataJson as GameDataset

const effectOptions: Array<{ key: EffectKey; label: string; description: string }> = [
  { key: 'dps', label: 'DPS', description: 'Damage, crit damage, boss damage ve range odakli yollar' },
  { key: 'gold', label: 'Gold', description: 'Gold odakli ekonomi yolu' },
  { key: 'attack-speed', label: 'Attack Speed', description: 'Attack speed odakli tek en mantikli yol' },
  { key: 'energy', label: 'Energy', description: 'Energy icinde tek en mantikli alt yol otomatik secilir' },
  { key: 'cooldown', label: 'Cooldown', description: 'Skill cooldown odakli yol' },
  { key: 'crit', label: 'Crit', description: 'Crit chance ve crit damage odakli yol' },
  { key: 'skill', label: 'Skill', description: 'Skill power, duration ve instant spell odakli yol' },
  { key: 'exp', label: 'Exp', description: 'Exp odakli yol' },
]

function getScopeLabel(scope: SynergyRecord['scope']) {
  if (scope === 'global') {
    return 'Global'
  }

  if (scope === 'personal') {
    return 'Personal'
  }

  return 'Special'
}

function formatTags(tags: string[]) {
  return tags.join(' / ')
}

function formatAmount(value: number | null) {
  return value === null ? 'unknown' : String(value)
}

export function App() {
  const heroRankOptions = useMemo(
    () =>
      [...new Set([...gameData.rankOptions, ...gameData.milestoneLevels, 4000])]
        .filter((value) => value >= 1)
        .sort((left, right) => left - right),
    [],
  )
  const [selectedRank, setSelectedRank] = useState(gameData.rankOptions[1] ?? gameData.rankOptions[0])
  const [selectedMilestoneLevel, setSelectedMilestoneLevel] = useState(
    gameData.milestoneLevels[Math.min(4, gameData.milestoneLevels.length - 1)] ?? gameData.milestoneLevels[0],
  )
  const [selectedHeroRankCap, setSelectedHeroRankCap] = useState(
    heroRankOptions.includes(250) ? 250 : (heroRankOptions[0] ?? 1),
  )
  const [selectedEffect, setSelectedEffect] = useState<EffectKey>('dps')

  const bestRecommendation = useMemo(
    () => selectBestRecommendation(gameData, selectedRank, selectedEffect, selectedMilestoneLevel, selectedHeroRankCap),
    [selectedEffect, selectedHeroRankCap, selectedMilestoneLevel, selectedRank],
  )

  const milestonePreview = bestRecommendation
    ? getHeroMilestonePreview(
        gameData.heroes,
        bestRecommendation.recommendationPack.recommendation.teamHeroIds,
        selectedEffect,
        selectedMilestoneLevel,
      )
    : []

  const availableCount = getAvailableSynergies(gameData.synergies, selectedRank).length
  const effectLabel = effectOptions.find((option) => option.key === selectedEffect)?.label ?? selectedEffect

  return (
    <div className="app-shell">
      <div className="ambient ambient-left" />
      <div className="ambient ambient-right" />

      <header className="hero-panel">
        <div className="hero-copy">
          <p className="eyebrow">Idle Hero TD Master Planner</p>
          <h1>Etkiyi sec, program sana tek bir mantikli yol ve 10 slotluk preset versin.</h1>
          <p className="lead">
            Artik bir effect icin birden fazla yol listelemiyoruz. Program, secilen rank icinde ayni
            hedefe giden alt yollar arasindan matematiksel olarak en mantikli cekirdegi seciyor,
            sonra bunu 10 slotluk preset'e tamamliyor. Gerekirse duplicate hero da acikca belirtiyor.
          </p>
        </div>

        <section className="summary-card">
          <p className="summary-label">Live Game Snapshot</p>
          <ul className="summary-list">
            <li>Gercek hero sayisi: {gameData.heroes.length}</li>
            <li>Normalize synergy sayisi: {gameData.synergies.length}</li>
            <li>Secili rank: {selectedRank}</li>
            <li>Secili milestone: {selectedMilestoneLevel}</li>
            <li>Hero max rank cap: {selectedHeroRankCap}</li>
            <li>Secili etki: {effectLabel}</li>
            <li>Bu rankta acilan toplam synergy: {availableCount}</li>
          </ul>
        </section>
      </header>

      <main className="planner-layout">
        <section className="panel browser-panel">
          <div className="panel-heading">
            <p className="section-kicker">Filtreler</p>
            <h2>Rank ve hedefini sec</h2>
          </div>

          <div className="filter-form">
            <label className="filter-field">
              <span className="filter-label">Rank</span>
              <select
                className="filter-select"
                value={selectedRank}
                onChange={(event) => setSelectedRank(Number(event.target.value))}
              >
                {gameData.rankOptions.map((rank) => (
                  <option key={rank} value={rank}>
                    Rank {rank}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-field">
              <span className="filter-label">Milestone</span>
              <select
                className="filter-select"
                value={selectedMilestoneLevel}
                onChange={(event) => setSelectedMilestoneLevel(Number(event.target.value))}
              >
                {gameData.milestoneLevels.map((level) => (
                  <option key={level} value={level}>
                    Milestone {level}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-field">
              <span className="filter-label">Hero Rank Cap</span>
              <select
                className="filter-select"
                value={selectedHeroRankCap}
                onChange={(event) => setSelectedHeroRankCap(Number(event.target.value))}
              >
                {heroRankOptions.map((level) => (
                  <option key={level} value={level}>
                    Hero Rank {level}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="panel-heading top-gap-small">
            <p className="section-kicker">Etki</p>
            <h2>Program tek hedef secsin</h2>
          </div>

          <div className="effect-grid">
            {effectOptions.map((effect) => (
              <button
                key={effect.key}
                type="button"
                className={effect.key === selectedEffect ? 'filter-chip active' : 'filter-chip'}
                onClick={() => setSelectedEffect(effect.key)}
                title={effect.description}
              >
                {effect.label}
              </button>
            ))}
          </div>

          <div className="selection-strip top-gap-small">
            <span>Rank {selectedRank}</span>
            <span>Milestone {selectedMilestoneLevel}</span>
            <span>Hero Rank {selectedHeroRankCap}</span>
            <span>{effectLabel}</span>
          </div>

          <div className="panel-heading top-gap-small">
            <p className="section-kicker">Secilen Yol</p>
            <h2>Programin en mantikli gordugu alt yol</h2>
          </div>

          {bestRecommendation ? (
            <article className="detail-card">
              <p className="detail-kicker">
                Rank {bestRecommendation.targetSynergy.requiredRank} / Slot {bestRecommendation.targetSynergy.slot}
              </p>
              <strong className="detail-amount">{bestRecommendation.targetSynergy.effectLabel}</strong>
              <p className="detail-text">{bestRecommendation.targetSynergy.memberNames.join(', ')}</p>
                <p className="detail-text">
                  Scope: {getScopeLabel(bestRecommendation.targetSynergy.scope)} / Base amount:{' '}
                  {formatAmount(bestRecommendation.targetSynergy.baseAmount)}
                </p>
              <p className="detail-text">Hesapta acik kabul edilen milestone siniri: {selectedMilestoneLevel}</p>
              <p className="detail-text">Combat style icin hero rank cap: {selectedHeroRankCap}</p>
              <p className="detail-text">Etiketler: {formatTags(bestRecommendation.targetSynergy.tags)}</p>
            </article>
          ) : (
            <div className="empty-state">Bu rankta secili etki icin uygun yol bulunamadi.</div>
          )}
        </section>

        <section className="panel details-panel">
          {bestRecommendation ? (
            <>
              <div className="panel-heading">
                <p className="section-kicker">4. 10 Slot Preset</p>
                
                <h2>{effectLabel} icin tek onerilen preset</h2>
              </div>

              <div className="detail-section">
                <h3>Neden bu yol</h3>
                <div className="reason-list">
                  {bestRecommendation.recommendationPack.recommendation.reasoning.map((reason) => (
                    <p className="detail-card reason-card" key={reason}>
                      {reason}
                    </p>
                  ))}
                </div>
              </div>

              {bestRecommendation.recommendationPack.recommendation.familyBreakdown?.energy ? (
                <div className="detail-section">
                  <h3>Energy Breakdown</h3>
                  <div className="support-grid">
                    <article className="detail-card">
                      <p className="detail-kicker">Passive</p>
                      <strong className="detail-amount">
                        Income {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.income}
                      </strong>
                      <p className="detail-text">
                        Special: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.special}
                      </p>
                      <p className="detail-text">
                        Hero hook: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.heroHookValue}
                      </p>
                      <p className="detail-text">
                        Repeat penalty:{' '}
                        {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.repeatedStackPenalty ?? 0}
                      </p>
                      <p className="detail-text">
                        Slot cost:{' '}
                        {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.duplicateOpportunityPenalty ?? 0}
                      </p>
                      {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.heroHooks.map((entry) => (
                        <p className="detail-text" key={`energy-hook-${entry.heroName}`}>
                          {entry.heroName}: {entry.value}
                        </p>
                      ))}
                    </article>

                    <article className="detail-card">
                      <p className="detail-kicker">Super</p>
                      <strong className="detail-amount">
                        EV {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.superExpected}
                      </strong>
                      <p className="detail-text">
                        Chance: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.superChance}
                      </p>
                      <p className="detail-text">
                        Amount: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.superAmount}
                      </p>
                    </article>

                    <article className="detail-card">
                      <p className="detail-kicker">Ultra</p>
                      <strong className="detail-amount">
                        EV {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.ultraExpected}
                      </strong>
                      <p className="detail-text">
                        Chance: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.ultraChance}
                      </p>
                      <p className="detail-text">
                        Amount: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.ultraAmount}
                      </p>
                    </article>

                    <article className="detail-card">
                      <p className="detail-kicker">Total</p>
                      <strong className="detail-amount">
                        EV {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.totalExpectedValue}
                      </strong>
                      <p className="detail-text">
                        Weighted bonus: {bestRecommendation.recommendationPack.recommendation.familyBreakdown.energy.weightedBonus}
                      </p>
                    </article>
                  </div>
                </div>
              ) : null}

              <div className="detail-section">
                <h3>10 slot dagilimi</h3>
                <div className="team-grid">
                  {bestRecommendation.recommendationPack.recommendation.presetEntries.map((entry) => (
                    <article className="team-card" key={entry.heroId}>
                      <strong>{entry.heroName}</strong>
                      <p>{entry.count > 1 ? `Preset icinde x${entry.count}` : 'Tek kopya yeterli'}</p>
                      <p>{entry.combatStyle ? `Auto style: ${entry.combatStyle}` : 'Auto style hazirlaniyor'}</p>
                    </article>
                  ))}
                </div>
              </div>

              <div className="detail-section">
                <h3>Bu preset ile aktif olan yollar</h3>
                <div className="support-grid">
                  {(bestRecommendation.recommendationPack.recommendation.activeSynergyStacks ??
                    bestRecommendation.recommendationPack.activeSynergies.map((synergy) => ({
                      synergyId: synergy.id,
                      effectLabel: synergy.effectLabel,
                      scope: synergy.scope,
                      requiredRank: synergy.requiredRank,
                      memberNames: synergy.memberNames,
                      baseAmount: synergy.baseAmount,
                      count: 1,
                    }))).map((synergy) => (
                    <article className="detail-card" key={synergy.synergyId}>
                      <p className="detail-kicker">
                        Rank {synergy.requiredRank} / {getScopeLabel(synergy.scope)}
                      </p>
                      <strong className="detail-amount">
                        {synergy.effectLabel}
                        {synergy.count > 1 ? ` x${synergy.count}` : ''}
                      </strong>
                      <p className="detail-text">{synergy.memberNames.join(', ')}</p>
                      <p className="detail-text">Base amount: {formatAmount(synergy.baseAmount)}</p>
                    </article>
                  ))}
                </div>
              </div>

              <div className="detail-section">
                <h3>Milestone patikasi</h3>
                <div className="milestone-grid">
                  {milestonePreview.map((entry) => (
                    <article className="milestone-card" key={entry.hero.id}>
                      <strong>{entry.hero.name}</strong>
                      <p className="milestone-label">Secili etkiye uygun milestone'lar</p>
                      {entry.matching.length === 0 ? (
                        <p className="detail-text">
                          Bu hero icin secili milestone siniri altinda eslesen milestone bulunmadi.
                        </p>
                      ) : (
                        entry.matching.map((milestone) => (
                          <p className="detail-text" key={`${entry.hero.id}-${milestone.level}-${milestone.effectName}`}>
                            Level {milestone.level ?? '?'}: {milestone.effectLabel} / Base {formatAmount(milestone.baseAmount)}
                          </p>
                        ))
                      )}
                    </article>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state">Detay gormek icin soldan bir effect sec.</div>
          )}
        </section>
      </main>
    </div>
  )
}
