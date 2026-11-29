import type { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';

function readJson<T>(relPath: string): T {
  const fullPath = path.join(process.cwd(), 'lib/data', relPath);
  const content = fs.readFileSync(fullPath, 'utf-8');
  return JSON.parse(content) as T;
}

interface SeedAccount {
  id: string;
  name: string;
  email: string;
  phone?: string;
  pass?: string;
  role?: string;
  status?: string;
  joined?: string;
  shop?: {
    name: string;
    city: string;
    desc?: string;
    bank?: string;
    acct?: string;
    holder?: string;
    status?: string;
    note?: string;
  };
}

interface SeedProduct {
  id: string;
  title: string;
  price: number;
  seller: string;
  cat: string;
  type: string;
  mats?: string[];
  matShort?: string;
  cond: string;
  origin?: string;
  originShort?: string;
  made?: string;
  finished?: string;
  comp?: string;
  dims?: string;
  care?: string;
  note?: string;
  stock: number;
  sold?: number;
  rating?: number;
  nrev?: number;
  date?: number;
  img?: string | null;
  gallery?: string[];
  ph?: string | null;
  uses?: string[];
  kw?: string;
}

interface SeedSeller {
  name: string;
  city: string;
  rating?: number;
  nrev?: number;
  resp?: string;
  accepts?: string;
}

interface SeedReview {
  n: string;
  s: number;
  t: string;
  d: string;
  p?: string;
  reply?: string;
}

interface SeedBuyerData {
  profile?: {
    city?: string;
    bio?: string;
    addresses?: Array<{ id: string; label: string; text: string; main?: boolean }>;
    savedAnalyses?: Array<{ id: string; title: string; date: string; scen: string }>;
  };
  orders?: Array<{
    id: string;
    seller: string;
    date: string;
    ship: number;
    status: string;
    note?: string | null;
    resi?: string | null;
    reviewed?: boolean;
    items?: Array<{ id: string; qty: number }>;
  }>;
  cart?: Array<{ id: string; qty: number }>;
  wishlist?: string[];
}

interface SeedAdminData {
  reports?: Array<{ id: string; pid: string; reason: string; reporter: string; date: string; detail: string; status: string }>;
  disputes?: Array<{ id: string; order: string; buyer: string; seller: string; date: string; reason: string; detail: string; amount: number; status: string; decision?: string }>;
}

interface SeedDashboardData {
  listings?: Array<{ id: string; title: string; price: number; stock: number; status: string; views?: number; img?: string | null; ph?: string | null }>;
  sellerOrders?: Array<{ id: string; buyer: string; items: string; total: number; status: string; date: string; resi?: string | null }>;
  reviews?: SeedReview[];
}

export async function seedDatabase(prisma: PrismaClient, forceClean = false) {
  const userCount = await prisma.user.count();
  if (!forceClean && userCount > 0) {
    return;
  }

  const accountsData = readJson<{ accounts: SeedAccount[] }>('accounts-demo.json').accounts;
  const productsData = readJson<SeedProduct[]>('products.json');
  const sellersData = readJson<Record<string, SeedSeller>>('sellers.json');
  const reviewsData = readJson<Record<string, SeedReview[]>>('reviews.json');
  const adminData = readJson<SeedAdminData>('admin.json');
  const buyerData = readJson<SeedBuyerData>('buyer.json');
  const dashData = readJson<SeedDashboardData>('seller-dashboard.json');

  if (forceClean) {
    await prisma.chatMessage.deleteMany({});
    await prisma.cartItem.deleteMany({});
    await prisma.wishlistItem.deleteMany({});
    await prisma.dispute.deleteMany({});
    await prisma.report.deleteMany({});
    await prisma.review.deleteMany({});
    await prisma.orderItem.deleteMany({});
    await prisma.order.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.sellerOrder.deleteMany({});
    await prisma.listing.deleteMany({});
    await prisma.product.deleteMany({});
    await prisma.savedAnalysis.deleteMany({});
    await prisma.address.deleteMany({});
    await prisma.buyerProfile.deleteMany({});
    await prisma.sellerProfile.deleteMany({});
    await prisma.user.deleteMany({});
  }

  // 1. Seed demo accounts
  const seededUserIds = new Set<string>();
  for (const acc of accountsData) {
    const hashedPassword = bcrypt.hashSync(String(acc.pass || 'rupa1234'), 10);
    const user = await prisma.user.create({
      data: {
        id: acc.id,
        name: acc.name,
        email: String(acc.email).toLowerCase(),
        phone: acc.phone || '',
        password: hashedPassword,
        role: acc.role || 'user',
        status: acc.status || 'aktif',
        joined: acc.joined || 'Oktober 2026',
      },
    });
    seededUserIds.add(user.id);

    if (acc.shop) {
      await prisma.sellerProfile.create({
        data: {
          userId: user.id,
          name: acc.shop.name,
          city: acc.shop.city,
          desc: acc.shop.desc || '',
          bank: acc.shop.bank || '',
          acct: acc.shop.acct || '',
          holder: acc.shop.holder || acc.name,
          status: acc.shop.status || 'pending',
          note: acc.shop.note || '',
          rating: acc.id === 'dinda' ? 4.8 : 4.7,
          nrev: acc.id === 'dinda' ? 61 : 24,
          resp: '± 1 jam',
          accepts: 'denim, tekstil',
        },
      });
    }

    if (acc.id === 'dinda') {
      const pData = buyerData.profile || {};
      const bp = await prisma.buyerProfile.create({
        data: {
          userId: user.id,
          city: pData.city || 'Bandung',
          bio: pData.bio || '',
          notifOrder: true,
          notifChat: true,
          notifSortir: true,
          notifPromo: false,
          delPhoto: true,
          personal: true,
        },
      });

      for (const addr of pData.addresses || []) {
        await prisma.address.create({
          data: {
            id: addr.id,
            buyerProfileId: bp.id,
            label: addr.label,
            text: addr.text,
            main: Boolean(addr.main),
          },
        });
      }

      for (const sv of pData.savedAnalyses || []) {
        await prisma.savedAnalysis.create({
          data: {
            id: sv.id,
            buyerProfileId: bp.id,
            title: sv.title,
            date: sv.date,
            scen: sv.scen,
          },
        });
      }
    } else {
      await prisma.buyerProfile.create({
        data: {
          userId: user.id,
          city: acc.shop?.city || 'Bandung',
          bio: '',
        },
      });
    }
  }

  // 2. Seed catalog creators from sellers.json so every product.sellerId has a SellerProfile
  for (const [sellerId, s] of Object.entries(sellersData)) {
    if (!seededUserIds.has(sellerId)) {
      const hashedPassword = bcrypt.hashSync(`${sellerId}1234`, 10);
      await prisma.user.create({
        data: {
          id: sellerId,
          name: s.name,
          email: `${sellerId}@kreator.rupa.id`,
          phone: '',
          password: hashedPassword,
          role: 'user',
          status: 'aktif',
          joined: 'Januari 2025',
          buyerProfile: {
            create: { city: s.city },
          },
          shop: {
            create: {
              name: s.name,
              city: s.city,
              desc: `Kreator upcycle menerima ${s.accepts}.`,
              bank: 'BCA',
              acct: '8800112233',
              holder: s.name,
              status: 'verified',
              note: '',
              rating: Number(s.rating || 4.7),
              nrev: Number(s.nrev || 0),
              resp: s.resp || '± 2 jam',
              accepts: s.accepts || '',
            },
          },
        },
      });
      seededUserIds.add(sellerId);
    }
  }

  // 3. Seed products and product reviews
  const productMap = new Map<string, SeedProduct>();
  for (const p of productsData) {
    productMap.set(p.id, p);
    await prisma.product.create({
      data: {
        id: p.id,
        title: p.title,
        price: p.price,
        sellerId: p.seller,
        cat: p.cat,
        type: p.type,
        mats: JSON.stringify(p.mats || []),
        matShort: p.matShort || '',
        cond: p.cond,
        origin: p.origin || '',
        originShort: p.originShort || '',
        made: p.made || '',
        finished: p.finished || '',
        comp: p.comp || '',
        dims: p.dims || '',
        care: p.care || '',
        note: p.note || '',
        stock: p.stock,
        sold: p.sold || 0,
        rating: p.rating || 0,
        nrev: p.nrev || 0,
        date: p.date || 1,
        img: p.img || null,
        gallery: JSON.stringify(p.gallery || []),
        ph: p.ph || null,
        uses: JSON.stringify(p.uses || []),
        kw: p.kw || '',
        hidden: false,
      },
    });

    const pReviews = reviewsData[p.id] || [];
    for (const r of pReviews) {
      await prisma.review.create({
        data: {
          productId: p.id,
          authorName: r.n,
          rating: r.s,
          text: r.t,
          date: r.d,
        },
      });
    }
  }

  // 4. Seed buyer sample orders, cart, wishlist for dinda
  for (const o of buyerData.orders || []) {
    await prisma.order.create({
      data: {
        id: o.id,
        buyerId: 'dinda',
        sellerId: o.seller,
        date: o.date,
        ship: o.ship,
        status: o.status,
        note: o.note || null,
        resi: o.resi || null,
        reviewed: Boolean(o.reviewed),
        items: {
          create: (o.items || []).map((it: { id: string; qty: number }) => {
            const prod = productMap.get(it.id);
            return {
              productId: it.id,
              qty: it.qty,
              price: prod?.price || 0,
              title: prod?.title || it.id,
            };
          }),
        },
      },
    });
  }

  for (const c of buyerData.cart || []) {
    await prisma.cartItem.create({
      data: {
        userId: 'dinda',
        productId: c.id,
        qty: c.qty,
      },
    });
  }

  for (const pid of buyerData.wishlist || []) {
    await prisma.wishlistItem.create({
      data: {
        userId: 'dinda',
        productId: pid,
      },
    });
  }

  // 5. Seed seller dashboard data for dinda
  for (const l of dashData.listings || []) {
    await prisma.listing.create({
      data: {
        id: l.id,
        ownerId: 'dinda',
        title: l.title,
        price: l.price,
        stock: l.stock,
        status: l.status,
        views: l.views || 0,
        img: l.img || null,
        ph: l.ph || null,
      },
    });
  }

  for (const so of dashData.sellerOrders || []) {
    await prisma.sellerOrder.create({
      data: {
        id: so.id,
        ownerId: 'dinda',
        buyer: so.buyer,
        items: so.items,
        total: so.total,
        status: so.status,
        date: so.date,
        resi: so.resi || null,
      },
    });
  }

  for (const sr of dashData.reviews || []) {
    await prisma.review.create({
      data: {
        sellerId: 'dinda',
        authorName: sr.n,
        rating: sr.s,
        text: sr.t,
        date: 'Okt 2026',
        productTitle: sr.p || '',
        reply: sr.reply || '',
      },
    });
  }

  // 6. Seed admin reports & disputes
  for (const r of adminData.reports || []) {
    await prisma.report.create({
      data: {
        id: r.id,
        pid: r.pid,
        reason: r.reason,
        reporter: r.reporter,
        date: r.date,
        detail: r.detail,
        status: r.status,
      },
    });
  }

  for (const d of adminData.disputes || []) {
    await prisma.dispute.create({
      data: {
        id: d.id,
        orderId: d.order,
        buyer: d.buyer,
        seller: d.seller,
        date: d.date,
        reason: d.reason,
        detail: d.detail,
        amount: d.amount,
        status: d.status,
        decision: d.decision || '',
      },
    });
  }

  // 7. Seed initial chat message
  await prisma.chatMessage.create({
    data: {
      threadKey: 'laras',
      from: 'them',
      text: 'Halo! Ada yang bisa dibantu soal produknya?',
      time: 'Kemarin',
    },
  });
}

let seedPromise: Promise<void> | null = null;
export async function ensureSeeded(prisma: PrismaClient) {
  if (!seedPromise) {
    seedPromise = seedDatabase(prisma, false).catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}
