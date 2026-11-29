import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapOrder, mapPayment, mapSellerOrder } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';
import { TODAY, VA_PREFIX } from '@/lib/data';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;

    const role = req.nextUrl.searchParams.get('role');
    if (role === 'seller') {
      const sellerOrders = await prisma.sellerOrder.findMany({
        where: { ownerId: user.id },
        orderBy: { createdAt: 'desc' },
      });
      return NextResponse.json({ ok: true, sellerOrders: sellerOrders.map(mapSellerOrder) });
    }

    const rawOrders = await prisma.order.findMany({
      where: { buyerId: user.id },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({ ok: true, orders: rawOrders.map(mapOrder) });
  } catch (error) {
    console.error('Get orders error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil pesanan' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const buyerId = auth.user.id;

    const body = await req.json();
    const { groups, checkoutForm } = body || {};
    if (!Array.isArray(groups) || groups.length === 0 || !checkoutForm) {
      return NextResponse.json({ ok: false, error: 'Data pesanan tidak lengkap' }, { status: 400 });
    }

    const cod = checkoutForm.pay === 'cod';
    if (!cod && checkoutForm.pay !== 'va' && checkoutForm.pay !== 'ewallet' && checkoutForm.pay !== 'qris') {
      return NextResponse.json({ ok: false, error: 'Metode pembayaran tidak valid' }, { status: 400 });
    }
    if (cod && groups.length > 1) {
      return NextResponse.json({ ok: false, error: 'COD hanya tersedia untuk pesanan dari satu penjual.' }, { status: 400 });
    }

    const baseId = 'UPL-2610-0' + (500 + Math.floor(Math.random() * 400)) + '-' + String(Date.now()).slice(-3);
    const now = Date.now();
    const today = TODAY;

    const result = await prisma.$transaction(async (tx) => {
      const createdOrders = [];
      const orderIds: string[] = [];
      let totalAmount = 0;
      const purchasedProductIds: string[] = [];

      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const orderId = `${baseId}-${String.fromCharCode(65 + i)}`;
        orderIds.push(orderId);

        let subtotal = 0;
        const itemNames: string[] = [];
        const orderItemsCreate: Array<{ productId: string; qty: number; price: number; title: string }> = [];

        for (const item of g.items || []) {
          const pid = item?.p?.id || item?.id;
          const qty = Number(item?.qty);
          if (!pid || !Number.isInteger(qty) || qty < 1) {
            throw new Error('Item pesanan tidak valid.');
          }

          const product = await tx.product.findUnique({ where: { id: pid } });
          if (!product || product.hidden || product.stock < qty) {
            throw new Error(`Stok untuk produk ${product?.title || pid} tidak mencukupi.`);
          }

          await tx.product.update({
            where: { id: pid },
            data: {
              stock: { decrement: qty },
              sold: { increment: qty },
            },
          });

          await tx.listing.updateMany({
            where: { productId: pid },
            data: {
              stock: Math.max(0, product.stock - qty),
              ...(product.stock - qty <= 0 ? { status: 'habis' } : {}),
            },
          });

          subtotal += product.price * qty;
          itemNames.push(`${product.title} × ${qty}`);
          purchasedProductIds.push(pid);
          orderItemsCreate.push({
            productId: pid,
            qty,
            price: product.price,
            title: product.title,
          });
        }

        const shipCost = Math.max(0, Number(g.shipCost || 15000));
        const orderTotal = subtotal + shipCost;
        totalAmount += orderTotal;

        const dbOrder = await tx.order.create({
          data: {
            id: orderId,
            buyerId,
            sellerId: g.sid,
            date: today,
            ship: shipCost,
            status: cod ? 'dikemas' : 'menunggu',
            note: cod ? 'Bayar di tempat (COD): siapkan uang tunai saat kurir tiba.' : '',
            items: { create: orderItemsCreate },
          },
          include: { items: true },
        });

        const sellerUser = await tx.user.findUnique({ where: { id: g.sid } });
        if (sellerUser) {
          await tx.sellerOrder.create({
            data: {
              id: orderId,
              ownerId: g.sid,
              buyer: `${checkoutForm.name || auth.user.name}, ${checkoutForm.city || ''}`.replace(/,\s*$/, ''),
              items: itemNames.join(', '),
              total: orderTotal,
              status: cod ? 'dikemas' : 'baru',
              date: today,
            },
          });
        }

        createdOrders.push(mapOrder(dbOrder));
      }

      // Clear purchased items from cart
      if (purchasedProductIds.length > 0) {
        await tx.cartItem.deleteMany({
          where: { userId: buyerId, productId: { in: purchasedProductIds } },
        });
      }

      let payment = null;
      if (!cod) {
        const paymentId = 'PAY-' + String(now).slice(-6);
        const deadline = now + (checkoutForm.pay === 'va' ? 86400000 : 1800000);
        const bank = checkoutForm.bank || 'BCA';
        let vaNumber = VA_PREFIX[bank] || '8800';
        while (vaNumber.length < 16) vaNumber += String(Math.floor(Math.random() * 10));

        const dbPay = await tx.payment.create({
          data: {
            id: paymentId,
            amount: totalAmount,
            method: checkoutForm.pay,
            bank,
            wallet: checkoutForm.wallet || 'GoPay',
            va: vaNumber,
            createdAt: String(now),
            deadline: String(deadline),
            status: 'pending',
          },
        });

        await tx.order.updateMany({
          where: { id: { in: orderIds } },
          data: { paymentId },
        });

        payment = mapPayment({ ...dbPay, orders: orderIds.map((id) => ({ id })) });
      }

      return { orders: createdOrders, payment };
    });

    return NextResponse.json({ ok: true, orders: result.orders, payment: result.payment });
  } catch (error) {
    console.error('Create order error:', error);
    const msg = error instanceof Error ? error.message : 'Gagal membuat pesanan';
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
