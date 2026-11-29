import type { Account, BuyerProfile, SellerProfile, ShopStatus } from '@/types/user';
import type { CategoryKey, ConditionKey, Listing, ListingStatus, MaterialKey, PlaceholderKind, Product, Review, Seller } from '@/types/product';
import type { Order, OrderStatus, SellerOrder, SellerOrderStatus, SellerReview } from '@/types/order';
import type { Payment } from '@/types/payment';
import type { SortirScenario } from '@/types/ai';

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapShop(s: {
  name: string;
  city: string;
  desc: string;
  bank: string;
  acct: string;
  holder: string;
  status: string;
  note: string;
} | null | undefined): SellerProfile | null {
  if (!s) return null;
  return {
    name: s.name,
    city: s.city,
    desc: s.desc,
    bank: s.bank,
    acct: s.acct,
    holder: s.holder,
    status: s.status as ShopStatus,
    note: s.note,
  };
}

export function mapAccount(u: {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
  joined: string;
  shop?: {
    name: string;
    city: string;
    desc: string;
    bank: string;
    acct: string;
    holder: string;
    status: string;
    note: string;
  } | null;
}): Account {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: (u.role === 'admin' ? 'admin' : 'user'),
    status: (u.status === 'diblokir' ? 'diblokir' : 'aktif'),
    joined: u.joined,
    shop: mapShop(u.shop),
  };
}

export function mapSeller(userId: string, s: {
  name: string;
  city: string;
  rating: number;
  nrev: number;
  resp: string;
  accepts: string;
}): Seller {
  const words = s.name.trim().split(/\s+/);
  const initials = words.length >= 2
    ? (words[0][0] + words[1][0]).toUpperCase()
    : s.name.slice(0, 2).toUpperCase();
  return {
    id: userId,
    name: s.name,
    city: s.city,
    rating: s.rating,
    nrev: s.nrev,
    initials,
    resp: s.resp || '± 1 jam',
    accepts: s.accepts || 'material upcycle',
  };
}

export function mapProduct(p: {
  id: string;
  title: string;
  price: number;
  sellerId: string;
  cat: string;
  type: string;
  mats: string;
  matShort: string;
  cond: string;
  origin: string;
  originShort: string;
  made: string;
  finished: string;
  comp: string;
  dims: string;
  care: string;
  note: string;
  stock: number;
  sold: number;
  rating: number;
  nrev: number;
  date: number;
  img: string | null;
  gallery: string;
  ph: string | null;
  uses: string;
  kw: string;
}): Product {
  return {
    id: p.id,
    title: p.title,
    price: p.price,
    seller: p.sellerId,
    cat: p.cat as CategoryKey,
    type: p.type,
    mats: safeJsonParse<MaterialKey[]>(p.mats, []),
    matShort: p.matShort,
    cond: p.cond as ConditionKey,
    origin: p.origin,
    originShort: p.originShort,
    made: p.made,
    finished: p.finished,
    comp: p.comp,
    dims: p.dims,
    care: p.care,
    note: p.note,
    stock: p.stock,
    sold: p.sold,
    rating: p.rating,
    nrev: p.nrev,
    date: p.date,
    img: p.img,
    gallery: safeJsonParse<string[]>(p.gallery, []),
    ph: (p.ph as PlaceholderKind | null) || undefined,
    uses: safeJsonParse<string[]>(p.uses, []),
    kw: p.kw,
  };
}

export function mapBuyerProfile(
  user: { name: string; email: string; phone: string },
  bp?: {
    city: string;
    bio: string;
    notifOrder: boolean;
    notifChat: boolean;
    notifSortir: boolean;
    notifPromo: boolean;
    delPhoto: boolean;
    personal: boolean;
    addresses: Array<{ id: string; label: string; text: string; main: boolean }>;
    savedAnalyses: Array<{ id: string; title: string; date: string; scen: string; customScenario: string | null }>;
  } | null,
): BuyerProfile {
  return {
    name: user.name,
    email: user.email,
    phone: user.phone,
    city: bp?.city || '',
    bio: bp?.bio || '',
    notif: {
      order: bp?.notifOrder ?? true,
      chat: bp?.notifChat ?? true,
      sortir: bp?.notifSortir ?? true,
      promo: bp?.notifPromo ?? false,
    },
    privacy: {
      delPhoto: bp?.delPhoto ?? false,
      personal: bp?.personal ?? true,
    },
    addresses: (bp?.addresses || []).map((a) => ({
      id: a.id,
      label: a.label,
      text: a.text,
      main: a.main,
    })),
    saved: (bp?.savedAnalyses || []).map((s) => ({
      id: s.id,
      title: s.title,
      date: s.date,
      scen: s.scen,
      ...(s.customScenario ? { customScenario: safeJsonParse<SortirScenario | undefined>(s.customScenario, undefined) } : {}),
    })),
  };
}

export function mapOrder(o: {
  id: string;
  date: string;
  sellerId: string;
  buyerId: string;
  ship: number;
  status: string;
  note: string | null;
  resi: string | null;
  reviewed: boolean;
  items: Array<{ productId: string; qty: number }>;
}): Order {
  return {
    id: o.id,
    date: o.date,
    seller: o.sellerId,
    buyer: o.buyerId,
    ship: o.ship,
    status: o.status as OrderStatus,
    note: o.note || undefined,
    resi: o.resi || undefined,
    reviewed: o.reviewed,
    items: o.items.map((it) => ({ id: it.productId, qty: it.qty })),
  };
}

export function mapPayment(p: {
  id: string;
  amount: number;
  method: string;
  bank: string;
  wallet: string;
  va: string;
  createdAt: string;
  deadline: string;
  status: string;
  orders: Array<{ id: string }>;
}): Payment {
  return {
    id: p.id,
    orderIds: p.orders.map((o) => o.id),
    amount: p.amount,
    method: p.method as Payment['method'],
    bank: p.bank,
    wallet: p.wallet,
    va: p.va,
    createdAt: Number(p.createdAt),
    deadline: Number(p.deadline),
    status: p.status as Payment['status'],
  };
}

export function mapListing(l: {
  id: string;
  ownerId: string;
  title: string;
  price: number;
  stock: number;
  status: string;
  views: number;
  img: string | null;
  ph: string | null;
}): Listing {
  return {
    id: l.id,
    owner: l.ownerId,
    title: l.title,
    price: l.price,
    stock: l.stock,
    status: l.status as ListingStatus,
    views: l.views,
    img: l.img,
    ph: (l.ph as PlaceholderKind | null) || null,
  };
}

export function mapSellerOrder(so: {
  id: string;
  ownerId: string;
  buyer: string;
  items: string;
  total: number;
  status: string;
  date: string;
  resi: string | null;
}): SellerOrder {
  return {
    id: so.id,
    owner: so.ownerId,
    buyer: so.buyer,
    items: so.items,
    total: so.total,
    status: so.status as SellerOrderStatus,
    date: so.date,
    resi: so.resi || undefined,
  };
}

export function mapSellerReview(r: {
  sellerId: string | null;
  authorName: string;
  rating: number;
  text: string;
  productTitle: string;
  reply: string;
}): SellerReview {
  return {
    owner: r.sellerId || undefined,
    n: r.authorName,
    s: r.rating,
    t: r.text,
    p: r.productTitle,
    reply: r.reply,
  };
}

export function mapProductReview(r: {
  authorName: string;
  date: string;
  rating: number;
  text: string;
}): Review {
  return {
    n: r.authorName,
    d: r.date,
    s: r.rating,
    t: r.text,
  };
}
