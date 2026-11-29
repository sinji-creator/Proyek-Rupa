'use client';
/**
 * ProfileService — profil pembeli, alamat, notifikasi, privasi, serta chat penjual/pembeli.
 * Terhubung ke Route Handlers /api/profile/* dan /api/messages.
 */
import { useEffect } from 'react';
import { useDb, dbPatch } from '@/lib/store/db';
import { authHeaders } from '@/lib/store/session';
import { delay } from './util';
import type { BuyerProfile } from '@/types/user';
import type { ThreadMessage } from '@/types/social';

export const PROFILE_TABS: [string, string][] = [['profil', 'Profil'], ['alamat', 'Alamat'], ['notif', 'Notifikasi'], ['saved', 'Hasil AI Sortir'], ['privasi', 'Privasi dan data']];

export const NOTIF_OPTIONS: [keyof BuyerProfile['notif'], string, string][] = [
  ['order', 'Status pesanan', 'Pembayaran, pengiriman, dan konfirmasi.'],
  ['chat', 'Pesan dari penjual atau pembeli', 'Supaya tidak ada pertanyaan yang terlewat.'],
  ['sortir', 'Kreator yang mencari material', 'Saat ada kreator yang membutuhkan material yang pernah kamu analisis.'],
  ['promo', 'Info dan promo Rupa', 'Maksimal dua kali sebulan.'],
];

export const PRIVACY_OPTIONS: [keyof BuyerProfile['privacy'], string, string][] = [
  ['delPhoto', 'Hapus foto AI Sortir setelah analisis', 'Hasil tetap bisa disimpan, tanpa foto.'],
  ['personal', 'Rekomendasi berdasarkan minat', 'Memakai riwayat lihat dan wishlist untuk menyusun rekomendasi.'],
];

const patchProfile = (fn: (p: BuyerProfile) => Partial<BuyerProfile>) => dbPatch((s) => ({ profile: { ...s.profile, ...fn(s.profile) } }));

export const profileService = {
  async save(p: Pick<BuyerProfile, 'name' | 'email' | 'phone' | 'city' | 'bio'>): Promise<void> {
    patchProfile(() => p);
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(p),
    }).catch(() => {});
  },

  async addAddress(label: string, text: string): Promise<void> {
    const tempId = 'a' + Date.now();
    patchProfile((p) => ({ addresses: [...p.addresses, { id: tempId, label: label.trim(), text: text.trim(), main: false }] }));
    try {
      const res = await fetch('/api/profile/addresses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ label, text }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.address) {
        patchProfile((p) => ({
          addresses: p.addresses.map((a) => (a.id === tempId ? data.address : a)),
        }));
      }
    } catch {
      /* noop */
    }
  },

  async setMainAddress(id: string): Promise<void> {
    patchProfile((p) => ({ addresses: p.addresses.map((a) => ({ ...a, main: a.id === id })) }));
    await fetch('/api/profile/addresses', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ addressId: id }),
    }).catch(() => {});
  },

  async removeAddress(id: string): Promise<void> {
    patchProfile((p) => ({ addresses: p.addresses.filter((a) => a.id !== id) }));
    await fetch(`/api/profile/addresses?id=${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() }).catch(() => {});
  },

  async setNotif(k: keyof BuyerProfile['notif'], v: boolean): Promise<void> {
    patchProfile((p) => ({ notif: { ...p.notif, [k]: v } }));
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ notif: { [k]: v } }),
    }).catch(() => {});
  },

  async setPrivacy(k: keyof BuyerProfile['privacy'], v: boolean): Promise<void> {
    patchProfile((p) => ({ privacy: { ...p.privacy, [k]: v } }));
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ privacy: { [k]: v } }),
    }).catch(() => {});
  },
};

export function useProfile() {
  return useDb((s) => s.profile);
}

const DEFAULT_THREAD: ThreadMessage[] = [{ from: 'them', text: 'Halo, terima kasih sudah mampir. Silakan tanya soal ukuran, bahan, atau pengiriman.', time: 'Penjual biasanya membalas dalam beberapa jam' }];

export const messageService = {
  async send(key: string, text: string): Promise<void> {
    const t = text.trim();
    if (!t) return;
    dbPatch((s) => ({ threads: { ...s.threads, [key]: [...(s.threads[key] || DEFAULT_THREAD), { from: 'me', text: t, time: 'Baru saja' }] } }));
    await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ threadKey: key, text: t, from: 'me' }),
    }).catch(() => {});

    await delay(1000);
    const replyText = 'Terima kasih, pesanmu sudah kami terima. Kami balas secepatnya ya.';
    dbPatch((s) => ({ threads: { ...s.threads, [key]: [...(s.threads[key] || []), { from: 'them', text: replyText, time: 'Baru saja' }] } }));
    await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ threadKey: key, text: replyText, from: 'them' }),
    }).catch(() => {});
  },
};

export function useThread(key: string): ThreadMessage[] {
  const t = useDb((s) => s.threads[key]);
  useEffect(() => {
    if (!key) return;
    fetch(`/api/messages?threadKey=${encodeURIComponent(key)}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && Array.isArray(d.messages) && d.messages.length > 0) {
          dbPatch((s) => ({ threads: { ...s.threads, [key]: d.messages } }));
        }
      })
      .catch(() => {});
  }, [key]);
  return t || DEFAULT_THREAD;
}
