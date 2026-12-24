/** URL of a picture under public/game-assets/, respecting the base path the app is served from. */
export function assetUrl(relPath: string): string {
  return `${import.meta.env.BASE_URL}game-assets/${relPath}`
}
