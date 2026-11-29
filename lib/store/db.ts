'use client';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeStorage } from './storage';
import {
  PRODUCTS, REVIEWS, SELLERS,
  SEED_ACCOUNTS, SEED_DISPUTES, SEED_LISTINGS, SEED_ORDERS, SEED_PROFILE, SEED_REPORTS,
  SEED_SELLER_ORDERS, SEED_SELLER_REVIEWS,
} from '@/lib/data';
import type { Account, BuyerProfile } from '@/types/user';
import type { Order, SellerOrder, SellerReview } from '@/types/order';
import type { Payment } from '@/types/payment';
import type { Listing, Product, Review, Seller } from '@/types/product';
import type { Dispute, Report, ThreadMessage } from '@/types/social';

export interface DbState {
  accounts: Account[];
  products: Product[];
  sellers: Record<string, Seller>;
  reviews: Record<string, Review[]>;
  orders: Order[];
  payments: Payment[];
  listings: Listing[];
  sellerOrders: SellerOrder[];
  sellerReviews: SellerReview[];
  reports: Report[];
  disputes: Dispute[];
  /** id produk yang diturunkan admin dari katalog. */
  hidden: string[];
  threads: Record<string, ThreadMessage[]>;
  profile: BuyerProfile;
  /** Hasil halaman "berhasil" terakhir (checkout COD / pembayaran berhasil). */
  lastSuccess: { title: string; text: string; orderIds: string[] };
  hydratedFromServer: boolean;
  /** Patch generik — dipakai service. */
  patch: (fn: (s: DbState) => Partial<DbState>) => void;
  reset: () => void;
}

const seed = () => ({
  accounts: SEED_ACCOUNTS,
  products: PRODUCTS,
  sellers: SELLERS,
  reviews: REVIEWS,
  orders: SEED_ORDERS,
  payments: [] as Payment[],
  listings: SEED_LISTINGS,
  sellerOrders: SEED_SELLER_ORDERS,
  sellerReviews: SEED_SELLER_REVIEWS,
  reports: SEED_REPORTS,
  disputes: SEED_DISPUTES,
  hidden: [] as string[],
  threads: { laras: [{ from: 'them', text: 'Halo! Ada yang bisa dibantu soal produknya?', time: 'Kemarin' }] } as Record<string, ThreadMessage[]>,
  profile: SEED_PROFILE as BuyerProfile,
  lastSuccess: { title: 'Pesanan dibuat', text: '', orderIds: [] as string[] },
  hydratedFromServer: false,
});

export const useDb = create<DbState>()(
  persist(
    (set) => ({
      ...seed(),
      patch: (fn) => set((s) => fn(s)),
      reset: () => set(seed()),
    }),
    {
      name: 'rupa-db',
      storage: safeStorage,
      skipHydration: true,
      version: 2,
      partialize: (state) => ({
        lastSuccess: state.lastSuccess,
      }) as DbState,
    },
  ),
);

export const db = () => useDb.getState();
export const dbPatch = (fn: (s: DbState) => Partial<DbState>) => useDb.getState().patch(fn);
