import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // The repo sits on a Windows drive, where WSL gets no file change events.
    watch: { usePolling: true, interval: 400 },
  },
})
