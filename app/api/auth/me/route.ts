import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapAccount, mapBuyerProfile } from '@/lib/backend-mappers';
import { getSessionUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const sessionUser = await getSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json({ ok: false, account: null }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: sessionUser.id },
      include: {
        shop: true,
        buyerProfile: {
          include: {
            addresses: true,
            savedAnalyses: true,
          },
        },
      },
    });

    if (!user) {
      return NextResponse.json({ ok: false, account: null }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      account: mapAccount(user),
      profile: mapBuyerProfile(user, user.buyerProfile),
    });
  } catch (error) {
    console.error('Auth me error:', error);
    return NextResponse.json({ ok: false, error: 'Internal server error' }, { status: 500 });
  }
}
