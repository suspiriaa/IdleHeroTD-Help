import { t } from '../i18n'
import type { Lang } from '../i18n'
import type { MapInfo } from '../lib/types'
import { assetUrl } from './assets'
import { StepTitle } from './StepTitle'

interface MapPickerProps {
  lang: Lang
  maps: readonly MapInfo[]
  mapIndex: number
  onChange: (mapIndex: number) => void
}

const THUMB_WIDTH = 160
const THUMB_HEIGHT = 90

export function MapPicker({ lang, maps, mapIndex, onChange }: MapPickerProps) {
  return (
    <section className="step" aria-labelledby="step-map">
      <StepTitle id="step-map" number={2} text={t(lang, 'map.title')} />
      <div className="map-grid" role="group" aria-labelledby="step-map">
        {maps.map((map) => (
          <button
            key={map.index}
            type="button"
            className="map-card"
            aria-pressed={map.index === mapIndex}
            onClick={() => onChange(map.index)}
          >
            <img
              className="map-card__img"
              src={assetUrl(map.image)}
              alt={map.nameEn}
              width={THUMB_WIDTH}
              height={THUMB_HEIGHT}
              loading="lazy"
              decoding="async"
            />
            {/* The picture's alt already names the map for screen readers. */}
            <span className="map-card__name" aria-hidden="true">
              {map.nameEn}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}
