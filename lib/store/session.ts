'use client';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeStorage } from './storage';

/** Nama cookie yang dibaca proxy.ts (middleware) untuk gating rute. */
export const SESSION_COOKIE = 'rupa_uid';
export const ROLE_COOKIE = 'rupa_role';

interface SessionState {
  /** Hanya id pengguna. Kata sandi tidak pernah disimpan. */
  userId: string | null;
  /** Token sesi bertanda tangan untuk fallback bila cookie pihak ketiga diblokir di iframe. */
  token: string | null;
  setUser: (userId: string | null, role?: string, token?: string | null) => void;
}

function writeCookies(userId: string | null, role?: string) {
  if (typeof document === 'undefined') return;
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const opts = isHttps ? '; path=/; SameSite=None; Secure' : '; path=/; SameSite=Lax';
  if (userId) {
    document.cookie = `${SESSION_COOKIE}=${encodeURIComponent(userId)}${opts}; max-age=${60 * 60 * 24 * 7}`;
    document.cookie = `${ROLE_COOKIE}=${role || 'user'}${opts}; max-age=${60 * 60 * 24 * 7}`;
  } else {
    document.cookie = `${SESSION_COOKIE}=${opts}; max-age=0`;
    document.cookie = `${ROLE_COOKIE}=${opts}; max-age=0`;
  }
}

export function authHeaders(): Record<string, string> {
  const token = useSession.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      userId: null,
      token: null,
      setUser: (userId, role, token) => {
        writeCookies(userId, role);
        set((s) => ({
          userId,
          token: userId ? (token !== undefined ? token : s.token) : null,
        }));
      },
    }),
    { name: 'rupa-session', storage: safeStorage, skipHydration: true },
  ),
);
