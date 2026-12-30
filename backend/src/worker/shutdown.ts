import { disconnectDatabase } from '../config/db.js';
import { logger } from '../utils/logger.js';
import type { WorkerRuntime } from './workerRuntime.js';

export function registerWorkerShutdownHandlers(runtime: WorkerRuntime): void {
  let handling = false;

  const shutdown = (signal: string): void => {
    if (handling) {
      return;
    }
    handling = true;
    logger.info('worker_signal_received', { workerId: runtime.workerId, signal });

    const forceTimer = setTimeout(() => {
      logger.error('worker_shutdown_forced_exit', { workerId: runtime.workerId });
      process.exit(1);
    }, 15_000);
    forceTimer.unref();

    runtime
      .stop()
      .then(async () => {
        await disconnectDatabase();
        clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch(async (err: unknown) => {
        logger.error('worker_shutdown_error', { workerId: runtime.workerId, error: err });
        await disconnectDatabase().catch(() => undefined);
        clearTimeout(forceTimer);
        process.exit(1);
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
