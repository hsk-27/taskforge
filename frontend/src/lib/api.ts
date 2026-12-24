import type { ApiErrorPayload, AuthResponse } from '../types/api';

const BASE_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');

// Keep the short-lived access token in memory only; refresh tokens live in HttpOnly cookies.
let accessTokenMemory: string | null = null;
let inFlightRefresh: Promise<AuthResponse | null> | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
let serverClockOffsetMs = 0;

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

export function getAccessToken(): string | null {
  return accessTokenMemory;
}

export function setAccessToken(token: string | null): void {
  accessTokenMemory = token;
}

export function clearAccessToken(): void {
  accessTokenMemory = null;
}

/**
 * Returns the current timestamp aligned with the API server's HTTP Date header
 * so lease countdowns stay accurate even when container/VM clocks drift slightly.
 */
export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

function syncServerClock(res: Response): void {
  const dateHeader = res.headers.get('Date');
  if (!dateHeader) {
    return;
  }
  const parsed = Date.parse(dateHeader);
  if (Number.isFinite(parsed)) {
    serverClockOffsetMs = parsed - Date.now();
  }
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

/**
 * Calls POST /api/auth/refresh using the HttpOnly refresh cookie.
 * Deduplicates simultaneous refresh attempts within the current tab.
 */
export async function refreshSession(): Promise<AuthResponse | null> {
  if (!inFlightRefresh) {
    inFlightRefresh = (async () => {
      try {
        const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
        });
        syncServerClock(res);
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as AuthResponse;
        setAccessToken(data.accessToken);
        return data;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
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
  if (auth && accessTokenMemory) {
    headers.Authorization = `Bearer ${accessTokenMemory}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  syncServerClock(res);

  if (res.status === 401 && auth && retryOn401) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return executeRequest<T>(path, { ...options, retryOn401: false });
    }
    clearAccessToken();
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
