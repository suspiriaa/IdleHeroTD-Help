import type { CSSProperties } from 'react'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import type { MapInfo, MapPathPoint, PixelPoint } from '../lib/types'
import { assetUrl } from './assets'
import { HeroHead } from './HeroHead'

/** What the stage draws of a hero copy: its head on its spot of the picture. */
export interface StagePin {
  heroId: string
  name: string
  /** Head picture path under public/game-assets/; null when the hero has no art. */
  head: string | null
  px: PixelPoint
}

interface MapStageProps {
  lang: Lang
  map: MapInfo
  pins: readonly StagePin[]
  /** Heroes of the selected synergy; every other pin is dimmed. Null when no synergy is selected. */
  focusIds: ReadonlySet<string> | null
  selectedPin: number | null
  onPinClick: (index: number) => void
  /** Shown over the picture instead of pins when there is no team. */
  emptyText: string | null
}

const PIN_IMAGE_SIZE = 48

const lanePoints = (lane: readonly MapPathPoint[]) => lane.map(({ px }) => `${px.x},${px.y}`).join(' ')

// The picked pin stays visible even when it is outside the selected synergy.
function pinClass(pin: StagePin, index: number, focusIds: ReadonlySet<string> | null, selectedPin: number | null) {
  if (index === selectedPin) return focusIds?.has(pin.heroId) ? 'pin is-selected is-focus' : 'pin is-selected'
  if (!focusIds) return 'pin'
  return focusIds.has(pin.heroId) ? 'pin is-focus' : 'pin is-dim'
}

/**
 * The map picture with the team's heads on their spots. Spots are stored in picture pixels and
 * placed as percentages, so the stage scales with its container.
 */
export function MapStage({ lang, map, pins, focusIds, selectedPin, onPinClick, emptyText }: MapStageProps) {
  const { w, h } = map.size
  return (
    // The stage takes the picture's own proportions, so pins and lanes (in picture pixels) stay on their spots.
    <div className="stage" style={{ aspectRatio: `${w} / ${h}` }}>
      <img
        className="stage__map"
        src={assetUrl(map.image)}
        alt={map.nameEn}
        width={w}
        height={h}
        fetchPriority="high"
        decoding="async"
      />
      <svg className="stage__lanes" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {map.paths.map((lane, index) => (
          <polyline key={index} points={lanePoints(lane)} />
        ))}
      </svg>
      <ul className="stage__pins" aria-label={t(lang, 'stage.label', { map: map.nameEn })}>
        {pins.map((pin, index) => {
          const position = {
            left: `${(pin.px.x / w) * 100}%`,
            top: `${(pin.px.y / h) * 100}%`,
            '--i': index,
          } as CSSProperties
          return (
            <li key={`${map.key}-${index}-${pin.heroId}`} className="stage__spot" style={position}>
              <button
                type="button"
                className={pinClass(pin, index, focusIds, selectedPin)}
                aria-pressed={index === selectedPin}
                onClick={() => onPinClick(index)}
              >
                <span className="pin__face">
                  <HeroHead head={pin.head} name={pin.name} size={PIN_IMAGE_SIZE} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {emptyText ? (
        <p className="stage__empty" role="status">
          {emptyText}
        </p>
      ) : null}
    </div>
  )
}
