import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Data read from the game (src/data/) and the model tables (pipeline/) change only with a game
// update, so they get a chunk of their own that stays cached when the code changes.
const DATA_JSON = /[\\/](?:src[\\/]data|pipeline)[\\/].+\.json$/
const REACT = /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/

// The game data chunk is about 1.3 MB before gzip; Vite's 500 kB warning would fire on every build.
const DATA_CHUNK_LIMIT_KB = 1600

export default defineConfig({
  // Relative URLs, so the built site works from any folder, such as a project page under a sub-path.
  base: './',
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: DATA_CHUNK_LIMIT_KB,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (REACT.test(id)) return 'react'
          if (DATA_JSON.test(id)) return 'game-data'
          return undefined
        },
      },
    },
  },
})
