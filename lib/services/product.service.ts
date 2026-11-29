'use client';
/**
 * ProductService — katalog, detail, ulasan, dan listing penjual.
 * Terhubung ke Route Handlers /api/products/* dan /api/seller/listings/*.
 */
import { useMemo } from 'react';
import { CATEGORIES, CONDITIONS, MATERIALS } from '@/lib/data';
import { HOME } from '@/lib/data/home';
import { useDb, dbPatch, db } from '@/lib/store/db';
import { authHeaders } from '@/lib/store/session';
import type { CategoryKey, ConditionKey, Listing, ListingStatus, MaterialKey, PriceFilter, Product, ProductFilter, Review, Seller, SortKey } from '@/types/product';

export const emptyFilter = (): ProductFilter => ({ q: '', cat: '', mats: [], price: '', conds: [], city: '', r47: false, avail: false, sort: 'rel', seller: '' });

export const PRICE_LABEL: Record<Exclude<PriceFilter, ''>, string> = { lt100: 'Di bawah Rp100.000', '100-200': 'Rp100.000–Rp200.000', gt200: 'Di atas Rp200.000' };
export const SORT_OPTIONS: [SortKey, string][] = [['rel', 'Urutkan: Paling relevan'], ['new', 'Urutkan: Terbaru'], ['asc', 'Urutkan: Harga terendah'], ['desc', 'Urutkan: Harga tertinggi'], ['pop', 'Urutkan: Terpopuler']];

const sellerOf = (id: string): Seller =>
  db().sellers[id] || { id, name: 'Kreator Rupa', city: 'Bandung', rating: 4.8, nrev: 0, initials: 'KR', resp: '± 1 jam', accepts: '' };

/** Filter murni katalog. */
export function filterProducts(all: Product[], ex: ProductFilter): Product[] {
  let list = all;
  const q = (ex.q || '').trim().toLowerCase();
  if (q) {
    const toks = q.split(/\s+/).filter(Boolean);
    list = list
      .map((p) => {
        const hay = (p.title + ' ' + p.kw + ' ' + p.matShort + ' ' + CATEGORIES[p.cat] + ' ' + sellerOf(p.seller).name + ' ' + p.uses.join(' ')).toLowerCase();
        return { p, sc: toks.filter((t) => hay.indexOf(t) >= 0).length };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.p);
  }
  if (ex.cat) list = list.filter((p) => p.cat === ex.cat);
  if (ex.mats.length) list = list.filter((p) => p.mats.some((m) => ex.mats.indexOf(m) >= 0));
  if (ex.price === 'lt100') list = list.filter((p) => p.price < 100000);
  if (ex.price === '100-200') list = list.filter((p) => p.price >= 100000 && p.price <= 200000);
  if (ex.price === 'gt200') list = list.filter((p) => p.price > 200000);
  if (ex.conds.length) list = list.filter((p) => ex.conds.indexOf(p.cond) >= 0);
  if (ex.city) list = list.filter((p) => sellerOf(p.seller).city === ex.city);
  if (ex.r47) list = list.filter((p) => sellerOf(p.seller).rating >= 4.7);
  if (ex.avail) list = list.filter((p) => p.stock > 0);
  if (ex.seller) list = list.filter((p) => p.seller === ex.seller);
  const sorters: Partial<Record<SortKey, (a: Product, b: Product) => number>> = {
    new: (a, b) => b.date - a.date, asc: (a, b) => a.price - b.price, desc: (a, b) => b.price - a.price, pop: (a, b) => b.sold - a.sold,
  };
  const sorter = sorters[ex.sort];
  if (sorter) list = list.slice().sort(sorter);
  return list;
}

export function filterFromParams(sp: URLSearchParams): ProductFilter {
  const f = emptyFilter();
  f.q = sp.get('q') || '';
  const cat = sp.get('kategori') || '';
  f.cat = (cat in CATEGORIES ? cat : '') as CategoryKey | '';
  f.mats = (sp.get('material') || '').split(',').filter((m) => m in MATERIALS) as MaterialKey[];
  const price = sp.get('harga') || '';
  f.price = (['lt100', '100-200', 'gt200'].indexOf(price) >= 0 ? price : '') as PriceFilter;
  f.conds = (sp.get('kondisi') || '').split(',').filter((c) => c in CONDITIONS) as ConditionKey[];
  f.city = sp.get('lokasi') || '';
  f.r47 = sp.get('rating') === '4.7';
  f.avail = sp.get('tersedia') === '1';
  const sort = sp.get('urut') || 'rel';
  f.sort = (SORT_OPTIONS.some(([k]) => k === sort) ? sort : 'rel') as SortKey;
  const sellerParam = sp.get('penjual') || '';
  f.seller = sellerParam && db().sellers[sellerParam] ? sellerParam : '';
  return f;
}

export function filterToParams(f: Partial<ProductFilter>): string {
  const sp = new URLSearchParams();
  if (f.q?.trim()) sp.set('q', f.q.trim());
  if (f.cat) sp.set('kategori', f.cat);
  if (f.mats?.length) sp.set('material', f.mats.join(','));
  if (f.price) sp.set('harga', f.price);
  if (f.conds?.length) sp.set('kondisi', f.conds.join(','));
  if (f.city) sp.set('lokasi', f.city);
  if (f.r47) sp.set('rating', '4.7');
  if (f.avail) sp.set('tersedia', '1');
  if (f.sort && f.sort !== 'rel') sp.set('urut', f.sort);
  if (f.seller) sp.set('penjual', f.seller);
  const s = sp.toString();
  return s ? '?' + s : '';
}

export const exploreHref = (f: Partial<ProductFilter> = {}) => '/jelajahi' + filterToParams(f);

const visible = (products: Product[], hidden: string[]) => products.filter((p) => hidden.indexOf(p.id) < 0);

export interface CreateListingDto extends Omit<Listing, 'id' | 'views' | 'status'> {
  status?: ListingStatus;
  cat?: string;
  matOrigin?: string;
  cond?: string;
  dims?: string;
  process?: string;
  description?: string;
  keywords?: string[];
  city?: string;
}

export const productService = {
  async search(filter: ProductFilter): Promise<Product[]> {
    return filterProducts(visible(db().products, db().hidden), filter);
  },
  async getDetail(id: string): Promise<Product | null> {
    const local = db().products.find((p) => p.id === id);
    if (local) return local;
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (res.ok && data.ok && data.product) {
        dbPatch((s) => ({
          products: [data.product, ...s.products.filter((x) => x.id !== data.product.id)],
          ...(data.seller ? { sellers: { ...s.sellers, [data.seller.id]: data.seller } } : {}),
          ...(Array.isArray(data.reviews) ? { reviews: { ...s.reviews, [data.product.id]: data.reviews } } : {}),
        }));
        return data.product;
      }
    } catch {
      /* fallback null */
    }
    return null;
  },
  async create(dto: CreateListingDto): Promise<Listing> {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(dto),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal menyimpan produk');
    }
    const listing: Listing = data.listing;
    dbPatch((s) => ({
      listings: [listing, ...s.listings],
      ...(data.product ? { products: [data.product, ...s.products] } : {}),
    }));
    return listing;
  },
  async update(id: string, dto: Partial<Listing>): Promise<void> {
    const res = await fetch(`/api/seller/listings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(dto),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal memperbarui listing');
    }
    dbPatch((s) => ({
      listings: s.listings.map((l) => (l.id === id ? data.listing : l)),
      ...(data.product
        ? {
            products: s.products.some((p) => p.id === data.product.id)
              ? s.products.map((p) => (p.id === data.product.id ? data.product : p))
              : [data.product, ...s.products],
            hidden: data.listing.status === 'aktif'
              ? s.hidden.filter((hid) => hid !== data.product.id)
              : Array.from(new Set([...s.hidden, data.product.id])),
          }
        : {}),
    }));
  },
  async setStatus(id: string, status: ListingStatus): Promise<void> {
    await productService.update(id, { status });
  },
};

export const getProduct = (id: string) => db().products.find((p) => p.id === id);
export const getSeller = (id: string) => sellerOf(id);
export const allSellers = () => db().sellers;
export const reviewsFor = (id: string): Review[] => db().reviews[id] || db().reviews.def || [];
export const ratingDistribution = (rating: number) => (rating >= 4.8 ? [84, 11, 3, 1, 1] : rating >= 4.6 ? [70, 20, 6, 2, 2] : [58, 26, 10, 4, 2]);
export const categoryLabel = (k: CategoryKey) => CATEGORIES[k];
export const conditionLabel = (k: ConditionKey) => CONDITIONS[k];
export const materialLabel = (k: MaterialKey) => MATERIALS[k];
export const CATEGORY_ENTRIES = Object.entries(CATEGORIES) as [CategoryKey, string][];
export const MATERIAL_ENTRIES = Object.entries(MATERIALS) as [MaterialKey, string][];
export const CONDITION_ENTRIES = Object.entries(CONDITIONS) as [ConditionKey, string][];
export const materialCount = (m: MaterialKey) => db().products.filter((p) => p.mats.indexOf(m) >= 0).length;

export function useCatalog(): Product[] {
  const products = useDb((s) => s.products);
  const hidden = useDb((s) => s.hidden);
  return useMemo(() => visible(products, hidden), [products, hidden]);
}

export function useProduct(id: string): Product | undefined {
  return useDb((s) => s.products.find((p) => p.id === id));
}

export function useSeller(id: string): Seller {
  const s = useDb((st) => st.sellers[id]);
  return s || { id, name: 'Kreator Rupa', city: 'Bandung', rating: 4.8, nrev: 0, initials: 'KR', resp: '± 1 jam', accepts: '' };
}

export function useReviews(id: string): Review[] {
  const rev = useDb((s) => s.reviews[id] || s.reviews.def || []);
  return rev;
}

export function useIsHidden(id: string) {
  return useDb((s) => s.hidden.indexOf(id) >= 0);
}

export function relatedProducts(p: Product, catalog: Product[]) {
  return catalog
    .filter((x) => x.id !== p.id && (x.cat === p.cat || x.mats.some((m) => p.mats.indexOf(m) >= 0)))
    .concat(catalog.filter((x) => x.id !== p.id))
    .filter((x, i, a) => a.indexOf(x) === i)
    .slice(0, 4);
}

export const homeContent = () => HOME;

export const SELLER_CITIES: string[] = Object.values(db().sellers)
  .map((s) => s.city)
  .filter((c, i, a) => a.indexOf(c) === i)
  .sort((a, b) => a.localeCompare(b, 'id'));

export function useSellerCities(): string[] {
  const sellers = useDb((s) => s.sellers);
  return useMemo(
    () =>
      Object.values(sellers)
        .map((s) => s.city)
        .filter((c, i, a) => c && a.indexOf(c) === i)
        .sort((a, b) => a.localeCompare(b, 'id')),
    [sellers],
  );
}

export const PRICE_OPTIONS: [PriceFilter, string][] = [['', 'Semua harga'], ['lt100', PRICE_LABEL.lt100], ['100-200', PRICE_LABEL['100-200']], ['gt200', PRICE_LABEL.gt200]];
