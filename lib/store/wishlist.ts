'use client';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeStorage } from './storage';
interface WishState {
  ids: string[];
  setIds: (ids: string[]) => void;
}

export const useWishlist = create<WishState>()(
  persist(
    (set) => ({
      ids: [],
      setIds: (ids) => set({ ids }),
    }),
    { name: 'rupa-wishlist', storage: safeStorage, skipHydration: true },
  ),
);
