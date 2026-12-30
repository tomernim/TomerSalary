import { defineConfig } from 'vite';

/**
 * Emit asset-manifest.json listing all built JS/CSS assets (relative URLs)
 * so public/sw.js can precache the full offline bundle on GitHub Pages subpaths.
 */
function sacharAssetManifestPlugin() {
  return {
    name: 'sachar-asset-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((fileName) => fileName.endsWith('.js') || fileName.endsWith('.css'))
        .sort()
        .map((fileName) => `./${fileName}`);
      this.emitFile({
        type: 'asset',
        fileName: 'asset-manifest.json',
        source: JSON.stringify(files, null, 2),
      });
    },
  };
}

export default defineConfig({
  // Works seamlessly on GitHub Pages (/TomerSalary/), Firebase Hosting (/), and local dev
  base: process.env.GITHUB_ACTIONS ? '/TomerSalary/' : './',
  plugins: [sacharAssetManifestPlugin()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/firebase/firestore') || id.includes('node_modules/@firebase/firestore')) {
            return 'firebase-firestore';
          }
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'firebase-core';
          }
        },
      },
    },
  },
});
