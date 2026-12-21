import type { ApiErrorPayload, AuthResponse } from '../types/api';

const BASE_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');
const ACCESS_TOKEN_KEY = 'taskforge_access_token';
const REFRESH_TOKEN_KEY = 'taskforge_refresh_token';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredAccessToken(): string | null {
  return localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setStoredTokens(accessToken: string, refreshToken: string): void {
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

export function clearStoredTokens(): void {
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

let inFlightRefresh: Promise<boolean> | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

async function refreshSession(): Promise<boolean> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) {
    return false;
  }

  try {
    const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as AuthResponse;
    setStoredTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const payload = (await res.json()) as ApiErrorPayload;
    if (payload?.error?.message) {
      return new ApiError(res.status, payload.error.code, payload.error.message, payload.error.details);
    }
  } catch {
    // Non-JSON error response
  }
  return new ApiError(res.status, 'HTTP_ERROR', res.statusText || `Request failed (${res.status})`);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  retryOn401?: boolean;
}

async function executeRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<{ status: number; data: T | null }> {
  const { method = 'GET', body, auth = true, retryOn401 = true } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = getStoredAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && auth && retryOn401) {
    if (!inFlightRefresh) {
      inFlightRefresh = refreshSession().finally(() => {
        inFlightRefresh = null;
      });
    }
    const refreshed = await inFlightRefresh;
    if (refreshed) {
      return executeRequest<T>(path, { ...options, retryOn401: false });
    }
    clearStoredTokens();
    onUnauthorizedCallback?.();
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return { status: 204, data: null };
  }

  const data = (await res.json()) as T;
  return { status: res.status, data };
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await executeRequest<T>(path, options);
  return res.data as T;
}

/**
 * Returns HTTP status alongside parsed data (null for 204 No Content).
 * Used by the Worker Queue Simulator to surface exact 200 / 204 / 409 outcomes.
 */
export async function apiRequestWithStatus<T>(
  path: string,
  options: RequestOptions = {}
): Promise<{ status: number; data: T | null }> {
  return executeRequest<T>(path, options);
}
