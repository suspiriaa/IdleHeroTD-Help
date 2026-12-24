import { useEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { SAVE_COMMAND } from './advisor-text'

type CopyState = 'idle' | 'copied' | 'failed'

/** How long the "copied" mark stays on the button. */
const COPIED_MS = 2000

function selectContents(element: HTMLElement | null) {
  const selection = window.getSelection()
  if (!element || !selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
}

/** The PowerShell line and its copy button; without clipboard access the line is selected for Ctrl+C. */
export function CommandBox({ lang }: { lang: Lang }) {
  const codeRef = useRef<HTMLElement>(null)
  const [copy, setCopy] = useState<CopyState>('idle')

  useEffect(() => {
    if (copy !== 'copied') return undefined
    const timer = window.setTimeout(() => setCopy('idle'), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copy])

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(SAVE_COMMAND)
      setCopy('copied')
    } catch {
      selectContents(codeRef.current)
      setCopy('failed')
    }
  }

  return (
    <div className="command" role="group" aria-label={t(lang, 'import.command')}>
      <code className="command__text" ref={codeRef} lang="en">
        {SAVE_COMMAND}
      </code>
      <button type="button" className="command__copy" onClick={onCopy} aria-live="polite">
        {copy === 'copied' ? `✓ ${t(lang, 'import.copied')}` : t(lang, 'import.copy')}
      </button>
      {copy === 'failed' ? (
        <p className="command__hint" role="status">
          {t(lang, 'import.copyFailed')}
        </p>
      ) : null}
    </div>
  )
}
