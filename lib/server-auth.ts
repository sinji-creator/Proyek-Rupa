import crypto from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from './prisma';

export const SESSION_COOKIE = 'rupa_uid';
export const ROLE_COOKIE = 'rupa_role';
export const SIG_COOKIE = 'rupa_sig';

const globalForSecret = globalThis as typeof globalThis & { __rupaSessionSecret?: string };

function sessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  if (!globalForSecret.__rupaSessionSecret) {
    globalForSecret.__rupaSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForSecret.__rupaSessionSecret;
}

export function signSession(userId: string, role: string): string {
  return crypto
    .createHmac('sha256', sessionSecret())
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

export function setSessionCookies(res: NextResponse, userId: string, role: string) {
  const maxAge = 60 * 60 * 24 * 7;
  const sig = signSession(userId, role);
  res.cookies.set(SESSION_COOKIE, userId, {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    maxAge,
  });
  res.cookies.set(ROLE_COOKIE, role, {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    maxAge,
  });
  res.cookies.set(SIG_COOKIE, sig, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge,
  });
}

export function clearSessionCookies(res: NextResponse) {
  for (const name of [SESSION_COOKIE, ROLE_COOKIE, SIG_COOKIE]) {
    res.cookies.set(name, '', {
      path: '/',
      maxAge: 0,
    });
  }
}

export async function getSessionUser(req: NextRequest) {
  const uid = req.cookies.get(SESSION_COOKIE)?.value?.trim();
  const role = req.cookies.get(ROLE_COOKIE)?.value?.trim() || 'user';
  const sig = req.cookies.get(SIG_COOKIE)?.value?.trim();
  if (!uid || !sig) return null;
  if (!verifySessionSignature(uid, role, sig)) return null;

  const user = await prisma.user.findUnique({
    where: { id: uid },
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
