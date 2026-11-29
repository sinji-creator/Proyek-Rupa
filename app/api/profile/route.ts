import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapBuyerProfile } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const user = await prisma.user.findUnique({
      where: { id: auth.user.id },
      include: {
        buyerProfile: {
          include: {
            addresses: true,
            savedAnalyses: true,
          },
        },
      },
    });
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Pengguna tidak ditemukan' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, profile: mapBuyerProfile(user, user.buyerProfile) });
  } catch (error) {
    console.error('Get profile error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil profil' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const uid = auth.user.id;

    const body = await req.json();
    const { name, email, phone, city, bio, notif, privacy } = body || {};

    await prisma.$transaction(async (tx) => {
      if (name !== undefined || email !== undefined || phone !== undefined) {
        await tx.user.update({
          where: { id: uid },
          data: {
            ...(typeof name === 'string' && name.trim() ? { name: name.trim() } : {}),
            ...(typeof email === 'string' && email.trim() ? { email: email.toLowerCase().trim() } : {}),
            ...(typeof phone === 'string' ? { phone: phone.trim() } : {}),
          },
        });
      }

      await tx.buyerProfile.upsert({
        where: { userId: uid },
        update: {
          ...(typeof city === 'string' ? { city: city.trim() } : {}),
          ...(typeof bio === 'string' ? { bio: bio.trim() } : {}),
          ...(notif?.order !== undefined ? { notifOrder: Boolean(notif.order) } : {}),
          ...(notif?.chat !== undefined ? { notifChat: Boolean(notif.chat) } : {}),
          ...(notif?.sortir !== undefined ? { notifSortir: Boolean(notif.sortir) } : {}),
          ...(notif?.promo !== undefined ? { notifPromo: Boolean(notif.promo) } : {}),
          ...(privacy?.delPhoto !== undefined ? { delPhoto: Boolean(privacy.delPhoto) } : {}),
          ...(privacy?.personal !== undefined ? { personal: Boolean(privacy.personal) } : {}),
        },
        create: {
          userId: uid,
          city: typeof city === 'string' ? city.trim() : 'Bandung',
          bio: typeof bio === 'string' ? bio.trim() : '',
          notifOrder: notif?.order ?? true,
          notifChat: notif?.chat ?? true,
          notifSortir: notif?.sortir ?? true,
          notifPromo: notif?.promo ?? false,
          delPhoto: privacy?.delPhoto ?? false,
          personal: privacy?.personal ?? true,
        },
      });
    });

    return NextResponse.json({ ok: true, message: 'Profil berhasil diperbarui' });
  } catch (error) {
    console.error('Update profile error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui profil' }, { status: 500 });
  }
}
