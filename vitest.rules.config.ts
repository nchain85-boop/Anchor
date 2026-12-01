import { defineConfig } from 'vitest/config';

// Run via `npm run test:rules`, which starts the Firestore emulator around this.
export default defineConfig({
  test: {
    include: ['tests/rules/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
