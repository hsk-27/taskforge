import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      MONGODB_URI:
        process.env.TEST_MONGODB_URI ??
        process.env.MONGODB_URI ??
        'mongodb://127.0.0.1:27017/taskforge_test',
      JWT_ACCESS_SECRET:
        process.env.JWT_ACCESS_SECRET ?? 'test-access-secret-minimum-32-characters-long',
      JWT_REFRESH_SECRET:
        process.env.JWT_REFRESH_SECRET ?? 'test-refresh-secret-minimum-32-characters-long',
      JWT_ACCESS_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_IN: '7d',
      DEFAULT_LEASE_DURATION_MS: '30000',
    },
  },
});
