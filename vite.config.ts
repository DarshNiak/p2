import { defineConfig } from 'vitest/config';

// Relative paths, so the build works at username.github.io/<any-repo-name>/.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
