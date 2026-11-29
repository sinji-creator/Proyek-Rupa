'use client';
/**
 * ShopService — buka toko (3 langkah). Terhubung ke POST /api/shop.
 */
import { CITIES, SHOP_BANKS } from '@/lib/data';
import { db, dbPatch } from '@/lib/store/db';
import { hydrateFromServer } from '@/lib/store/bootstrap';
import { authHeaders } from '@/lib/store/session';
import { bankSchema, fieldErrors, shopInfoSchema } from '@/lib/validation';
import { toast } from '@/lib/store/toast';
import type { Account, SellerProfile } from '@/types/user';

export { SHOP_BANKS };
export const SHOP_STEPS = ['Info toko', 'Rekening', 'Persetujuan'];
export const SHOP_CITIES = [...CITIES].sort((a, b) => a.localeCompare(b, 'id'));

export interface ShopForm { name: string; city: string; desc: string; bank: string; acct: string; holder: string; agree: boolean }
export const shopInit = (): ShopForm => ({ name: '', city: '', desc: '', bank: '', acct: '', holder: '', agree: false });

export function isShopNameTaken(name: string) {
  const n = name.trim().toLowerCase();
  return db().accounts.some((a) => a.shop && a.shop.name.toLowerCase() === n) || Object.values(db().sellers).some((s) => s.name.toLowerCase() === n);
}

export function validateShopStep(step: number, f: ShopForm): Record<string, string> {
  if (step === 1) {
    const e = fieldErrors(shopInfoSchema.safeParse(f));
    if (!e.name && isShopNameTaken(f.name)) e.name = 'Nama toko ini sudah dipakai. Coba variasi lain.';
    return e;
  }
  if (step === 2) return fieldErrors(bankSchema.safeParse(f));
  if (step === 3 && !f.agree) return { agree: 'Setujui aturan penjual untuk membuka toko.' };
  return {};
}

export const maskAccount = (bank: string, acct: string) => (bank ? bank + ' •••• ' + acct.replace(/\D/g, '').slice(-4) : '—');
export const holderMismatch = (holder: string, accountName: string) => holder.trim().length >= 3 && holder.trim().toLowerCase() !== accountName.toLowerCase();

export const shopService = {
  validateBank: (f: Pick<ShopForm, 'bank' | 'acct' | 'holder'>) => bankSchema.safeParse(f).success,
  async openShop(userId: string, f: ShopForm): Promise<SellerProfile> {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(f),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const msg = data.error || 'Gagal membuka toko';
      toast(msg, { kind: 'warn' });
      throw new Error(msg);
    }
    const shop: SellerProfile = data.shop;
    dbPatch((s) => ({
      accounts: s.accounts.map((a: Account) => (a.id === userId ? { ...a, shop, joined: a.joined || 'Oktober 2026' } : a)),
      ...(data.seller ? { sellers: { ...s.sellers, [userId]: data.seller } } : {}),
    }));
    void hydrateFromServer(true);
    return shop;
  },
};
