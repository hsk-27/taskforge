import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  apiRequest,
  clearAccessToken,
  getAccessToken,
  refreshSession,
  setAccessToken,
  setUnauthorizedHandler,
} from '../lib/api';
import type { AuthResponse, User } from '../types/api';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    role: 'MEMBER' | 'WORKER';
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const AUTH_CHANNEL_NAME = 'taskforge-auth';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    return () => setUnauthorizedHandler(null);
  }, []);

  // Propagate sign-outs across open tabs.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return;
    }
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data === 'logout') {
        clearAccessToken();
        setUser(null);
      }
    };
    return () => channel.close();
  }, []);

  // Restore session on reload via the HttpOnly refresh cookie (no localStorage tokens).
  useEffect(() => {
    let cancelled = false;
    refreshSession()
      .then((session) => {
        if (cancelled) {
          return;
        }
        if (session) {
          setAccessToken(session.accessToken);
          setUser(session.user);
        } else {
          clearAccessToken();
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
      retryOn401: false,
    });
    setAccessToken(res.accessToken);
    setUser(res.user);
  }, []);

  const register = useCallback(
    async (input: { name: string; email: string; password: string; role: 'MEMBER' | 'WORKER' }) => {
      const res = await apiRequest<AuthResponse>('/api/auth/register', {
        method: 'POST',
        body: input,
        auth: false,
        retryOn401: false,
      });
      setAccessToken(res.accessToken);
      setUser(res.user);
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      if (getAccessToken()) {
        await apiRequest<void>('/api/auth/logout', {
          method: 'POST',
        });
      }
    } catch {
      // Clear local session regardless of server logout outcome.
    } finally {
      clearAccessToken();
      setUser(null);
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
        channel.postMessage('logout');
        channel.close();
      }
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
