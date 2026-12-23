import { defineConfig } from 'vite';

export default defineConfig({
  // Works seamlessly on GitHub Pages (/TomerSalary/), Firebase Hosting (/), and local dev
  base: process.env.GITHUB_ACTIONS ? '/TomerSalary/' : './',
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
