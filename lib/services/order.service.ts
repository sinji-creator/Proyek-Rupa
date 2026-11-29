'use client';
/**
 * OrderService — pesanan pembeli & pesanan masuk penjual.
 * Terhubung ke Route Handlers /api/orders/* dan /api/seller/reviews.
 */
import { useMemo } from 'react';
import { ORDER_STATUS_LABEL, SELLER_ORDER_STATUS_LABEL, TODAY } from '@/lib/data';
import { useDb, db, dbPatch } from '@/lib/store/db';
import { hydrateFromServer } from '@/lib/store/bootstrap';
import { useSession } from '@/lib/store/session';
import { getProduct } from './product.service';
import type { Order, OrderStatus } from '@/types/order';

export const orderTotal = (o: Order) => o.items.reduce((a, it) => a + (getProduct(it.id)?.price || 0) * it.qty, 0) + o.ship;
export const orderSubtotal = (o: Order) => o.items.reduce((a, it) => a + (getProduct(it.id)?.price || 0) * it.qty, 0);

export const ORDER_TABS: ['all' | 'run' | 'done' | 'cancel', string][] = [['all', 'Semua'], ['run', 'Berjalan'], ['done', 'Selesai'], ['cancel', 'Dibatalkan']];
export const inOrderTab = (o: Order, tab: string) =>
  tab === 'all' || (tab === 'run' && ['menunggu', 'dikemas', 'dikirim'].indexOf(o.status) >= 0) || (tab === 'done' && o.status === 'selesai') || (tab === 'cancel' && o.status === 'dibatalkan');

export const TIMELINE = ['Dibuat', 'Dibayar', 'Dikemas', 'Dikirim', 'Diterima'];
export const timelineIndex = (s: OrderStatus): number | undefined => ({ menunggu: 0, dikemas: 2, dikirim: 3, selesai: 4 } as Record<string, number>)[s];
export const orderStatusLabel = (s: OrderStatus) => ORDER_STATUS_LABEL[s];
export const sellerOrderStatusLabel = (s: keyof typeof SELLER_ORDER_STATUS_LABEL) => SELLER_ORDER_STATUS_LABEL[s];

const setOrder = (id: string, patch: Partial<Order>) =>
  dbPatch((s) => ({ orders: s.orders.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));

export const orderService = {
  async cancel(orderId: string): Promise<void> {
    setOrder(orderId, { status: 'dibatalkan', note: 'Dibatalkan olehmu sebelum paket dikirim. Dana dikembalikan (simulasi).' });
    await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel' }),
    }).catch(() => {});
    void hydrateFromServer(true);
  },

  async confirm(orderId: string): Promise<void> {
    setOrder(orderId, { status: 'selesai' });
    await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm' }),
    }).catch(() => {});
    void hydrateFromServer(true);
  },

  async review(orderId: string, stars: number, text: string): Promise<void> {
    setOrder(orderId, { reviewed: true });
    await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'review', stars, text }),
    }).catch(() => {});
    void hydrateFromServer(true);
  },

  async pack(sellerOrderId: string): Promise<void> {
    dbPatch((s) => ({
      sellerOrders: s.sellerOrders.map((o) => (o.id === sellerOrderId ? { ...o, status: 'dikemas' } : o)),
      orders: s.orders.map((o) => (o.id === sellerOrderId ? { ...o, status: 'dikemas' } : o)),
    }));
    await fetch(`/api/orders/${encodeURIComponent(sellerOrderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pack' }),
    }).catch(() => {});
  },

  async ship(sellerOrderId: string, resi: string): Promise<void> {
    const cleanResi = resi.trim().toUpperCase();
    dbPatch((s) => ({
      sellerOrders: s.sellerOrders.map((o) => (o.id === sellerOrderId ? { ...o, status: 'dikirim', resi: cleanResi } : o)),
      orders: s.orders.map((o) => (o.id === sellerOrderId ? { ...o, status: 'dikirim', resi: cleanResi } : o)),
    }));
    await fetch(`/api/orders/${encodeURIComponent(sellerOrderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ship', resi: cleanResi }),
    }).catch(() => {});
  },

  async replyReview(index: number, reply: string): Promise<void> {
    const trimmed = reply.trim();
    dbPatch((s) => ({ sellerReviews: s.sellerReviews.map((r, i) => (i === index ? { ...r, reply: trimmed } : r)) }));
    await fetch('/api/seller/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index, reply: trimmed }),
    }).catch(() => {});
  },

  getOrder(id: string) {
    return db().orders.find((o) => o.id === id);
  },
  todayLabel: TODAY,
};

export function useMyOrders(): Order[] {
  const uid = useSession((s) => s.userId);
  const orders = useDb((s) => s.orders);
  return useMemo(() => {
    return orders.filter((o) => (o.buyer || 'dinda') === (uid || 'dinda'));
  }, [uid, orders]);
}

export function useLastSuccess() {
  return useDb((s) => s.lastSuccess);
}

export function useOrdersByIds(ids: string[]): Order[] {
  const orders = useDb((s) => s.orders);
  return useMemo(() => orders.filter((o) => ids.includes(o.id)), [ids, orders]);
}
