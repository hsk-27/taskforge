import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

function getAllowedOrigins(): Set<string> {
  return new Set(
    env.CORS_ORIGIN.split(',')
      .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Defense-in-depth CSRF protection for cookie-authenticated auth endpoints.
 * Works alongside HttpOnly + SameSite=Lax cookies and strict CORS credentials.
 */
export function verifyCookieOrigin(req: Request, _res: Response, next: NextFunction): void {
  const secFetchSite = req.headers['sec-fetch-site'];
  const isCrossSite = Array.isArray(secFetchSite)
    ? secFetchSite.some((v) => v.trim().toLowerCase() === 'cross-site')
    : typeof secFetchSite === 'string' && secFetchSite.trim().toLowerCase() === 'cross-site';
  if (isCrossSite) {
    throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Cross-site cookie requests are not allowed');
  }

  const allowedOrigins = getAllowedOrigins();
  const originHeader = req.headers.origin;

  if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
    const normalized = originHeader.trim().replace(/\/+$/, '').toLowerCase();
    if (!allowedOrigins.has(normalized)) {
      throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Request origin is not permitted');
    }
    next();
    return;
  }

  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim().length > 0) {
    let refererOrigin: string;
    try {
      refererOrigin = new URL(refererHeader.trim()).origin.replace(/\/+$/, '').toLowerCase();
    } catch {
      throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Malformed referer header');
    }
    if (!allowedOrigins.has(refererOrigin)) {
      throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Request referer origin is not permitted');
    }
  }

  next();
}
