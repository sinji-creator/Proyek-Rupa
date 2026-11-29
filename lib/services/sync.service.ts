'use client';
import { dbPatch } from '@/lib/store/db';
import { useCart } from '@/lib/store/cart';
import { useWishlist } from '@/lib/store/wishlist';
import { useSortir } from '@/lib/store/sortir';
import { useSession } from '@/lib/store/session';

/**
 * Sinkronkan katalog publik dan data moderasi dari SQLite backend.
 */
export async function syncPublicData(): Promise<void> {
  try {
    const [prodRes, usersRes, repRes, dspRes] = await Promise.all([
      fetch('/api/products?includeHidden=true'),
      fetch('/api/admin/users'),
      fetch('/api/admin/reports'),
      fetch('/api/admin/disputes'),
    ]);

    if (prodRes.ok) {
      const pd = await prodRes.json();
      if (pd.ok) {
        dbPatch((s) => ({
          products: Array.isArray(pd.products) ? pd.products : s.products,
          sellers: pd.sellers ? { ...s.sellers, ...pd.sellers } : s.sellers,
          hidden: Array.isArray(pd.hiddenIds) ? pd.hiddenIds : s.hidden,
        }));
      }
    }

    if (usersRes.ok) {
      const ud = await usersRes.json();
      if (ud.ok && Array.isArray(ud.accounts)) {
        dbPatch(() => ({ accounts: ud.accounts }));
      }
    }

    if (repRes.ok) {
      const rd = await repRes.json();
      if (rd.ok && Array.isArray(rd.reports)) {
        dbPatch((s) => ({
          reports: rd.reports,
          hidden: Array.isArray(rd.hidden) ? rd.hidden : s.hidden,
        }));
      }
    }

    if (dspRes.ok) {
      const dd = await dspRes.json();
      if (dd.ok && Array.isArray(dd.disputes)) {
        dbPatch(() => ({ disputes: dd.disputes }));
      }
    }
  } catch {
    // Tetap gunakan data cache lokal bila offline
  }
}

/**
 * Sinkronkan data akun yang sedang login (profil, pesanan, pembayaran, keranjang, wishlist, toko).
 */
export async function syncUserData(userId: string): Promise<void> {
  try {
    const [meRes, ordRes, cartRes, wishRes] = await Promise.all([
      fetch(`/api/auth/me?userId=${encodeURIComponent(userId)}`),
      fetch(`/api/orders?buyerId=${encodeURIComponent(userId)}`),
      fetch(`/api/cart?userId=${encodeURIComponent(userId)}`),
      fetch(`/api/wishlist?userId=${encodeURIComponent(userId)}`),
    ]);

    let hasShop = false;

    if (meRes.ok) {
      const md = await meRes.json();
      if (md.ok && md.account) {
        hasShop = !!md.account.shop;
        useSession.getState().setUser(md.account.id, md.account.role);
        dbPatch((s) => ({
          accounts: s.accounts.some((a) => a.id === md.account.id)
            ? s.accounts.map((a) => (a.id === md.account.id ? md.account : a))
            : [...s.accounts, md.account],
          profile: md.profile ? md.profile : s.profile,
        }));
        if (md.profile?.saved) {
          useSortir.getState().setSaved(md.profile.saved);
        }
      }
    }

    if (ordRes.ok) {
      const od = await ordRes.json();
      if (od.ok) {
        dbPatch((s) => {
          const existingIds = new Set((od.payments || []).map((p: { id: string }) => p.id));
          const mergedPayments = [
            ...(od.payments || []),
            ...s.payments.filter((p) => !existingIds.has(p.id)),
          ];
          return {
            orders: Array.isArray(od.orders) ? od.orders : s.orders,
            payments: mergedPayments,
          };
        });
      }
    }

    if (cartRes.ok) {
      const cd = await cartRes.json();
      if (cd.ok && Array.isArray(cd.items)) {
        useCart.getState().setItems(cd.items);
      }
    }

    if (wishRes.ok) {
      const wd = await wishRes.json();
      if (wd.ok && Array.isArray(wd.ids)) {
        useWishlist.getState().setIds(wd.ids);
      }
    }

    if (hasShop) {
      const selRes = await fetch(`/api/seller?userId=${encodeURIComponent(userId)}`);
      if (selRes.ok) {
        const sd = await selRes.json();
        if (sd.ok) {
          dbPatch((s) => ({
            listings: Array.isArray(sd.listings) ? sd.listings : s.listings,
            sellerOrders: Array.isArray(sd.sellerOrders) ? sd.sellerOrders : s.sellerOrders,
            sellerReviews: Array.isArray(sd.sellerReviews) ? sd.sellerReviews : s.sellerReviews,
          }));
        }
      }
    }
  } catch {
    // Fallback ke state lokal
  }
}
