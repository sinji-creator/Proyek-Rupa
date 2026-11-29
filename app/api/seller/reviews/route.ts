import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { requireUser } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;

    const body = await req.json();
    const index = Number(body?.index);
    const reply = typeof body?.reply === 'string' ? body.reply.trim() : '';

    if (!Number.isInteger(index) || index < 0 || !reply) {
      return NextResponse.json({ ok: false, error: 'Data balasan ulasan tidak valid' }, { status: 400 });
    }

    const reviews = await prisma.review.findMany({
      where: { sellerId: user.id },
      orderBy: { createdAt: 'asc' },
    });

    const target = reviews[index];
    if (!target) {
      return NextResponse.json({ ok: false, error: 'Ulasan tidak ditemukan' }, { status: 404 });
    }

    const updated = await prisma.review.update({
      where: { id: target.id },
      data: { reply },
    });

    return NextResponse.json({ ok: true, review: updated });
  } catch (error) {
    console.error('Reply review error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menyimpan balasan ulasan' }, { status: 500 });
  }
}
