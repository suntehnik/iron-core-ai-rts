import { defineConfig } from 'vite';

/** The game server as one file with everything it needs: `npm run build:server` → dist-server/main.js, `npm start`. */
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  // ws looks for optional native helpers; in a bundle it would find an empty stub and crash on the first message
  define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
  build: { ssr: 'server/main.ts', outDir: 'dist-server', target: 'node22' },
});
