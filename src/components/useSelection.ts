import { useState } from 'react'
import type { ResultPin, ResultView } from './team/result-view'

/** A pin picked on the map or through the strip. */
interface PickedPin {
  stripKey: string
  index: number
}

export interface Selection {
  synergyId: string | null
  /** Heroes of the selected synergy; null when none is selected. */
  focusIds: ReadonlySet<string> | null
  pinIndex: number | null
  pin: ResultPin | null
  /** Copies with the picked pin's hero, style and settings. */
  pinCount: number
  pickPin: (index: number) => void
  /** Picks the first pin of a strip entry, or clears it when that entry is picked. */
  pickEntry: (stripKey: string) => void
  pickSynergy: (synergyId: string) => void
  clearPin: () => void
  clearSynergy: () => void
}

/** What is picked on the team screen. A new team (a new search result) starts unpicked. */
export function useSelection(view: ResultView | null): Selection {
  const [shownView, setShownView] = useState(view)
  const [synergyId, setSynergyId] = useState<string | null>(null)
  const [picked, setPicked] = useState<PickedPin | null>(null)

  if (view !== shownView) {
    setShownView(view)
    setSynergyId(null)
    setPicked(null)
  }

  const pins = view?.pins ?? []
  const synergy = view?.synergies.find((candidate) => candidate.id === synergyId) ?? null
  const pinIndex = picked && pins[picked.index]?.stripKey === picked.stripKey ? picked.index : null
  const pin = pinIndex === null ? null : pins[pinIndex]

  const pickEntry = (stripKey: string) => {
    const index = pins.findIndex((candidate) => candidate.stripKey === stripKey)
    setPicked(pin?.stripKey === stripKey || index === -1 ? null : { stripKey, index })
  }

  return {
    synergyId: synergy?.id ?? null,
    focusIds: synergy ? new Set(synergy.heroIds) : null,
    pinIndex,
    pin,
    pinCount: pin ? (view?.strip.find((entry) => entry.key === pin.stripKey)?.count ?? 1) : 0,
    pickPin: (index) => setPicked(pinIndex === index || !pins[index] ? null : { stripKey: pins[index].stripKey, index }),
    pickEntry,
    pickSynergy: (id) => setSynergyId((current) => (current === id ? null : id)),
    clearPin: () => setPicked(null),
    clearSynergy: () => setSynergyId(null),
  }
}
