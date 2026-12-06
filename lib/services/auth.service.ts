'use client';
/**
 * AuthService — terhubung ke Route Handlers /api/auth/* (SQLite + Prisma + bcryptjs + cookie bertanda tangan).
 */
import { __DEMO_PASSWORDS, AUTH_NOTE, LOGIN_MAX_ATTEMPTS } from '@/lib/data';
import { useDb, db, dbPatch } from '@/lib/store/db';
import { hydrateFromServer } from '@/lib/store/bootstrap';
import { useSession } from '@/lib/store/session';
import { useSortir } from '@/lib/store/sortir';
import { useCart } from '@/lib/store/cart';
import { useWishlist } from '@/lib/store/wishlist';
import { maskEmail } from '@/lib/format';
import type { Account, BuyerProfile } from '@/types/user';

const memPasswords = new Map<string, string>();
let lastLogoutAt = 0;
const passwordOf = (id: string) => memPasswords.get(id) ?? __DEMO_PASSWORDS[id];

const findByEmail = (email: string) => db().accounts.find((a) => a.email.toLowerCase() === email.trim().toLowerCase());

export const LOCKED_MSG = 'Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit, atau atur ulang kata sandi.';
export const OTP_TOO_MANY = 'Terlalu banyak percobaan. Kirim ulang kode untuk mencoba lagi.';
export const MAX_ATTEMPTS = LOGIN_MAX_ATTEMPTS;
export const EMAIL_TAKEN_MSG = 'Email ini sudah terdaftar. Masuk, atau atur ulang kata sandi jika lupa.';
export { maskEmail };

export type LoginResult = { ok: true; account: Account } | { ok: false; error: string; attempts: number; locked?: boolean };
export type SendOtpResult =
  | { ok: true; delivery: 'email' | 'in_app'; expiresInSec: number; previewCode?: string }
  | { ok: false; field?: 'email'; error: string };
export type VerifyOtpResult =
  | { ok: true; otpToken: string }
  | { ok: false; error: string; tries: number };

function syncProfile(acc: Account, profile?: BuyerProfile | null, resetUserSlices = false) {
  dbPatch((s) => ({
    accounts: [acc, ...s.accounts.filter((a) => a.id !== acc.id)],
    profile: profile || { ...s.profile, name: acc.name, email: acc.email, phone: acc.phone || '' },
    ...(resetUserSlices
      ? {
          orders: [],
          payments: [],
          listings: [],
          sellerOrders: [],
          sellerReviews: [],
        }
      : {}),
  }));
}

async function sendOtpRequest(email: string, purpose: 'register' | 'reset', name?: string): Promise<SendOtpResult> {
  const res = await fetch('/api/auth/send-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, purpose, ...(name ? { name } : {}) }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    return {
      ok: false,
      field: data?.field === 'email' ? 'email' : undefined,
      error: data?.error || 'Gagal mengirim kode verifikasi email.',
    };
  }
  return {
    ok: true,
    delivery: data.delivery === 'email' ? 'email' : 'in_app',
    expiresInSec: Number(data.expiresInSec) || 600,
    ...(typeof data.previewCode === 'string' ? { previewCode: data.previewCode } : {}),
  };
}

export const authService = {
  async login(email: string, pass: string, attempts: number): Promise<LoginResult> {
    if (attempts >= MAX_ATTEMPTS) return { ok: false, error: LOCKED_MSG, attempts, locked: true };

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: pass }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        const acc: Account = data.account;
        useSession.getState().setUser(acc.id, acc.role, data.sessionToken || null);
        syncProfile(acc, data.profile);
        await hydrateFromServer(true);
        return { ok: true, account: acc };
      }
      if (res.status === 403) {
        return { ok: false, attempts, error: data.error };
      }
      const n = attempts + 1;
      return {
        ok: false,
        attempts: n,
        locked: n >= MAX_ATTEMPTS,
        error: n >= MAX_ATTEMPTS ? LOCKED_MSG : `${data.error || 'Email atau kata sandi salah.'} Sisa percobaan: ${MAX_ATTEMPTS - n}.`,
      };
    } catch {
      const n = attempts + 1;
      return {
        ok: false,
        attempts: n,
        locked: n >= MAX_ATTEMPTS,
        error: 'Tidak dapat terhubung ke server. Coba lagi sebentar.',
      };
    }
  },

  logout() {
    lastLogoutAt = Date.now();
    useSession.getState().setUser(null);
    useCart.getState().setItems([]);
    useWishlist.getState().setIds([]);
    useSortir.getState().setSaved([]);
    fetch('/api/auth/logout', { method: 'POST' })
      .then(() => hydrateFromServer(true))
      .catch(() => {});
  },

  justLoggedOut() {
    return Date.now() - lastLogoutAt < 3000;
  },

  isEmailTaken(email: string) {
    return !!findByEmail(email);
  },

  async register(dto: { name: string; email: string; phone: string; pass: string }): Promise<SendOtpResult> {
    if (findByEmail(dto.email)) return { ok: false, field: 'email', error: EMAIL_TAKEN_MSG };
    return sendOtpRequest(dto.email, 'register', dto.name);
  },

  async resendOtp(email: string, purpose: 'register' | 'reset', name?: string): Promise<SendOtpResult> {
    return sendOtpRequest(email, purpose, name);
  },

  async verifyOtp(email: string, purpose: 'register' | 'reset', code: string, currentTries: number): Promise<VerifyOtpResult> {
    const clean = String(code).replace(/\D/g, '');
    if (currentTries >= 5) return { ok: false, error: OTP_TOO_MANY, tries: currentTries };
    if (clean.length !== 6) return { ok: false, error: 'Kode terdiri dari 6 angka.', tries: currentTries };

    const res = await fetch('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose, code: clean }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || typeof data.otpToken !== 'string') {
      const tries = typeof data?.tries === 'number' ? data.tries : currentTries + 1;
      return {
        ok: false,
        tries,
        error: data?.error || 'Kode verifikasi salah atau sudah kedaluwarsa.',
      };
    }
    return { ok: true, otpToken: data.otpToken };
  },

  async verifySignupOtp(dto: {
    name: string;
    email: string;
    phone: string;
    pass: string;
    otp?: string;
    otpToken?: string;
  }): Promise<Account> {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        password: dto.pass,
        ...(dto.otpToken ? { otpToken: dto.otpToken } : { otp: dto.otp }),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || 'Gagal mendaftar') as Error & { field?: string; tries?: number };
      err.field = data.field;
      err.tries = data.tries;
      throw err;
    }
    const acc: Account = data.account;
    memPasswords.set(acc.id, dto.pass);
    useSession.getState().setUser(acc.id, acc.role, data.sessionToken || null);
    useCart.getState().setItems([]);
    useWishlist.getState().setIds([]);
    useSortir.getState().setSaved([]);
    syncProfile(acc, data.profile, true);
    await hydrateFromServer(true);
    return acc;
  },

  async requestReset(email: string): Promise<SendOtpResult> {
    return sendOtpRequest(email, 'reset');
  },

  isSamePassword(email: string, pass: string) {
    const acc = findByEmail(email);
    return !!acc && passwordOf(acc.id) === pass;
  },

  async resetPassword(email: string, pass: string, otpToken: string): Promise<void> {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, newPassword: pass, otpToken }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Gagal mengatur ulang kata sandi');
    }
    const acc = findByEmail(email);
    if (acc) {
      memPasswords.set(acc.id, pass);
      if (useSession.getState().userId === acc.id) useSession.getState().setUser(null);
    }
  },

  loginNote(next: string | null): string {
    if (!next) return '';
    const map: [RegExp, string][] = [
      [/^\/checkout/, 'checkout'], [/^\/pesanan/, 'orders'], [/^\/profil/, 'profile'], [/^\/wishlist/, 'wishlist'],
      [/^\/jual/, 'sell'], [/^\/dashboard/, 'dash'], [/^\/buka-toko/, 'openShop'], [/^\/pembayaran/, 'payment'], [/^\/admin/, 'admin'],
    ];
    const hit = map.find(([re]) => re.test(next));
    return hit ? AUTH_NOTE[hit[1]] : 'Masuk dulu untuk melanjutkan.';
  },
};

export function useCurrentUser(): Account | null {
  const uid = useSession((s) => s.userId);
  const accounts = useDb((s) => s.accounts);
  return uid ? accounts.find((a) => a.id === uid) || null : null;
}

export const currentUser = (): Account | null => {
  const uid = useSession.getState().userId;
  return uid ? db().accounts.find((a) => a.id === uid) || null : null;
};

export function clearLocalOnLogout() {
  useSortir.getState().resetFlow();
}
