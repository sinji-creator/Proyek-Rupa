import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapSeller, mapShop } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const shop = await prisma.sellerProfile.findUnique({
      where: { userId: auth.user.id },
    });
    return NextResponse.json({ ok: true, shop: mapShop(shop) });
  } catch (error) {
    console.error('Get shop error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil data toko' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;

    if (user.role === 'admin') {
      return NextResponse.json({ ok: false, error: 'Akun admin tidak dapat membuka toko.' }, { status: 403 });
    }
    if (user.shop) {
      return NextResponse.json({ ok: false, error: 'Kamu sudah memiliki toko.' }, { status: 409 });
    }

    const body = await req.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const city = typeof body?.city === 'string' ? body.city.trim() : 'Bandung';
    const desc = typeof body?.desc === 'string' ? body.desc.trim() : '';
    const bank = typeof body?.bank === 'string' ? body.bank.trim() : '';
    const acct = typeof body?.acct === 'string' ? body.acct.replace(/[\s-]/g, '') : '';
    const holder = typeof body?.holder === 'string' ? body.holder.trim() : '';

    if (!name || !bank || !acct || !holder) {
      return NextResponse.json({ ok: false, error: 'Formulir buka toko belum lengkap' }, { status: 400 });
    }

    const allShops = await prisma.sellerProfile.findMany({ select: { name: true } });
    if (allShops.some((s) => s.name.trim().toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ ok: false, error: 'Nama toko ini sudah dipakai. Coba variasi lain.' }, { status: 409 });
    }

    const shop = await prisma.sellerProfile.create({
      data: {
        userId: user.id,
        name,
        city,
        desc,
        bank,
        acct,
        holder,
        status: 'pending',
        note: '',
        rating: 0,
        nrev: 0,
        resp: '± 1 jam',
        accepts: '',
      },
    });

    return NextResponse.json({
      ok: true,
      shop: mapShop(shop),
      seller: mapSeller(user.id, shop),
    });
  } catch (error) {
    console.error('Open shop error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal membuka toko' }, { status: 500 });
  }
}
