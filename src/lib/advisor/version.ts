// The game version the advice is for. Ban caps, ban rules and costs come from one build of the game
// (`upgradeData.source.label`, such as "v17.1"). A save last played on another version may meet
// other limits, so on a mismatch the advisor leaves out what those limits guard: every upgrade a ban
// cap applies to, and every currency whose spending a ban rule reads (the whole gems list).
import type { VersionCheck } from './types'

/**
 * "v17.1", "17.1" and "17.10" are one version; anything else is not a version. The game turns its version
 * text into a float ("17.10" is 17.1), so these numbers only say equal or not equal reliably: "17.20" (17.2)
 * would sort below "17.19". Compare (major, minor text) before adding a second threshold.
 */
const VERSION_TEXT = /^v?(\d+(?:\.\d+)?)$/i

/** The number of a version text, or null when the text is not a version. */
export function versionNumber(text: string): number | null {
  const match = VERSION_TEXT.exec(text.trim())
  return match ? Number(match[1]) : null
}

/** The save's version against the data's; texts that are not versions never match. */
export function versionCheck(save: string, supported: string): VersionCheck {
  const saveNumber = versionNumber(save)
  const supportedNumber = versionNumber(supported)
  return { save, supported, matches: saveNumber !== null && saveNumber === supportedNumber }
}

/** What decides whether an offer may be planned for a save of another version. */
export interface VersionRisk {
  /** A ban cap of the upgrade applies to this account. */
  banCapped: boolean
  /** A ban rule reads the spending of the upgrade's currency. */
  spendCapped: boolean
}

/** True when the advisor may plan the offer: always for a matching version, else only without ban or spend caps. */
export const isKeptForVersion = (check: VersionCheck, risk: VersionRisk): boolean =>
  check.matches || (!risk.banCapped && !risk.spendCapped)
