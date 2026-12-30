import 'dotenv/config';
import { z } from 'zod';

const DISALLOWED_PRODUCTION_SECRETS = new Set([
  'change-me-access-secret-minimum-32-chars',
  'change-me-refresh-secret-minimum-32-chars',
  'taskforge-dev-access-secret-please-override-32ch',
  'taskforge-dev-refresh-secret-please-override-32ch',
  'ci-access-secret-minimum-32-characters-long',
  'ci-refresh-secret-minimum-32-characters-long',
  'test-access-secret-minimum-32-characters-long',
  'test-refresh-secret-minimum-32-characters-long',
]);

const DISALLOWED_PRODUCTION_SUBSTRINGS = [
  'change-me',
  'changeme',
  'please-override',
  'taskforge-dev-',
  'dev-secret',
  'example-secret',
  'placeholder',
  'your-secret',
];

function isWeakProductionSecret(secret: string): boolean {
  const normalized = secret.trim().toLowerCase();
  if (DISALLOWED_PRODUCTION_SECRETS.has(normalized)) {
    return true;
  }
  return DISALLOWED_PRODUCTION_SUBSTRINGS.some((needle) => normalized.includes(needle));
}

function parseBooleanEnv(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') {
        return defaultValue;
      }
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') {
        return true;
      }
      if (normalized === 'false' || normalized === '0') {
        return false;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'must be "true", "false", "1", or "0"',
      });
      return z.NEVER;
    });
}

function parseTrustProxy(val: string | undefined): boolean | number | string {
  if (val === undefined || val === '' || val.toLowerCase() === 'false') {
    return false;
  }
  if (val.toLowerCase() === 'true') {
    return true;
  }
  if (/^\d+$/.test(val)) {
    return Number(val);
  }
  return val;
}

const rawEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z
      .string()
      .trim()
      .regex(/^\d+[smhd]$/, 'JWT_ACCESS_EXPIRES_IN must be a duration like "15m", "1h", or "7d"')
      .default('15m'),
    JWT_REFRESH_EXPIRES_IN: z
      .string()
      .trim()
      .regex(/^\d+[smhd]$/, 'JWT_REFRESH_EXPIRES_IN must be a duration like "15m", "1h", or "7d"')
      .default('7d'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DEFAULT_LEASE_DURATION_MS: z.coerce.number().int().min(1000).max(3_600_000).default(30_000),
    WORKER_ID: z.string().trim().min(1).max(120).optional(),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(60_000).default(1000),
    WORKER_MAX_POLL_BACKOFF_MS: z.coerce.number().int().min(100).max(60_000).default(5000),
    WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(200).max(120_000).optional(),
    WORKER_STALE_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    WORKER_RECOVERY_INTERVAL_MS: z.coerce.number().int().min(500).max(300_000).default(10_000),
    RETRY_BASE_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(1000),
    RETRY_MAX_DELAY_MS: z.coerce.number().int().min(0).max(3_600_000).default(30_000),
    RETRY_JITTER_MS: z.coerce.number().int().min(0).max(60_000).default(500),
    SHUTDOWN_GRACE_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    MAX_SSE_CONNECTIONS: z.coerce.number().int().min(1).max(1000).default(100),
    COOKIE_SECURE: z.string().optional(),
    TRUST_PROXY: z.string().optional(),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(15 * 60_000),
    AUTH_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(20),
    AUTH_REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(10),
    AUTH_REFRESH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(2000).default(60),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct',
      });
    }

    if (data.NODE_ENV === 'production') {
      if (isWeakProductionSecret(data.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'must not use a known development, CI, test, or placeholder secret in production',
        });
      }
      if (isWeakProductionSecret(data.JWT_REFRESH_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'must not use a known development, CI, test, or placeholder secret in production',
        });
      }
    }
  });

export interface EnvConfig {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  MONGODB_URI: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_EXPIRES_IN: string;
  JWT_REFRESH_EXPIRES_IN: string;
  CORS_ORIGIN: string;
  DEFAULT_LEASE_DURATION_MS: number;
  WORKER_ID?: string;
  WORKER_CONCURRENCY: number;
  WORKER_POLL_INTERVAL_MS: number;
  WORKER_MAX_POLL_BACKOFF_MS: number;
  WORKER_HEARTBEAT_INTERVAL_MS: number;
  WORKER_STALE_MS: number;
  WORKER_RECOVERY_INTERVAL_MS: number;
  RETRY_BASE_DELAY_MS: number;
  RETRY_MAX_DELAY_MS: number;
  RETRY_JITTER_MS: number;
  SHUTDOWN_GRACE_MS: number;
  MAX_SSE_CONNECTIONS: number;
  COOKIE_SECURE: boolean;
  TRUST_PROXY: boolean | number | string;
  AUTH_RATE_LIMIT_WINDOW_MS: number;
  AUTH_LOGIN_RATE_LIMIT_MAX: number;
  AUTH_REGISTER_RATE_LIMIT_MAX: number;
  AUTH_REFRESH_RATE_LIMIT_MAX: number;
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error' | 'silent';
}

export function validateEnv(rawEnv: NodeJS.ProcessEnv): EnvConfig {
  const parsed = rawEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    // Never include secret values in validation error messages.
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${formatted}`);
  }

  const data = parsed.data;
  const cookieSecureParsed = parseBooleanEnv(data.NODE_ENV === 'production').safeParse(
    data.COOKIE_SECURE
  );
  if (!cookieSecureParsed.success) {
    const msg = cookieSecureParsed.error.issues.map((i) => i.message).join(', ');
    throw new Error(`Invalid environment variables:\n  - COOKIE_SECURE: ${msg}`);
  }

  const defaultLogLevel: EnvConfig['LOG_LEVEL'] =
    data.NODE_ENV === 'test' ? 'silent' : data.NODE_ENV === 'production' ? 'info' : 'debug';

  return {
    NODE_ENV: data.NODE_ENV,
    PORT: data.PORT,
    MONGODB_URI: data.MONGODB_URI,
    JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET,
    JWT_ACCESS_EXPIRES_IN: data.JWT_ACCESS_EXPIRES_IN,
    JWT_REFRESH_EXPIRES_IN: data.JWT_REFRESH_EXPIRES_IN,
    CORS_ORIGIN: data.CORS_ORIGIN,
    DEFAULT_LEASE_DURATION_MS: data.DEFAULT_LEASE_DURATION_MS,
    ...(data.WORKER_ID ? { WORKER_ID: data.WORKER_ID } : {}),
    WORKER_CONCURRENCY: data.WORKER_CONCURRENCY,
    WORKER_POLL_INTERVAL_MS: data.WORKER_POLL_INTERVAL_MS,
    WORKER_MAX_POLL_BACKOFF_MS: Math.max(
      data.WORKER_POLL_INTERVAL_MS,
      data.WORKER_MAX_POLL_BACKOFF_MS
    ),
    WORKER_HEARTBEAT_INTERVAL_MS:
      data.WORKER_HEARTBEAT_INTERVAL_MS ??
      Math.max(200, Math.floor(data.DEFAULT_LEASE_DURATION_MS / 3)),
    WORKER_STALE_MS: data.WORKER_STALE_MS,
    WORKER_RECOVERY_INTERVAL_MS: data.WORKER_RECOVERY_INTERVAL_MS,
    RETRY_BASE_DELAY_MS: data.RETRY_BASE_DELAY_MS,
    RETRY_MAX_DELAY_MS: Math.max(data.RETRY_BASE_DELAY_MS, data.RETRY_MAX_DELAY_MS),
    RETRY_JITTER_MS: data.RETRY_JITTER_MS,
    SHUTDOWN_GRACE_MS: data.SHUTDOWN_GRACE_MS,
    MAX_SSE_CONNECTIONS: data.MAX_SSE_CONNECTIONS,
    COOKIE_SECURE: cookieSecureParsed.data,
    TRUST_PROXY: parseTrustProxy(data.TRUST_PROXY),
    AUTH_RATE_LIMIT_WINDOW_MS: data.AUTH_RATE_LIMIT_WINDOW_MS,
    AUTH_LOGIN_RATE_LIMIT_MAX: data.AUTH_LOGIN_RATE_LIMIT_MAX,
    AUTH_REGISTER_RATE_LIMIT_MAX: data.AUTH_REGISTER_RATE_LIMIT_MAX,
    AUTH_REFRESH_RATE_LIMIT_MAX: data.AUTH_REFRESH_RATE_LIMIT_MAX,
    LOG_LEVEL: data.LOG_LEVEL ?? defaultLogLevel,
  };
}

export const env: EnvConfig = validateEnv(process.env);
