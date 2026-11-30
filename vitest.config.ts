import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // I test di integrazione condividono un unico database PostgreSQL reale: file in serie.
    fileParallelism: false,
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        // M02: logica e componenti dell'interfaccia 3.5.22 (guardie, navigazione, Design System), senza browser né database.
        esbuild: { jsx: 'automatic' },
        test: {
          name: 'web',
          include: ['apps/web/tests/**/*.test.{ts,tsx}'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 60_000,
          globalSetup: ['tests/integration/global-setup.ts'],
        },
      },
    ],
  },
});
