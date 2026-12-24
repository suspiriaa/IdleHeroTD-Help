import { t } from '../i18n'
import type { Lang } from '../i18n'

const LANGS: readonly Lang[] = ['tr', 'en']

interface LangToggleProps {
  lang: Lang
  onChange: (lang: Lang) => void
}

export function LangToggle({ lang, onChange }: LangToggleProps) {
  return (
    <div className="lang-toggle" role="group" aria-label={t(lang, 'lang.label')}>
      {LANGS.map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-pressed={code === lang}
          title={code === lang ? undefined : t(lang, 'lang.switch')}
          onClick={() => onChange(code)}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
