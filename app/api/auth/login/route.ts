import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapAccount, mapBuyerProfile } from '@/lib/backend-mappers';
import { createSessionToken, setSessionCookies } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !password) {
      return NextResponse.json({ ok: false, error: 'Email dan kata sandi wajib diisi.' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        shop: true,
        buyerProfile: {
          include: {
            addresses: true,
            savedAnalyses: true,
          },
        },
      },
    });

    if (!user || !bcrypt.compareSync(password, user.password)) {
      return NextResponse.json({ ok: false, error: 'Email atau kata sandi salah.' }, { status: 401 });
    }

    if (user.status === 'diblokir') {
      return NextResponse.json(
        { ok: false, error: 'Akun ini dinonaktifkan karena melanggar aturan marketplace. Hubungi tim bantuan Rupa.' },
        { status: 403 },
      );
    }

    const account = mapAccount(user);
    const profile = mapBuyerProfile(user, user.buyerProfile);
    const sessionToken = createSessionToken(user.id, user.role);
    const res = NextResponse.json({ ok: true, account, profile, sessionToken });
    setSessionCookies(res, user.id, user.role, req);
    return res;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ ok: false, error: 'Terjadi kesalahan pada server.' }, { status: 500 });
  }
}
