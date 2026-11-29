import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import {
  mapAccount,
  mapBuyerProfile,
  mapListing,
  mapOrder,
  mapPayment,
  mapProduct,
  mapProductReview,
  mapSeller,
  mapSellerOrder,
  mapSellerReview,
} from '@/lib/backend-mappers';
import { getSessionUser, setSessionCookies, SIG_COOKIE } from '@/lib/server-auth';
import type { Review } from '@/types/product';
import type { ThreadMessage } from '@/types/social';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);

    const [rawProducts, rawSellers, rawProdReviews, sessionUser] = await Promise.all([
      prisma.product.findMany({ orderBy: { date: 'desc' } }),
      prisma.sellerProfile.findMany(),
      prisma.review.findMany({ where: { productId: { not: null } }, orderBy: { createdAt: 'desc' } }),
      getSessionUser(req),
    ]);

    const products = rawProducts.map(mapProduct);
    const hidden = rawProducts.filter((p) => p.hidden).map((p) => p.id);
    const sellers = Object.fromEntries(rawSellers.map((s) => [s.userId, mapSeller(s.userId, s)]));

    const reviews: Record<string, Review[]> = {};
    for (const r of rawProdReviews) {
      if (!r.productId) continue;
      if (!reviews[r.productId]) reviews[r.productId] = [];
      reviews[r.productId].push(mapProductReview(r));
    }

    if (!sessionUser) {
      return NextResponse.json({
        ok: true,
        account: null,
        products,
        hidden,
        sellers,
        reviews,
      });
    }

    const [user, rawOrders, rawCart, rawWishlist, rawThreads, rawReports, rawDisputes] = await Promise.all([
      prisma.user.findUnique({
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
      }),
      prisma.order.findMany({
        where: { buyerId: sessionUser.id },
        include: { items: true, payment: { include: { orders: { select: { id: true } } } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.cartItem.findMany({ where: { userId: sessionUser.id }, orderBy: { createdAt: 'asc' } }),
      prisma.wishlistItem.findMany({ where: { userId: sessionUser.id }, orderBy: { createdAt: 'desc' } }),
      prisma.chatMessage.findMany({ orderBy: { createdAt: 'asc' } }),
      sessionUser.role === 'admin' ? prisma.report.findMany({ orderBy: { createdAt: 'desc' } }) : Promise.resolve([]),
      sessionUser.role === 'admin' ? prisma.dispute.findMany({ orderBy: { createdAt: 'desc' } }) : Promise.resolve([]),
    ]);

    const account = user ? mapAccount(user) : null;
    const profile = user ? mapBuyerProfile(user, user.buyerProfile) : null;

    const orders = rawOrders.map(mapOrder);
    const paymentMap = new Map<string, ReturnType<typeof mapPayment>>();
    for (const o of rawOrders) {
      if (o.payment && !paymentMap.has(o.payment.id)) {
        paymentMap.set(o.payment.id, mapPayment(o.payment));
      }
    }

    const threads: Record<string, ThreadMessage[]> = {};
    for (const m of rawThreads) {
      if (!threads[m.threadKey]) threads[m.threadKey] = [];
      threads[m.threadKey].push({
        from: m.from === 'me' ? 'me' : 'them',
        text: m.text,
        time: m.time,
      });
    }

    let listings: ReturnType<typeof mapListing>[] = [];
    let sellerOrders: ReturnType<typeof mapSellerOrder>[] = [];
    let sellerReviews: ReturnType<typeof mapSellerReview>[] = [];
    if (user?.shop) {
      const [rawListings, rawSellerOrders, rawSellerReviews] = await Promise.all([
        prisma.listing.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: 'desc' } }),
        prisma.sellerOrder.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: 'desc' } }),
        prisma.review.findMany({ where: { sellerId: user.id }, orderBy: { createdAt: 'asc' } }),
      ]);
      listings = rawListings.map(mapListing);
      sellerOrders = rawSellerOrders.map(mapSellerOrder);
      sellerReviews = rawSellerReviews.map(mapSellerReview);
    }

    let adminAccounts: ReturnType<typeof mapAccount>[] | undefined;
    if (sessionUser.role === 'admin') {
      const allUsers = await prisma.user.findMany({
        include: { shop: true },
        orderBy: { createdAt: 'desc' },
      });
      adminAccounts = allUsers.map(mapAccount);
    }

    const res = NextResponse.json({
      ok: true,
      account,
      profile,
      products,
      hidden,
      sellers,
      reviews,
      orders,
      payments: Array.from(paymentMap.values()),
      cart: rawCart.map((c) => ({ id: c.productId, qty: c.qty })),
      wishlist: rawWishlist.map((w) => w.productId),
      threads,
      listings,
      sellerOrders,
      sellerReviews,
      ...(sessionUser.role === 'admin'
        ? {
            accounts: adminAccounts,
            reports: rawReports.map((r) => ({
              id: r.id,
              pid: r.pid,
              reason: r.reason,
              reporter: r.reporter,
              date: r.date,
              detail: r.detail,
              status: r.status,
            })),
            disputes: rawDisputes.map((d) => ({
              id: d.id,
              order: d.orderId,
              buyer: d.buyer,
              seller: d.seller,
              date: d.date,
              reason: d.reason,
              detail: d.detail,
              amount: d.amount,
              status: d.status,
              decision: d.decision,
            })),
          }
        : {}),
    });

    if (user && !req.cookies.get(SIG_COOKIE)?.value) {
      setSessionCookies(res, user.id, user.role, req);
    }

    return res;
  } catch (error) {
    console.error('Bootstrap error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memuat data aplikasi' }, { status: 500 });
  }
}
