import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapListing, mapSellerOrder, mapSellerReview } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;

    const [listings, sellerOrders, sellerReviews] = await Promise.all([
      prisma.listing.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: 'desc' } }),
      prisma.sellerOrder.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: 'desc' } }),
      prisma.review.findMany({ where: { sellerId: user.id }, orderBy: { createdAt: 'asc' } }),
    ]);

    return NextResponse.json({
      ok: true,
      listings: listings.map(mapListing),
      sellerOrders: sellerOrders.map(mapSellerOrder),
      sellerReviews: sellerReviews.map(mapSellerReview),
    });
  } catch (error) {
    console.error('Get seller data error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil data penjual' }, { status: 500 });
  }
}
