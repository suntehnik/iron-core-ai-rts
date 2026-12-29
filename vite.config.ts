import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * `vite build --mode ios` packs the game for the iOS app (ios/Web, served from the bundle):
 * a fixed layout width that WebKit scales down to the phone, and no web fonts, so the app works offline.
 */
export const IOS_LAYOUT_WIDTH = 1024;

/**
 * The page inside the native apps: the app is the home-screen icon already (no web app manifest, no Apple web-app
 * tags), and no web fonts, so it starts offline and does not wait on Google Fonts.
 */
function appPage(html: string): string {
  return html
    .replace(/\s*<!-- Installable web app[^>]*-->/, '')
    .replace(/\s*<link rel="(manifest|apple-touch-icon)"[^>]*>/g, '')
    .replace(/\s*<meta name="(theme-color|mobile-web-app-capable|apple-mobile-web-app-[\w-]+)"[^>]*>/g, '')
    .replace(/\s*<link rel="preconnect"[^>]*>/g, '')
    .replace(/\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/g, '');
}

function iosShell(mode: string): Plugin {
  return {
    name: 'ironcore-ios-shell',
    transformIndexHtml(html) {
      if (mode !== 'ios') return html;
      return appPage(html).replace(
        /<meta name="viewport"[^>]*>/,
        `<meta name="viewport" content="width=${IOS_LAYOUT_WIDTH}, user-scalable=no, viewport-fit=cover" />`,
      );
    },
  };
}

/**
 * `vite build --mode android` packs the game for the Android app (android/app/src/main/assets/web, served by
 * WebViewAssetLoader): the browser's own phone layout, without the web app manifest and web fonts.
 */
function androidShell(mode: string): Plugin {
  return {
    name: 'ironcore-android-shell',
    transformIndexHtml(html) {
      return mode === 'android' ? appPage(html) : html;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), iosShell(mode), androidShell(mode)],
    // public/ holds the web app manifest and its icons, which the native apps do not use
    publicDir: mode === 'ios' || mode === 'android' ? false : 'public',
    server: {
      port: 3000,
      host: true,
      // the game itself runs in server/ (npm run dev starts both)
      proxy: { '/ws': { target: `http://127.0.0.1:${env.PORT || 8787}`, ws: true }, '/api': `http://127.0.0.1:${env.PORT || 8787}` },
    },
    build: {
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: { manualChunks: { three: ['three'], react: ['react', 'react-dom'] } },
      },
    },
    test: {
      include: ['tests/**/*.test.ts'],
    },
  };
});
