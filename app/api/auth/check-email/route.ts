import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { EMAIL_RE } from '@/lib/validation';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ ok: false, error: 'Format email belum benar, contoh: nama@email.com.' }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    return NextResponse.json({ ok: true, available: !existing });
  } catch (error) {
    console.error('Check email error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memeriksa ketersediaan email.' }, { status: 500 });
  }
}
