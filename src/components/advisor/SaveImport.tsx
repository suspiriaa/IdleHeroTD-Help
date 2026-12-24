import { t } from '../../i18n'
import { FIRST_CURRENT_VERSION } from '../../lib/save/account'
import type { Lang, MessageKey } from '../../i18n'
import { missingFieldsText } from './advisor-text'
import { CommandBox } from './CommandBox'
import { PasteZone } from './PasteZone'
import type { LoadState } from './useSaveLoader'

interface SaveImportProps {
  lang: Lang
  state: LoadState
  onText: (text: string) => void
  onFile: (file: File) => void
  onClear: () => void
}

const STEPS: ReadonlyArray<{ key: MessageKey; icon: string }> = [
  { key: 'import.step1', icon: '💾' },
  { key: 'import.step2', icon: '⌨️' },
  { key: 'import.step3', icon: '📋' },
]

/** Reading, a load error or a save of an old version: one short line under the paste box. */
function LoadMessage({ lang, state }: { lang: Lang; state: LoadState }) {
  if (state.kind === 'reading') {
    return (
      <p className="import__status" role="status">
        <span className="import__spinner" aria-hidden="true" />
        {t(lang, 'import.reading')}
      </p>
    )
  }
  if (state.kind === 'error') {
    const missing = missingFieldsText(state.missingFields, lang)
    return (
      <div className="import__error" role="alert">
        <span>
          <span aria-hidden="true">⚠</span> {t(lang, state.message)}
        </span>
        {missing !== null ? <span className="import__fields">{missing}</span> : null}
      </div>
    )
  }
  if (state.kind === 'old') {
    return (
      <div className="import__error import__error--old" role="alert">
        <strong>{t(lang, 'import.old')}</strong>
        <span>{t(lang, 'import.oldDetail', { version: state.version, min: FIRST_CURRENT_VERSION })}</span>
      </div>
    )
  }
  return null
}

/** A loaded save: its version and the button that drops it. */
function LoadedBar({ lang, version, onClear }: { lang: Lang; version: string; onClear: () => void }) {
  return (
    <section className="import-bar" aria-label={t(lang, 'import.title')}>
      <span className="import-bar__check" aria-hidden="true">
        ✓
      </span>
      <span className="import-bar__text">{t(lang, 'import.loaded', { version })}</span>
      <span className="import-bar__privacy">🔒 {t(lang, 'import.privacy')}</span>
      <button type="button" className="import-bar__clear" onClick={onClear}>
        {t(lang, 'import.clear')}
      </button>
    </section>
  )
}

/** The three steps, the command, the paste box and the privacy line; a slim bar once a save is loaded. */
export function SaveImport({ lang, state, onText, onFile, onClear }: SaveImportProps) {
  if (state.kind === 'ready') return <LoadedBar lang={lang} version={state.version} onClear={onClear} />

  return (
    <section className="panel import" aria-labelledby="import-title">
      <h2 className="section-title" id="import-title">
        {t(lang, 'import.title')}
      </h2>
      <p className="import__intro">{t(lang, 'import.intro')}</p>
      <ol className="import__steps" role="list">
        {STEPS.map(({ key, icon }, at) => (
          <li className="import-step" key={key}>
            <span className="step-title__coin" aria-hidden="true">
              {at + 1}
            </span>
            <span className="import-step__icon" aria-hidden="true">
              {icon}
            </span>
            <span className="import-step__text">{t(lang, key)}</span>
          </li>
        ))}
      </ol>
      <CommandBox lang={lang} />
      <PasteZone lang={lang} onText={onText} onFile={onFile} />
      <LoadMessage lang={lang} state={state} />
      <p className="import__privacy">
        <span aria-hidden="true">🔒</span> {t(lang, 'import.privacy')}
      </p>
      {state.kind === 'old' || state.kind === 'error' ? (
        <button type="button" className="import__clear" onClick={onClear}>
          {t(lang, 'import.clear')}
        </button>
      ) : null}
    </section>
  )
}
