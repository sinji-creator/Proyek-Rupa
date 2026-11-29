import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { requireUser } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const uid = auth.user.id;

    const body = await req.json();
    const label = typeof body?.label === 'string' ? body.label.trim() : '';
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!label || !text) {
      return NextResponse.json({ ok: false, error: 'Data alamat tidak lengkap' }, { status: 400 });
    }

    const bp = await prisma.buyerProfile.upsert({
      where: { userId: uid },
      update: {},
      create: { userId: uid },
    });

    const address = await prisma.address.create({
      data: {
        id: 'a' + Date.now(),
        buyerProfileId: bp.id,
        label,
        text,
        main: false,
      },
    });

    return NextResponse.json({ ok: true, address });
  } catch (error) {
    console.error('Add address error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menambah alamat' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const uid = auth.user.id;

    const body = await req.json();
    const addressId = typeof body?.addressId === 'string' ? body.addressId : '';
    if (!addressId) {
      return NextResponse.json({ ok: false, error: 'ID alamat diperlukan' }, { status: 400 });
    }

    const bp = await prisma.buyerProfile.findUnique({ where: { userId: uid } });
    if (!bp) {
      return NextResponse.json({ ok: false, error: 'Profil tidak ditemukan' }, { status: 404 });
    }

    const owned = await prisma.address.findFirst({ where: { id: addressId, buyerProfileId: bp.id } });
    if (!owned) {
      return NextResponse.json({ ok: false, error: 'Alamat tidak ditemukan' }, { status: 404 });
    }

    await prisma.$transaction([
      prisma.address.updateMany({ where: { buyerProfileId: bp.id }, data: { main: false } }),
      prisma.address.update({ where: { id: addressId }, data: { main: true } }),
    ]);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Set main address error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengatur alamat utama' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const uid = auth.user.id;

    const addressId = req.nextUrl.searchParams.get('id');
    if (!addressId) {
      return NextResponse.json({ ok: false, error: 'ID alamat diperlukan' }, { status: 400 });
    }

    const bp = await prisma.buyerProfile.findUnique({ where: { userId: uid } });
    if (!bp) {
      return NextResponse.json({ ok: false, error: 'Profil tidak ditemukan' }, { status: 404 });
    }

    await prisma.address.deleteMany({
      where: { id: addressId, buyerProfileId: bp.id },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Delete address error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menghapus alamat' }, { status: 500 });
  }
}
