import type { CookieOptions, Response } from 'express';
import { env } from '../config/env.js';

export const REFRESH_COOKIE_NAME = 'taskforge_refresh';
export const REFRESH_COOKIE_PATH = '/api/auth';

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function parseDurationToMs(expr: string, fallbackMs: number): number {
  const match = /^(\d+)([smhd])$/.exec(expr.trim());
  if (!match) {
    return fallbackMs;
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const multiplier = unit ? UNIT_MS[unit] : undefined;
  if (!Number.isFinite(amount) || !multiplier) {
    return fallbackMs;
  }
  return amount * multiplier;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) {
    return cookies;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

function baseRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(res: Response, refreshToken: string): void {
  const maxAge = parseDurationToMs(env.JWT_REFRESH_EXPIRES_IN, 7 * 86_400_000);
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...baseRefreshCookieOptions(),
    maxAge,
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, baseRefreshCookieOptions());
}
