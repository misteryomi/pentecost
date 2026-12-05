import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// In development the relay runs separately on port 8787; proxy its WebSocket.
export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5173,
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
})
