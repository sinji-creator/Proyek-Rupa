'use client';
import { dbPatch } from './db';
import { useCart } from './cart';
import { useWishlist } from './wishlist';
import { useSortir } from './sortir';
import { useSession, authHeaders } from './session';
import type { Account, BuyerProfile } from '@/types/user';
import type { Listing, Product, Review, Seller } from '@/types/product';
import type { Order, SellerOrder, SellerReview } from '@/types/order';
import type { Payment } from '@/types/payment';
import type { Dispute, Report, ThreadMessage } from '@/types/social';

interface BootstrapResponse {
  ok: boolean;
  account: Account | null;
  profile?: BuyerProfile | null;
  products?: Product[];
  hidden?: string[];
  sellers?: Record<string, Seller>;
  reviews?: Record<string, Review[]>;
  orders?: Order[];
  payments?: Payment[];
  cart?: Array<{ id: string; qty: number }>;
  wishlist?: string[];
  threads?: Record<string, ThreadMessage[]>;
  listings?: Listing[];
  sellerOrders?: SellerOrder[];
  sellerReviews?: SellerReview[];
  accounts?: Account[];
  reports?: Report[];
  disputes?: Dispute[];
}

let inflight: Promise<void> | null = null;

export async function hydrateFromServer(force = false): Promise<void> {
  if (inflight && !force) return inflight;

  const task = (async () => {
    try {
      const res = await fetch('/api/bootstrap', {
        cache: 'no-store',
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = (await res.json()) as BootstrapResponse;
      if (!data.ok) return;

      dbPatch((s) => {
        const nextAccounts = data.accounts
          ? data.accounts
          : data.account
            ? [data.account, ...s.accounts.filter((a) => a.id !== data.account!.id)]
            : s.accounts;

        return {
          ...(data.products ? { products: data.products } : {}),
          ...(data.sellers ? { sellers: data.sellers } : {}),
          ...(data.reviews ? { reviews: { ...s.reviews, ...data.reviews } } : {}),
          ...(data.hidden ? { hidden: data.hidden } : {}),
          ...(data.account && data.profile ? { profile: data.profile } : {}),
          ...(data.account && data.orders ? { orders: data.orders } : {}),
          ...(data.account && data.payments ? { payments: data.payments } : {}),
          ...(data.account && data.threads && Object.keys(data.threads).length ? { threads: { ...s.threads, ...data.threads } } : {}),
          ...(data.account && data.listings ? { listings: data.listings } : {}),
          ...(data.account && data.sellerOrders ? { sellerOrders: data.sellerOrders } : {}),
          ...(data.account && data.sellerReviews ? { sellerReviews: data.sellerReviews } : {}),
          ...(data.reports ? { reports: data.reports } : {}),
          ...(data.disputes ? { disputes: data.disputes } : {}),
          accounts: nextAccounts,
          hydratedFromServer: true,
        };
      });

      if (data.account) {
        useSession.getState().setUser(data.account.id, data.account.role);
        if (Array.isArray(data.cart)) useCart.getState().setItems(data.cart);
        if (Array.isArray(data.wishlist)) useWishlist.getState().setIds(data.wishlist);
        if (data.profile?.saved) useSortir.getState().setSaved(data.profile.saved);
      } else {
        useSession.getState().setUser(null);
      }
    } catch {
      // Keep local seed if server unavailable
    } finally {
      inflight = null;
    }
  })();

  inflight = task;
  return task;
}
