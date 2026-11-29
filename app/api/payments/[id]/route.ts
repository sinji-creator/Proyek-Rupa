import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapPayment } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { id } = await params;

    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { orders: true },
    });
    if (!payment) {
      return NextResponse.json({ ok: false, error: 'Tagihan tidak ditemukan' }, { status: 404 });
    }
    const owns = payment.orders.some((o) => o.buyerId === auth.user.id) || auth.user.role === 'admin';
    if (!owns) {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses ke tagihan ini' }, { status: 403 });
    }

    return NextResponse.json({ ok: true, payment: mapPayment(payment) });
  } catch (error) {
    console.error('Get payment error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil tagihan' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { id } = await params;
    const body = await req.json();
    const status = body?.status;

    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { orders: { include: { items: true } } },
    });
    if (!payment) {
      return NextResponse.json({ ok: false, error: 'Tagihan tidak ditemukan' }, { status: 404 });
    }
    const owns = payment.orders.some((o) => o.buyerId === auth.user.id) || auth.user.role === 'admin';
    if (!owns) {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses ke tagihan ini' }, { status: 403 });
    }

    if (status === 'paid') {
      await prisma.$transaction(async (tx) => {
        await tx.payment.update({ where: { id }, data: { status: 'paid' } });
        for (const order of payment.orders) {
          if (order.status === 'menunggu') {
            await tx.order.update({ where: { id: order.id }, data: { status: 'dikemas' } });
            await tx.sellerOrder.updateMany({ where: { id: order.id }, data: { status: 'dikemas' } });
          }
        }
      });
      return NextResponse.json({ ok: true, status: 'paid' });
    }

    if (status === 'expired') {
      if (payment.status !== 'pending') {
        return NextResponse.json({ ok: true, status: payment.status });
      }
      await prisma.$transaction(async (tx) => {
        await tx.payment.update({ where: { id }, data: { status: 'expired' } });
        for (const order of payment.orders) {
          if (order.status === 'menunggu') {
            for (const item of order.items) {
              await tx.product.update({
                where: { id: item.productId },
                data: {
                  stock: { increment: item.qty },
                  sold: { decrement: item.qty },
                },
              });
            }
            await tx.order.update({
              where: { id: order.id },
              data: {
                status: 'dibatalkan',
                note: 'Dibatalkan otomatis karena batas waktu pembayaran habis. Stok dikembalikan ke penjual.',
              },
            });
            await tx.sellerOrder.updateMany({
              where: { id: order.id },
              data: { status: 'dibatalkan' },
            });
          }
        }
      });
      return NextResponse.json({ ok: true, status: 'expired' });
    }

    return NextResponse.json({ ok: false, error: 'Status tidak valid' }, { status: 400 });
  } catch (error) {
    console.error('Update payment error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memproses pembayaran' }, { status: 500 });
  }
}
