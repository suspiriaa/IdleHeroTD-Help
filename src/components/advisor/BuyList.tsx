import { useState } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { BuyList as CurrencyList, BuyRow, Horizon } from '../../lib/advisor'
import {
  BUY_ROWS_SHOWN, assumptionText, banCapText, currencyName, damageText, formatAmountLog10, levelsText, splitRows, upgradeName,
  wavesText,
} from './advisor-text'
import { CurrencyIcon } from './CurrencyIcon'
import { HorizonToggle } from './HorizonToggle'
import { TreeBadge } from './TreeBadge'
import { roomLeftText, spendNoteText } from './warning-text'

interface BuyListProps {
  lang: Lang
  lists: readonly CurrencyList[]
  horizon: Horizon
  onHorizon: (horizon: Horizon) => void
  /** The list for a new horizon is still being worked out; the old one is shown dimmed. */
  isPending: boolean
}

const totalText = (list: CurrencyList, lang: Lang): string =>
  t(lang, 'buy.total', { gain: wavesText({ waves: list.totalWaves, lessThanOneWave: list.totalWaves === 0 }, lang) })

function BuyRowItem({ lang, row, currency }: { lang: Lang; row: BuyRow; currency: string }) {
  return (
    <li className="buy-row">
      <span className="buy-row__tree">
        <TreeBadge tree={row.tree} lang={lang} />
      </span>
      <span className="buy-row__name">
        {upgradeName(row.upgradeId, lang)}
        {row.banAtLevel !== null ? (
          <span className="buy-row__ban">
            <span aria-hidden="true">⛔</span> {banCapText(row.banAtLevel, lang)}
          </span>
        ) : null}
      </span>
      <span className="buy-row__lv">{levelsText(row, lang)}</span>
      <span className="buy-row__cost">
        <CurrencyIcon currency={currency} size={20} alt={currencyName(currency, lang)} />
        {formatAmountLog10(row.costLog10, lang)}
      </span>
      <span className="buy-row__damage">{damageText(row, lang)}</span>
      <span className={row.lessThanOneWave ? 'buy-row__waves is-small' : 'buy-row__waves'}>{wavesText(row, lang)}</span>
    </li>
  )
}

/** The notes over a list: no hourly rate, and the spend limit with the room it leaves. */
function PanelNotes({ lang, list }: { lang: Lang; list: CurrencyList }) {
  const room = list.spendRoom
  const spendNote = room ? spendNoteText(room.field, lang) : null
  if (list.hasRate && room === null) return null
  return (
    <ul className="buy__notes" role="list">
      {!list.hasRate ? <li>{t(lang, 'buy.noRate')}</li> : null}
      {list.spendCapRuleId !== null ? <li className="is-cap">{t(lang, 'buy.spendCap')}</li> : null}
      {room ? <li className="is-cap">{roomLeftText(room.roomLeft, list.currency, lang)}</li> : null}
      {spendNote !== null ? <li className="is-cap">{spendNote}</li> : null}
    </ul>
  )
}

/** One currency's rows: the first ones, a toggle for the rest, the notes and the total. */
function CurrencyPanel({ lang, list }: { lang: Lang; list: CurrencyList }) {
  const [expanded, setExpanded] = useState(false)
  const { visible, hidden } = splitRows(list.rows, BUY_ROWS_SHOWN)
  const rows = expanded ? list.rows : visible

  return (
    <div className="buy__panel">
      <PanelNotes lang={lang} list={list} />
      <ol className="buy__rows" role="list">
        {rows.map((row) => (
          <BuyRowItem key={row.upgradeId} lang={lang} row={row} currency={list.currency} />
        ))}
      </ol>
      {hidden > 0 ? (
        <button type="button" className="syn-more buy__more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t(lang, 'buy.less') : t(lang, 'buy.more', { count: hidden })}
        </button>
      ) : null}
      <p className="buy__total">{totalText(list, lang)}</p>
    </div>
  )
}

/** "Buy these now": the horizon switch, a tab per currency that has rows, and that currency's list. */
export function BuyList({ lang, lists, horizon, onHorizon, isPending }: BuyListProps) {
  const tabs = lists.filter((list) => list.rows.length > 0)
  const [picked, setPicked] = useState<string | null>(null)
  const active = tabs.find((list) => list.currency === picked) ?? tabs[0] ?? null

  return (
    <section className={isPending ? 'panel buy is-pending' : 'panel buy'} aria-labelledby="buy-title" aria-busy={isPending}>
      <div className="buy__head">
        <h2 className="section-title" id="buy-title">
          {t(lang, 'buy.title')}
        </h2>
        <HorizonToggle lang={lang} horizon={horizon} onHorizon={onHorizon} />
      </div>
      {active ? (
        <>
          <div className="buy__tabs" role="group" aria-label={t(lang, 'buy.currencies')}>
            {tabs.map((list) => (
              <button
                key={list.currency}
                type="button"
                className="buy-tab"
                aria-pressed={list === active}
                onClick={() => setPicked(list.currency)}
              >
                <CurrencyIcon currency={list.currency} size={26} />
                <span className="buy-tab__name">{currencyName(list.currency, lang)}</span>
              </button>
            ))}
          </div>
          <CurrencyPanel key={active.currency} lang={lang} list={active} />
        </>
      ) : (
        <p className="buy__empty">{t(lang, 'buy.empty')}</p>
      )}
      <p className="buy__assumption">
        <span aria-hidden="true">ⓘ</span> {assumptionText('damageLimitedAtBest', lang)}
      </p>
    </section>
  )
}
