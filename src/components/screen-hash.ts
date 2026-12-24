/** The two screens of the site; the open one is kept in the URL hash (#team, #upgrades). */
export type Screen = 'team' | 'upgrades'

export const SCREENS: readonly Screen[] = ['team', 'upgrades']

/** The two views of the upgrade guide: the simple one under #upgrades, the detailed one under #upgrades-detail. */
export type GuideView = 'simple' | 'detail'

const GUIDE_HASHES: Readonly<Record<GuideView, string>> = { simple: '#upgrades', detail: '#upgrades-detail' }

/** The screen a URL hash names; the team builder for any other hash, as for none. */
export const screenFromHash = (hash: string): Screen =>
  (hash === GUIDE_HASHES.simple || hash === GUIDE_HASHES.detail ? 'upgrades' : 'team')

export const hashOf = (screen: Screen): string => `#${screen}`

/** The guide view a URL hash names; the simple view for any hash but #upgrades-detail. */
export const guideViewFromHash = (hash: string): GuideView => (hash === GUIDE_HASHES.detail ? 'detail' : 'simple')

export const guideHashOf = (view: GuideView): string => GUIDE_HASHES[view]
