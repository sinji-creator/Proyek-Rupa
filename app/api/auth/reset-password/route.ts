import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { clearSessionCookies } from '@/lib/server-auth';
import { verifyAndConsumeEmailOtp, verifyOtpProofToken } from '@/lib/server-otp';
import { pwRules } from '@/lib/validation';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    const otpToken = typeof body?.otpToken === 'string' ? body.otpToken.trim() : '';
    const otp = typeof body?.otp === 'string' ? body.otp.trim() : '';

    if (!email || !pwRules(newPassword).ok) {
      return NextResponse.json({ ok: false, error: 'Email dan kata sandi baru minimal 8 karakter (huruf dan angka).' }, { status: 400 });
    }

    if (otpToken) {
      if (!verifyOtpProofToken(email, 'reset', otpToken)) {
        return NextResponse.json({ ok: false, error: 'Sesi verifikasi kode sudah kedaluwarsa. Ulangi proses verifikasi email.' }, { status: 400 });
      }
    } else if (otp) {
      const otpResult = await verifyAndConsumeEmailOtp({ email, purpose: 'reset', code: otp });
      if (!otpResult.ok) {
        return NextResponse.json({ ok: false, error: otpResult.error }, { status: otpResult.status });
      }
    } else {
      return NextResponse.json({ ok: false, error: 'Kode verifikasi email diperlukan untuk mengatur ulang kata sandi.' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (user) {
      const hashedPassword = bcrypt.hashSync(newPassword, 10);
      await prisma.user.update({
        where: { id: user.id },
        data: { password: hashedPassword },
      });
    }

    const res = NextResponse.json({ ok: true, message: 'Kata sandi berhasil diatur ulang.' });
    clearSessionCookies(res, req);
    return res;
  } catch (error) {
    console.error('Reset password error:', error);
    return NextResponse.json({ ok: false, error: 'Terjadi kesalahan pada server.' }, { status: 500 });
  }
}
