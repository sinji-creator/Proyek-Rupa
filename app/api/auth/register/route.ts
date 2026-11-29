import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapAccount, mapBuyerProfile } from '@/lib/backend-mappers';
import { setSessionCookies } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!name || !email || password.length < 8) {
      return NextResponse.json({ ok: false, error: 'Data registrasi tidak lengkap.' }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { ok: false, error: 'Email ini sudah terdaftar. Masuk, atau atur ulang kata sandi jika lupa.' },
        { status: 409 },
      );
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const user = await prisma.user.create({
      data: {
        name,
        email,
        phone,
        password: hashedPassword,
        role: 'user',
        status: 'aktif',
        joined: 'Oktober 2026',
        buyerProfile: {
          create: {
            city: 'Bandung',
            bio: '',
            notifOrder: true,
            notifChat: true,
            notifSortir: true,
            notifPromo: false,
            delPhoto: false,
            personal: true,
          },
        },
      },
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

    const account = mapAccount(user);
    const profile = mapBuyerProfile(user, user.buyerProfile);
    const res = NextResponse.json({ ok: true, account, profile });
    setSessionCookies(res, user.id, user.role);
    return res;
  } catch (error) {
    console.error('Register error:', error);
    return NextResponse.json({ ok: false, error: 'Terjadi kesalahan pada server.' }, { status: 500 });
  }
}
