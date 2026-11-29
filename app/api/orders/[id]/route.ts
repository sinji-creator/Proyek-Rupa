import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapOrder, mapSellerOrder } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { id } = await params;

    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!order) {
      return NextResponse.json({ ok: false, error: 'Pesanan tidak ditemukan' }, { status: 404 });
    }
    if (order.buyerId !== auth.user.id && order.sellerId !== auth.user.id && auth.user.role !== 'admin') {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses ke pesanan ini' }, { status: 403 });
    }

    return NextResponse.json({ ok: true, order: mapOrder(order) });
  } catch (error) {
    console.error('Get order detail error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil detail pesanan' }, { status: 500 });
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
    const { action, status, resi, note, stars, text } = body || {};

    const [existingOrder, existingSellerOrder] = await Promise.all([
      prisma.order.findUnique({ where: { id }, include: { items: true } }),
      prisma.sellerOrder.findUnique({ where: { id } }),
    ]);

    if (!existingOrder && !existingSellerOrder) {
      return NextResponse.json({ ok: false, error: 'Pesanan tidak ditemukan' }, { status: 404 });
    }

    const isBuyer = existingOrder?.buyerId === user.id;
    const isSeller = (existingOrder?.sellerId === user.id) || (existingSellerOrder?.ownerId === user.id);
    const isAdmin = user.role === 'admin';

    if (!isBuyer && !isSeller && !isAdmin) {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses memperbarui pesanan ini' }, { status: 403 });
    }

    // Seller actions: pack / ship
    if (action === 'pack' || action === 'ship') {
      if (!isSeller && !isAdmin) {
        return NextResponse.json({ ok: false, error: 'Hanya penjual yang dapat memproses pengiriman.' }, { status: 403 });
      }
      const nextStatus = action === 'pack' ? 'dikemas' : 'dikirim';
      const cleanResi = action === 'ship' ? String(resi || '').trim().toUpperCase() : undefined;

      const updated = await prisma.$transaction(async (tx) => {
        const so = existingSellerOrder
          ? await tx.sellerOrder.update({
              where: { id },
              data: { status: nextStatus, ...(cleanResi ? { resi: cleanResi } : {}) },
            })
          : null;
        const ord = existingOrder
          ? await tx.order.update({
              where: { id },
              data: { status: nextStatus, ...(cleanResi ? { resi: cleanResi } : {}) },
              include: { items: true },
            })
          : null;
        return { so, ord };
      });

      return NextResponse.json({
        ok: true,
        order: updated.ord ? mapOrder(updated.ord) : null,
        sellerOrder: updated.so ? mapSellerOrder(updated.so) : null,
      });
    }

    // Buyer cancel
    if (action === 'cancel' || status === 'dibatalkan') {
      if (!existingOrder) {
        return NextResponse.json({ ok: false, error: 'Pesanan tidak ditemukan' }, { status: 404 });
      }
      if (!isBuyer && !isAdmin) {
        return NextResponse.json({ ok: false, error: 'Hanya pembeli yang dapat membatalkan pesanan.' }, { status: 403 });
      }
      if (existingOrder.status === 'dikirim' || existingOrder.status === 'selesai' || existingOrder.status === 'dibatalkan') {
        return NextResponse.json({ ok: false, error: 'Pesanan tidak dapat dibatalkan pada tahap ini.' }, { status: 400 });
      }

      const updated = await prisma.$transaction(async (tx) => {
        for (const item of existingOrder.items) {
          await tx.product.update({
            where: { id: item.productId },
            data: {
              stock: { increment: item.qty },
              sold: { decrement: item.qty },
            },
          });
        }
        const ord = await tx.order.update({
          where: { id },
          data: {
            status: 'dibatalkan',
            note: note || 'Dibatalkan olehmu sebelum paket dikirim. Dana dikembalikan (simulasi).',
          },
          include: { items: true },
        });
        if (existingSellerOrder) {
          await tx.sellerOrder.update({
            where: { id },
            data: { status: 'dibatalkan' },
          });
        }
        return ord;
      });

      return NextResponse.json({ ok: true, order: mapOrder(updated) });
    }

    // Buyer confirm received
    if (action === 'confirm' || status === 'selesai') {
      if (!existingOrder) {
        return NextResponse.json({ ok: false, error: 'Pesanan tidak ditemukan' }, { status: 404 });
      }
      if (!isBuyer && !isAdmin) {
        return NextResponse.json({ ok: false, error: 'Hanya pembeli yang dapat mengonfirmasi penerimaan.' }, { status: 403 });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const ord = await tx.order.update({
          where: { id },
          data: { status: 'selesai' },
          include: { items: true },
        });
        if (existingSellerOrder) {
          await tx.sellerOrder.update({
            where: { id },
            data: { status: 'selesai' },
          });
        }
        return ord;
      });

      return NextResponse.json({ ok: true, order: mapOrder(updated) });
    }

    // Buyer submit review
    if (action === 'review') {
      if (!existingOrder) {
        return NextResponse.json({ ok: false, error: 'Pesanan tidak ditemukan' }, { status: 404 });
      }
      if (!isBuyer) {
        return NextResponse.json({ ok: false, error: 'Hanya pembeli yang dapat memberi ulasan.' }, { status: 403 });
      }
      const ratingNum = Math.min(5, Math.max(1, Number(stars || 5)));

      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id },
          data: { reviewed: true },
        });

        for (const item of existingOrder.items) {
          await tx.review.create({
            data: {
              productId: item.productId,
              sellerId: existingOrder.sellerId,
              authorName: user.name,
              rating: ratingNum,
              text: String(text || '').trim(),
              date: 'Hari ini',
              productTitle: item.title,
            },
          });

          const prodReviews = await tx.review.findMany({
            where: { productId: item.productId },
            select: { rating: true },
          });
          const nrev = prodReviews.length;
          const avg = nrev > 0 ? prodReviews.reduce((a, r) => a + r.rating, 0) / nrev : ratingNum;
          await tx.product.update({
            where: { id: item.productId },
            data: { nrev, rating: Math.round(avg * 10) / 10 },
          });
        }
      });

      return NextResponse.json({ ok: true, message: 'Ulasan berhasil disimpan' });
    }

    return NextResponse.json({ ok: false, error: 'Aksi tidak valid' }, { status: 400 });
  } catch (error) {
    console.error('Update order error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui pesanan' }, { status: 500 });
  }
}
