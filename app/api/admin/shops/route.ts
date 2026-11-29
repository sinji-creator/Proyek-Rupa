import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { requireAdmin } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const shops = await prisma.sellerProfile.findMany({
      include: { user: { select: { id: true, name: true, email: true, role: true, status: true } } },
    });
    return NextResponse.json({ ok: true, shops });
  } catch (error) {
    console.error('Get shops error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil data verifikasi toko' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const userId = typeof body?.userId === 'string' ? body.userId : '';
    const approved = Boolean(body?.approved);
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

    const shop = await prisma.sellerProfile.findUnique({ where: { userId } });
    if (!shop) {
      return NextResponse.json({ ok: false, error: 'Toko tidak ditemukan' }, { status: 404 });
    }

    const updated = await prisma.sellerProfile.update({
      where: { userId },
      data: {
        status: approved ? 'verified' : 'rejected',
        note: approved ? '' : reason,
      },
    });
    return NextResponse.json({ ok: true, shop: updated });
  } catch (error) {
    console.error('Verify shop error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memverifikasi toko' }, { status: 500 });
  }
}
