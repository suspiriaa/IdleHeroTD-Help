import { useCallback, useRef, useState } from 'react'
import { gameData, mapData, teamModels, upgradeModel } from '../../app-data'
import type { MessageKey } from '../../i18n'
import { readAccount, readVersion } from '../../lib/save/account'
import { SaveDecodeError, decodeSaveText, saveTextFromBytes } from '../../lib/save/decode'
import type { AccountState } from '../../lib/save/types'
import { readTeamSave } from '../team/team-save'
import type { TeamSave } from '../team/team-save'
import { loadErrorKey, missingFieldsOf } from './advisor-text'
import { SaveFileTypeError } from './save-errors'

/**
 * Where a loaded save stands. The decoded account and the team part (the team account and the saved
 * presets, see team-save.ts) live only here, in React state: nothing is stored in the browser, sent
 * anywhere or written to the console, and the decoded save itself is not kept.
 */
export type LoadState =
  | { kind: 'empty' }
  | { kind: 'reading' }
  | { kind: 'error'; message: MessageKey; missingFields: string[] }
  | { kind: 'old'; version: string }
  | { kind: 'ready'; version: string; account: AccountState; team: TeamSave | null }

/** A pasted text or a dropped file past this size is not a save (a .reg export is a few MB). */
const MAX_INPUT = 32 * 1024 * 1024
const SAVE_FILE = /\.(txt|reg)$/i
const EMPTY: LoadState = { kind: 'empty' }
/** The maps whose saved presets the team builder reads. */
const MAP_INDEXES = mapData.maps.map((map) => map.index)

const tooLarge = () => new SaveDecodeError('too-large', 'the input is larger than any save')

async function textOfFile(file: File): Promise<string> {
  if (!SAVE_FILE.test(file.name)) throw new SaveFileTypeError()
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
    return { kind: 'ready', version, account, team }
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
