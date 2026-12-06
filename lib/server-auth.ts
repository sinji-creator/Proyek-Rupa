import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from './prisma';

export const SESSION_COOKIE = 'rupa_uid';
export const ROLE_COOKIE = 'rupa_role';
export const SIG_COOKIE = 'rupa_sig';

const globalForSecret = globalThis as typeof globalThis & { __rupaSessionSecret?: string };

export function getServerSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  if (globalForSecret.__rupaSessionSecret) return globalForSecret.__rupaSessionSecret;

  const keyFile = path.join(os.tmpdir(), 'rupa-session-secret.key');
  try {
    if (fs.existsSync(keyFile)) {
      const stored = fs.readFileSync(keyFile, 'utf8').trim();
      if (stored.length >= 32) {
        globalForSecret.__rupaSessionSecret = stored;
        return stored;
      }
    }
  } catch {
    // fallback to generating in memory
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
  } catch {
    // ignore read-only fs
  }
  globalForSecret.__rupaSessionSecret = generated;
  return generated;
}

export function signSession(userId: string, role: string): string {
  return crypto
    .createHmac('sha256', getServerSecret())
    .update(`${userId}:${role}`)
    .digest('hex');
}

export function verifySessionSignature(userId: string, role: string, sig: string): boolean {
  const expected = signSession(userId, role);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(userId: string, role: string): string {
  return `${userId}.${role}.${signSession(userId, role)}`;
}

export function isHttpsRequest(req?: NextRequest): boolean {
  if (!req) return false;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  if (req.nextUrl?.protocol === 'https:') return true;
  const origin = req.headers.get('origin') || req.headers.get('referer') || '';
  return origin.startsWith('https://');
}

function cookieOptions(req: NextRequest | undefined, httpOnly: boolean, maxAge: number) {
  const https = isHttpsRequest(req);
  return {
    path: '/',
    httpOnly,
    sameSite: https ? ('none' as const) : ('lax' as const),
    secure: https,
    maxAge,
  };
}

export function setSessionCookies(res: NextResponse, userId: string, role: string, req?: NextRequest) {
  const maxAge = 60 * 60 * 24 * 7;
  const sig = signSession(userId, role);
  res.cookies.set(SESSION_COOKIE, userId, cookieOptions(req, false, maxAge));
  res.cookies.set(ROLE_COOKIE, role, cookieOptions(req, false, maxAge));
  res.cookies.set(SIG_COOKIE, sig, cookieOptions(req, true, maxAge));
}

export function clearSessionCookies(res: NextResponse, req?: NextRequest) {
  res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, false, 0));
  res.cookies.set(ROLE_COOKIE, '', cookieOptions(req, false, 0));
  res.cookies.set(SIG_COOKIE, '', cookieOptions(req, true, 0));
}

function extractCredentials(req: NextRequest): { uid: string; role: string; sig: string; fromCookie: boolean } | null {
  const cookieUid = req.cookies.get(SESSION_COOKIE)?.value?.trim();
  const cookieRole = req.cookies.get(ROLE_COOKIE)?.value?.trim() || 'user';
  const cookieSig = req.cookies.get(SIG_COOKIE)?.value?.trim();
  if (cookieUid && cookieSig) {
    return { uid: cookieUid, role: cookieRole, sig: cookieSig, fromCookie: true };
  }

  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const parts = token.split('.');
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      return { uid: parts[0], role: parts[1], sig: parts[2], fromCookie: false };
    }
  }

  return null;
}

export async function getSessionUser(req: NextRequest) {
  const creds = extractCredentials(req);
  if (!creds) return null;
  if (!verifySessionSignature(creds.uid, creds.role, creds.sig)) return null;

  const user = await prisma.user.findUnique({
    where: { id: creds.uid },
    include: { shop: true },
  });
  if (!user || user.status === 'diblokir') return null;
  return user;
}

export async function requireUser(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return { error: NextResponse.json({ ok: false, error: 'Silakan masuk terlebih dahulu.' }, { status: 401 }) };
  }
  return { user };
}

export async function requireAdmin(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return { error: NextResponse.json({ ok: false, error: 'Silakan masuk terlebih dahulu.' }, { status: 401 }) };
  }
  if (user.role !== 'admin') {
    return { error: NextResponse.json({ ok: false, error: 'Akses khusus admin.' }, { status: 403 }) };
  }
  return { user };
}
