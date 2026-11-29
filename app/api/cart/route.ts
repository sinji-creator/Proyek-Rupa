import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const items = await prisma.cartItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({
      ok: true,
      items: items.map((c) => ({ id: c.productId, qty: c.qty })),
    });
  } catch (error) {
    console.error('Get cart error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil keranjang' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const productId = typeof body?.productId === 'string' ? body.productId : '';
    const qty = Number(body?.qty ?? 1);
    if (!productId || !Number.isInteger(qty) || qty < 1) {
      return NextResponse.json({ ok: false, error: 'Data keranjang tidak valid' }, { status: 400 });
    }

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product || product.hidden || product.stock <= 0) {
      return NextResponse.json({ ok: false, error: 'Produk tidak tersedia' }, { status: 400 });
    }

    const existing = await prisma.cartItem.findUnique({
      where: { userId_productId: { userId: auth.user.id, productId } },
    });

    const nextQty = (existing?.qty || 0) + qty;
    if (nextQty > product.stock) {
      return NextResponse.json({ ok: false, error: `Stok tersisa ${product.stock}` }, { status: 400 });
    }

    await prisma.cartItem.upsert({
      where: { userId_productId: { userId: auth.user.id, productId } },
      update: { qty: nextQty },
      create: { userId: auth.user.id, productId, qty: nextQty },
    });

    const items = await prisma.cartItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({ ok: true, items: items.map((c) => ({ id: c.productId, qty: c.qty })) });
  } catch (error) {
    console.error('Add cart error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menambah ke keranjang' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const productId = typeof body?.productId === 'string' ? body.productId : '';
    const qty = Number(body?.qty);
    if (!productId || !Number.isInteger(qty)) {
      return NextResponse.json({ ok: false, error: 'Data keranjang tidak valid' }, { status: 400 });
    }

    if (qty < 1) {
      await prisma.cartItem.deleteMany({
        where: { userId: auth.user.id, productId },
      });
    } else {
      const product = await prisma.product.findUnique({ where: { id: productId } });
      if (!product || qty > product.stock) {
        return NextResponse.json({ ok: false, error: `Stok tersisa ${product?.stock ?? 0}` }, { status: 400 });
      }
      await prisma.cartItem.upsert({
        where: { userId_productId: { userId: auth.user.id, productId } },
        update: { qty },
        create: { userId: auth.user.id, productId, qty },
      });
    }

    const items = await prisma.cartItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'asc' },
    });
    return NextResponse.json({ ok: true, items: items.map((c) => ({ id: c.productId, qty: c.qty })) });
  } catch (error) {
    console.error('Update cart error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui keranjang' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const list = Array.isArray(body?.items) ? body.items : [];

    await prisma.$transaction(async (tx) => {
      await tx.cartItem.deleteMany({ where: { userId: auth.user.id } });
      for (const it of list) {
        if (typeof it?.id === 'string' && Number.isInteger(it?.qty) && it.qty > 0) {
          await tx.cartItem.create({
            data: { userId: auth.user.id, productId: it.id, qty: it.qty },
          });
        }
      }
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Replace cart error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menyinkronkan keranjang' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const productId = req.nextUrl.searchParams.get('productId');
    if (productId) {
      await prisma.cartItem.deleteMany({
        where: { userId: auth.user.id, productId },
      });
    } else {
      await prisma.cartItem.deleteMany({ where: { userId: auth.user.id } });
    }

    const items = await prisma.cartItem.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'asc' },
    });
    return NextResponse.json({ ok: true, items: items.map((c) => ({ id: c.productId, qty: c.qty })) });
  } catch (error) {
    console.error('Delete cart error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menghapus keranjang' }, { status: 500 });
  }
}
