import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { clearSessionCookies } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json();
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (!email || newPassword.length < 8) {
      return NextResponse.json({ ok: false, error: 'Email dan kata sandi baru minimal 8 karakter.' }, { status: 400 });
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
