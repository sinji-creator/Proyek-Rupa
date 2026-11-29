import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const rows = await prisma.wishlistItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ ok: true, ids: rows.map((r) => r.productId) });
  } catch (error) {
    console.error('Get wishlist error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil wishlist' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const productId = typeof body?.productId === 'string' ? body.productId : '';
    const mode = typeof body?.mode === 'string' ? body.mode : 'toggle';
    if (!productId) {
      return NextResponse.json({ ok: false, error: 'ID produk diperlukan' }, { status: 400 });
    }

    const existing = await prisma.wishlistItem.findUnique({
      where: { userId_productId: { userId: auth.user.id, productId } },
    });

    let status: 'added' | 'removed';
    if (mode === 'add') {
      if (!existing) {
        await prisma.wishlistItem.create({ data: { userId: auth.user.id, productId } });
      }
      status = 'added';
    } else if (mode === 'remove') {
      if (existing) {
        await prisma.wishlistItem.delete({ where: { id: existing.id } });
      }
      status = 'removed';
    } else if (existing) {
      await prisma.wishlistItem.delete({ where: { id: existing.id } });
      status = 'removed';
    } else {
      await prisma.wishlistItem.create({ data: { userId: auth.user.id, productId } });
      status = 'added';
    }

    const rows = await prisma.wishlistItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({ ok: true, status, ids: rows.map((r) => r.productId) });
  } catch (error) {
    console.error('Toggle wishlist error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui wishlist' }, { status: 500 });
  }
}
