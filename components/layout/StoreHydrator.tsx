'use client';
import { useEffect } from 'react';
import { rehydrateAll } from '@/lib/store';
import { hydrateFromServer } from '@/lib/store/bootstrap';

/**
 * Membaca store persisted dari localStorage setelah mount (hindari hydration mismatch),
 * lalu menyinkronkan data aplikasi dan sesi dari backend SQLite (/api/bootstrap).
 */
export function StoreHydrator() {
  useEffect(() => {
    void rehydrateAll().then(() => hydrateFromServer());
  }, []);
  return null;
}
