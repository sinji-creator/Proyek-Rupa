import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { createRateLimiter } from '@/lib/rate-limit';
import { normalizeEmail, verifyAndConsumeEmailOtp, type OtpPurpose } from '@/lib/server-otp';
import { EMAIL_RE } from '@/lib/validation';

const takeIpVerify = createRateLimiter(30, 10 * 60_000);

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
    const ipLimit = takeIpVerify(ip, Date.now());
    if (!ipLimit.ok) {
      return NextResponse.json(
        { ok: false, tries: 5, error: 'Terlalu banyak percobaan verifikasi. Tunggu sebentar lalu coba lagi.' },
        { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSec) } },
      );
    }

    await ensureSeeded(prisma);
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
    const purpose: OtpPurpose = body?.purpose === 'reset' ? 'reset' : 'register';
    const code = typeof body?.code === 'string' ? body.code : '';

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ ok: false, error: 'Format email tidak valid.' }, { status: 400 });
    }

    const result = await verifyAndConsumeEmailOtp({ email, purpose, code });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, tries: result.tries, error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json({ ok: true, otpToken: result.otpToken });
  } catch (error) {
    console.error('Verify OTP error:', error);
    return NextResponse.json(
      { ok: false, error: 'Gagal memverifikasi kode. Coba lagi sebentar.' },
      { status: 500 },
    );
  }
}
