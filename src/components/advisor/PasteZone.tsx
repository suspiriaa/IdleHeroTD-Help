import { useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { SAVE_FILE_ACCEPT } from './save-errors'

interface PasteZoneProps {
  lang: Lang
  onText: (text: string) => void
  onFile: (file: File) => void
}

/**
 * Where the save arrives: Ctrl+V into the box, a dropped .txt / .reg / user.reg / .plist file (or
 * dropped text), or the file picker. The box never shows what was pasted: its value stays empty and the text goes straight
 * to the loader. Typing loads nothing.
 */
export function PasteZone({ lang, onText, onFile }: PasteZoneProps) {
  const [isOver, setIsOver] = useState(false)
  const [typed, setTyped] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    setTyped(false)
    const text = event.clipboardData.getData('text')
    if (text.trim()) onText(text)
  }

  // Typed text is not a save: the box stays empty and says how to paste. Only a paste or a drop loads.
  const onChange = () => setTyped(true)

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsOver(false)
    setTyped(false)
    const file = event.dataTransfer.files[0]
    if (file) return onFile(file)
    const text = event.dataTransfer.getData('text')
    if (text.trim()) onText(text)
  }

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Cleared so that picking the same file again loads it again.
    event.target.value = ''
    if (file) onFile(file)
  }

  return (
    <div
      className={isOver ? 'paste is-over' : 'paste'}
      onDragOver={(event) => {
        event.preventDefault()
        setIsOver(true)
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={onDrop}
    >
      <label className="paste__label" htmlFor="save-paste">
        <span aria-hidden="true">📋</span> {t(lang, 'import.pasteLabel')}
      </label>
      <textarea
        id="save-paste"
        className="paste__area"
        value=""
        rows={2}
        placeholder={t(lang, 'import.paste')}
        spellCheck={false}
        autoComplete="off"
        aria-describedby={typed ? 'save-paste-hint' : undefined}
        onChange={onChange}
        onPaste={onPaste}
      />
      {typed ? (
        <p className="paste__hint" id="save-paste-hint" role="status">
          {t(lang, 'import.typeHint')}
        </p>
      ) : null}
      <div className="paste__file">
        <span>{t(lang, 'import.drop')}</span>
        <button type="button" className="paste__pick" onClick={() => fileInput.current?.click()}>
          {t(lang, 'import.pick')}
        </button>
        <input ref={fileInput} type="file" accept={SAVE_FILE_ACCEPT} hidden onChange={onPick} />
      </div>
      <p className="paste__note">{t(lang, 'import.regNote')}</p>
    </div>
  )
}
