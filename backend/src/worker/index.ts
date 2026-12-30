import { connectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { registerWorkerShutdownHandlers } from './shutdown.js';
import { WorkerRuntime } from './workerRuntime.js';

async function bootstrapWorker(): Promise<void> {
  await connectDatabase(env.MONGODB_URI);
  logger.info('worker_database_connected', { nodeEnv: env.NODE_ENV });

  const runtime = new WorkerRuntime();
  registerWorkerShutdownHandlers(runtime);
  await runtime.start();
}

bootstrapWorker().catch((err: unknown) => {
  logger.error('worker_startup_failed', { error: err });
  process.exit(1);
});
