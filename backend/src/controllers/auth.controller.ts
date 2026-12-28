import type { Request, Response } from 'express';
import { getAuthUser } from '../middleware/auth.middleware.js';
import * as authService from '../services/auth.service.js';
import {
  clearRefreshCookie,
  parseCookies,
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
} from '../utils/cookies.js';
import { AppError } from '../utils/errors.js';
import { parseInput } from '../utils/validate.js';
import { loginSchema, registerSchema } from '../validators/schemas.js';

function readRefreshTokenCookie(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  const value = cookies[REFRESH_COOKIE_NAME];
  return value && value.length > 0 ? value : undefined;
}

export async function register(req: Request, res: Response): Promise<void> {
  const input = parseInput(registerSchema, req.body);
  const result = await authService.registerUser(input);
  setRefreshCookie(res, result.refreshToken);
  res.status(201).json({ accessToken: result.accessToken, user: result.user });
}

export async function login(req: Request, res: Response): Promise<void> {
  const input = parseInput(loginSchema, req.body);
  const result = await authService.loginUser(input);
  setRefreshCookie(res, result.refreshToken);
  res.status(200).json({ accessToken: result.accessToken, user: result.user });
}

const PERMANENT_REFRESH_ERROR_CODES = new Set([
  'INVALID_REFRESH_TOKEN',
  'REFRESH_TOKEN_EXPIRED',
  'INVALID_TOKEN',
]);

export async function refresh(req: Request, res: Response): Promise<void> {
  const refreshToken = readRefreshTokenCookie(req);
  if (!refreshToken) {
    throw new AppError(401, 'REFRESH_TOKEN_MISSING', 'Refresh token cookie is required');
  }
  try {
    const result = await authService.refreshTokens(refreshToken);
    setRefreshCookie(res, result.refreshToken);
    res.status(200).json({ accessToken: result.accessToken, user: result.user });
  } catch (err) {
    // Only clear definitively invalid/expired cookies; clearing on REFRESH_TOKEN_REVOKED
    // could overwrite a freshly rotated cookie set by a concurrent tab.
    if (err instanceof AppError && PERMANENT_REFRESH_ERROR_CODES.has(err.code)) {
      clearRefreshCookie(res);
    }
    throw err;
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const refreshToken = readRefreshTokenCookie(req);
  await authService.logoutUser(user.id, refreshToken);
  clearRefreshCookie(res);
  res.status(204).send();
}

export async function me(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const profile = await authService.getCurrentUser(user.id);
  res.status(200).json({ user: profile });
}
