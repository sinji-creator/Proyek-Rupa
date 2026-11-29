import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapProduct, mapProductReview, mapSeller } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const { id } = await params;
    const p = await prisma.product.findUnique({
      where: { id },
      include: { reviews: true },
    });

    if (!p) {
      return NextResponse.json({ ok: false, error: 'Produk tidak ditemukan' }, { status: 404 });
    }

    const seller = await prisma.sellerProfile.findFirst({
      where: { userId: p.sellerId },
    });

    return NextResponse.json({
      ok: true,
      product: mapProduct(p),
      seller: seller ? mapSeller(seller.userId, seller) : null,
      reviews: p.reviews.map(mapProductReview),
    });
  } catch (error) {
    console.error('Get product detail error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil detail produk' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;
    const { id } = await params;
    const body = await req.json();

    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) {
      return NextResponse.json({ ok: false, error: 'Produk tidak ditemukan' }, { status: 404 });
    }
    if (product.sellerId !== user.id && user.role !== 'admin') {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses mengubah produk ini' }, { status: 403 });
    }

    const data: Record<string, unknown> = {};
    if (typeof body.title === 'string' && body.title.trim()) data.title = body.title.trim();
    if (body.price !== undefined && Number.isFinite(Number(body.price))) data.price = Math.round(Number(body.price));
    if (body.stock !== undefined && Number.isFinite(Number(body.stock))) data.stock = Math.max(0, Math.round(Number(body.stock)));
    if (typeof body.hidden === 'boolean') data.hidden = body.hidden;
    if (typeof body.note === 'string') data.note = body.note;

    const updated = await prisma.product.update({
      where: { id },
      data,
    });

    return NextResponse.json({ ok: true, product: mapProduct(updated) });
  } catch (error) {
    console.error('Update product error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui produk' }, { status: 500 });
  }
}
