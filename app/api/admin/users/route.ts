import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapAccount } from '@/lib/backend-mappers';
import { requireAdmin } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const users = await prisma.user.findMany({
      include: { shop: true },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ ok: true, accounts: users.map(mapAccount) });
  } catch (error) {
    console.error('Get users error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil data pengguna' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const userId = typeof body?.userId === 'string' ? body.userId : '';
    const status = body?.status === 'diblokir' ? 'diblokir' : body?.status === 'aktif' ? 'aktif' : '';
    if (!userId || !status) {
      return NextResponse.json({ ok: false, error: 'Data tidak valid' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Pengguna tidak ditemukan' }, { status: 404 });
    }
    if (user.role === 'admin' && status === 'diblokir') {
      return NextResponse.json({ ok: false, error: 'Admin tidak dapat diblokir' }, { status: 400 });
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { status },
      include: { shop: true },
    });

    return NextResponse.json({ ok: true, user: mapAccount(updated) });
  } catch (error) {
    console.error('Update user status error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui status pengguna' }, { status: 500 });
  }
}
