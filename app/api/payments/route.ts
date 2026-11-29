import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { VA_PREFIX } from '@/lib/data';
import type { Payment } from '@/types/payment';

export async function POST(req: NextRequest) {
  try {
    const { orderIds, amount, method = 'va', bank = 'BCA', wallet = 'GoPay' } = await req.json();
    if (!Array.isArray(orderIds) || orderIds.length === 0 || !amount) {
      return NextResponse.json({ ok: false, error: 'Data tagihan tidak lengkap' }, { status: 400 });
    }

    const now = Date.now();
    const id = 'PAY-' + String(now).slice(-6);
    const deadline = now + (method === 'va' ? 24 * 3600 * 1000 : 30 * 60 * 1000);
    let va = VA_PREFIX[bank] || '8800';
    while (va.length < 16) va += String(Math.floor(Math.random() * 10));

    await prisma.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          id,
          amount: Number(amount),
          method,
          bank,
          wallet,
          va,
          createdAt: String(now),
          deadline: String(deadline),
          status: 'pending',
        },
      });
      await tx.order.updateMany({
        where: { id: { in: orderIds } },
        data: { paymentId: id },
      });
    });

    const payment: Payment = {
      id,
      orderIds,
      amount: Number(amount),
      method,
      bank,
      wallet,
      va,
      createdAt: now,
      deadline,
      status: 'pending',
    };

    return NextResponse.json({ ok: true, payment });
  } catch (error) {
    console.error('Create payment error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal membuat tagihan' }, { status: 500 });
  }
}
