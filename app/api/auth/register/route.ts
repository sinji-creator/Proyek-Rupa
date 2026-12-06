import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapAccount, mapBuyerProfile } from '@/lib/backend-mappers';
import { createSessionToken, setSessionCookies } from '@/lib/server-auth';
import { verifyAndConsumeEmailOtp, verifyOtpProofToken } from '@/lib/server-otp';
import { EMAIL_RE, pwRules } from '@/lib/validation';

function formatJoinedMonth(): string {
  try {
    const label = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date());
    return label.charAt(0).toUpperCase() + label.slice(1);
  } catch {
    return 'November 2026';
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'Permintaan pendaftaran tidak valid.' }, { status: 400 });
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const otpToken = typeof body.otpToken === 'string' ? body.otpToken.trim() : '';

    if (name.length < 3) {
      return NextResponse.json({ ok: false, field: 'name', error: 'Tulis nama lengkap, minimal 3 huruf.' }, { status: 400 });
    }
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ ok: false, field: 'email', error: 'Format email belum benar, contoh: nama@email.com.' }, { status: 400 });
    }
    if (!pwRules(password).ok) {
      return NextResponse.json(
        { ok: false, field: 'pass', error: 'Kata sandi minimal 8 karakter dan mengandung huruf serta angka.' },
        { status: 400 },
      );
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { ok: false, field: 'email', error: 'Email ini sudah terdaftar. Masuk, atau atur ulang kata sandi jika lupa.' },
        { status: 409 },
      );
    }

    if (otpToken) {
      if (!verifyOtpProofToken(email, 'register', otpToken)) {
        return NextResponse.json(
          { ok: false, field: 'otp', error: 'Sesi verifikasi email sudah kedaluwarsa. Kirim ulang kode.' },
          { status: 400 },
        );
      }
    } else {
      const otpResult = await verifyAndConsumeEmailOtp({ email, purpose: 'register', code: otp });
      if (!otpResult.ok) {
        return NextResponse.json(
          { ok: false, field: 'otp', tries: otpResult.tries, error: otpResult.error },
          { status: otpResult.status },
        );
      }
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
        joined: formatJoinedMonth(),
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
    const sessionToken = createSessionToken(user.id, user.role);
    const res = NextResponse.json({ ok: true, account, profile, sessionToken });
    setSessionCookies(res, user.id, user.role, req);
    return res;
  } catch (error: unknown) {
    const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: unknown }).code) : '';
    if (code === 'P2002') {
      return NextResponse.json(
        { ok: false, field: 'email', error: 'Email ini sudah terdaftar. Masuk, atau atur ulang kata sandi jika lupa.' },
        { status: 409 },
      );
    }
    console.error('Register error:', error);
    return NextResponse.json({ ok: false, error: 'Terjadi kesalahan pada server.' }, { status: 500 });
  }
}
