import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { stopEventStreams } from './services/eventStream.service.js';
import { logger } from './utils/logger.js';

async function bootstrap(): Promise<void> {
  await connectDatabase(env.MONGODB_URI);
  logger.info('database_connected', { nodeEnv: env.NODE_ENV });

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info('server_started', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
      cookieSecure: env.COOKIE_SECURE,
      trustProxy: env.TRUST_PROXY,
      docsUrl: `http://localhost:${env.PORT}/api/docs`,
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('server_shutdown_started', { signal });

    const forceTimer = setTimeout(() => {
      logger.error('server_shutdown_timeout');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async () => {
      try {
        await stopEventStreams();
        await disconnectDatabase();
        clearTimeout(forceTimer);
        logger.info('server_shutdown_complete');
        process.exit(0);
      } catch (err: unknown) {
        clearTimeout(forceTimer);
        logger.error('server_shutdown_error', { error: err });
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err: unknown) => {
  logger.error('server_startup_failed', { error: err });
  process.exit(1);
});
