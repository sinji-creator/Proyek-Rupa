import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { createRateLimiter } from '@/lib/rate-limit';
import { issueEmailOtp, normalizeEmail, type OtpPurpose } from '@/lib/server-otp';
import { EMAIL_RE } from '@/lib/validation';

const takeIpToken = createRateLimiter(20, 10 * 60_000);
const takeEmailToken = createRateLimiter(5, 10 * 60_000);

function clientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const now = Date.now();
    const ip = clientIp(req);
    const ipLimit = takeIpToken(ip, now);
    if (!ipLimit.ok) {
      return NextResponse.json(
        { ok: false, error: 'Terlalu banyak permintaan kode verifikasi. Tunggu sebentar lalu coba lagi.' },
        { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSec) } },
      );
    }

    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
    const purpose: OtpPurpose = body?.purpose === 'reset' ? 'reset' : 'register';
    const name = typeof body?.name === 'string' ? body.name.trim() : undefined;

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json(
        { ok: false, field: 'email', error: 'Format email belum benar, contoh: nama@email.com.' },
        { status: 400 },
      );
    }

    const emailLimit = takeEmailToken(`${purpose}:${email}`, now);
    if (!emailLimit.ok) {
      return NextResponse.json(
        { ok: false, error: 'Permintaan kirim ulang terlalu sering. Tunggu sebentar lalu coba lagi.' },
        { status: 429, headers: { 'Retry-After': String(emailLimit.retryAfterSec) } },
      );
    }

    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });

    if (purpose === 'register' && existing) {
      return NextResponse.json(
        {
          ok: false,
          field: 'email',
          error: 'Email ini sudah terdaftar. Masuk, atau atur ulang kata sandi jika lupa.',
        },
        { status: 409 },
      );
    }

    // Untuk reset kata sandi saat pengiriman email eksternal aktif: jangan kirim email jika akun tak ada,
    // namun respons tetap identik untuk mencegah enumerasi akun.
    const skipEmailSend = purpose === 'reset' && !existing && Boolean(process.env.RESEND_API_KEY?.trim());
    const issued = await issueEmailOtp({ email, purpose, name, skipEmailSend });

    return NextResponse.json({
      ok: true,
      delivery: issued.delivery,
      expiresInSec: issued.expiresInSec,
      ...(issued.previewCode ? { previewCode: issued.previewCode } : {}),
    });
  } catch (error) {
    console.error('Send OTP error:', error);
    return NextResponse.json(
      { ok: false, error: 'Gagal membuat kode verifikasi email. Coba lagi sebentar.' },
      { status: 500 },
    );
  }
}
