import { defineConfig } from 'vite'
// Emit even the small Manrope subsets as local files for the self-only CSP.
export default defineConfig({ build: { assetsInlineLimit: 0 } })
