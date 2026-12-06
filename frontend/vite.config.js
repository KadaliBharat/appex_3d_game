import { defineConfig } from 'vite';

const mpTarget = process.env.VITE_MULTIPLAYER_URL || 'http://localhost:3001';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/socket.io': {
        target: mpTarget,
        ws: true,
        changeOrigin: true,
      },
      '/health': {
        target: mpTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 2400,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          rapier: ['@dimforge/rapier3d-compat'],
          socketio: ['socket.io-client'],
        },
      },
    },
  },
});
