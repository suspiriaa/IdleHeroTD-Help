import { useCallback, useRef, useState } from 'react'
import { gameData, mapData, progressModel, teamModels, timeModel, upgradeModel } from '../../app-data'
import type { MessageKey } from '../../i18n'
import { readProgressSave } from '../../lib/next-steps/read'
import type { ProgressSave } from '../../lib/next-steps/types'
import { readAccount, readVersion } from '../../lib/save/account'
import { SaveDecodeError, decodeSaveText, saveTextFromBytes } from '../../lib/save/decode'
import type { AccountState, RawSave } from '../../lib/save/types'
import { readTeamSave } from '../team/team-save'
import type { TeamSave } from '../team/team-save'
import { loadErrorKey, missingFieldsOf } from './advisor-text'
import { SaveFileTypeError, isSaveFileName } from './save-errors'

/**
 * Where a loaded save stands. The decoded account, the team part (the team account and the saved
 * presets, see team-save.ts) and the progress part (the default presets, the ascension statistics and the
 * weekly tasks, lib/next-steps/read.ts) live only here, in React state: nothing is stored in the browser,
 * sent anywhere or written to the console, and the decoded save itself is not kept.
 */
export type LoadState =
  | { kind: 'empty' }
  | { kind: 'reading' }
  | { kind: 'error'; message: MessageKey; missingFields: string[] }
  | { kind: 'old'; version: string }
  | { kind: 'ready'; version: string; account: AccountState; team: TeamSave | null; progress: ProgressSave | null }

// The progress part, or null when it cannot be read (a field missing or of another shape): the section then says so
// with a fixed line, and the rest of the guide and the team screen work as before.
function progressOf(raw: RawSave): ProgressSave | null {
  try {
    return readProgressSave(raw, progressModel, gameData, timeModel)
  } catch {
    return null
  }
}

/** A pasted text or a dropped file past this size is not a save (a .reg export is a few MB). */
const MAX_INPUT = 32 * 1024 * 1024
const EMPTY: LoadState = { kind: 'empty' }
/** The maps whose saved presets the team builder reads. */
const MAP_INDEXES = mapData.maps.map((map) => map.index)

const tooLarge = () => new SaveDecodeError('too-large', 'the input is larger than any save')

// The save text of a file: a binary .plist gives its save value, any other file its text (decode.ts).
async function textOfFile(file: File): Promise<string> {
  if (!isSaveFileName(file.name)) throw new SaveFileTypeError()
  if (file.size > MAX_INPUT) throw tooLarge()
  return saveTextFromBytes(new Uint8Array(await file.arrayBuffer()))
}

async function stateOfSave(readText: () => Promise<string>): Promise<LoadState> {
  try {
    const text = await readText()
    if (text.length > MAX_INPUT) throw tooLarge()
    const raw = await decodeSaveText(text)
    const { version, isOldVersion } = readVersion(raw)
    if (isOldVersion) return { kind: 'old', version }
    const account = readAccount(raw, upgradeModel, gameData)
    const team = readTeamSave(raw, teamModels, gameData, MAP_INDEXES)
    return { kind: 'ready', version, account, team, progress: progressOf(raw) }
  } catch (error) {
    return { kind: 'error', message: loadErrorKey(error), missingFields: missingFieldsOf(error) }
  }
}

export interface SaveLoader {
  state: LoadState
  loadText: (text: string) => void
  loadFile: (file: File) => void
  clear: () => void
}

/** Decodes a pasted save or a dropped file; a later load or a clear wins over one still running. */
export function useSaveLoader(): SaveLoader {
  const [state, setState] = useState<LoadState>(EMPTY)
  const latest = useRef(0)

  const run = useCallback((readText: () => Promise<string>) => {
    latest.current += 1
    const ticket = latest.current
    setState({ kind: 'reading' })
    void stateOfSave(readText).then((next) => {
      if (latest.current === ticket) setState(next)
    })
  }, [])

  const loadText = useCallback((text: string) => run(async () => text), [run])
  const loadFile = useCallback((file: File) => run(() => textOfFile(file)), [run])
  const clear = useCallback(() => {
    latest.current += 1
    setState(EMPTY)
  }, [])

  return { state, loadText, loadFile, clear }
}
