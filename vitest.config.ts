import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['functions/src/pure.ts', 'functions/src/webhookPure.ts', 'functions/src/smartHomePure.ts', 'src/lib/financeEngine.ts', 'src/lib/time.ts', 'src/lib/shoppingEngine.ts', 'src/lib/format.ts', 'src/lib/notesEngine.ts', 'src/lib/propertyFactory.ts', 'src/lib/permissions.ts', 'src/lib/presenceEngine.ts', 'src/lib/choreEngine.ts', 'src/lib/splitEngine.ts'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
