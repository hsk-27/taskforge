import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';

async function bootstrap(): Promise<void> {
  await connectDatabase(env.MONGODB_URI);
  console.log('[TaskForge] Connected to MongoDB');

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[TaskForge] API listening on http://localhost:${env.PORT}`);
    console.log(`[TaskForge] Swagger docs at http://localhost:${env.PORT}/api/docs`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[TaskForge] Received ${signal}, shutting down...`);

    const forceTimer = setTimeout(() => {
      console.error('[TaskForge] Forced exit after shutdown timeout');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async () => {
      await disconnectDatabase();
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err: unknown) => {
  console.error('[TaskForge] Failed to start server:', err);
  process.exit(1);
});
