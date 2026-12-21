import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { getDatabaseStatus } from './config/db.js';
import { env } from './config/env.js';
import { openApiSpec } from './config/swagger.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { authRouter } from './routes/auth.routes.js';
import { projectRouter } from './routes/project.routes.js';
import { taskRouter } from './routes/task.routes.js';

export function createApp(): express.Express {
  const app = express();

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : false,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    const db = getDatabaseStatus();
    const statusCode = db.connected ? 200 : 503;
    res.status(statusCode).json({
      status: db.connected ? 'ok' : 'degraded',
      database: db.state,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  // Disable CSP specifically for Swagger UI so its inline assets render cleanly over HTTP locally.
  app.use(
    '/api/docs',
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      res.removeHeader('Content-Security-Policy');
      next();
    },
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec)
  );

  app.use('/api/auth', authRouter);
  app.use('/api/projects', projectRouter);
  app.use('/api/tasks', taskRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
