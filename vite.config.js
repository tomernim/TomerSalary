import { defineConfig } from 'vite';

export default defineConfig({
  // Works seamlessly on GitHub Pages (/TomerSalary/), Firebase Hosting (/), and local dev
  base: process.env.GITHUB_ACTIONS ? '/TomerSalary/' : './',
});
