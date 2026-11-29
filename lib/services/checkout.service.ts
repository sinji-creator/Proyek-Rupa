'use client';
/**
 * CheckoutService — ongkir simulasi, validasi, dan pembuatan pesanan ke POST /api/orders.
 */
import { BANKS, CITIES, JAWA, WALLETS } from '@/lib/data';
import { dbPatch } from '@/lib/store/db';
import { hydrateFromServer } from '@/lib/store/bootstrap';
import { authHeaders } from '@/lib/store/session';
import { addressSchema, fieldErrors } from '@/lib/validation';
import { toast } from '@/lib/store/toast';
import { cartService, type CartGroup } from './cart.service';
import type { CheckoutForm, Order, PayMethod, ShipOption } from '@/types/order';
import type { Payment } from '@/types/payment';

export { BANKS, WALLETS };

export const CHECKOUT_CITIES: string[] = [...CITIES].sort();

export function shipOptions(from: string, to: string): ShipOption[] {
  const same = from === to;
  const java = JAWA.indexOf(from) >= 0 && JAWA.indexOf(to) >= 0;
  const base = same ? 9000 : java ? 15000 : 32000;
  return [
    { id: 'reg', label: 'Reguler', cost: base, eta: same ? '1–2 hari' : java ? '2–4 hari' : '4–7 hari' },
    { id: 'exp', label: 'Ekspres', cost: base + 12000, eta: same ? 'besok' : java ? '1–2 hari' : '2–3 hari' },
  ];
}

export function shipFor(g: CartGroup, form: Pick<CheckoutForm, 'city' | 'ship'>): ShipOption {
  return shipOptions(g.seller.city, form.city).find((o) => o.id === (form.ship[g.sid] || 'reg'))!;
}

export const calcShipping = (groups: CartGroup[], form: Pick<CheckoutForm, 'city' | 'ship'>) =>
  groups.reduce((a, g) => a + shipFor(g, form).cost, 0);

export const PAY_OPTIONS = (multiSeller: boolean): { id: PayMethod; label: string; desc: string; disabled: boolean }[] => [
  { id: 'va', label: 'Transfer virtual account', desc: 'BCA, BNI, BRI, Mandiri, atau Permata', disabled: false },
  { id: 'ewallet', label: 'E-wallet', desc: 'GoPay, OVO, DANA, atau ShopeePay', disabled: false },
  { id: 'qris', label: 'QRIS', desc: 'Pindai kode QR dari aplikasi bank atau e-wallet apa pun', disabled: false },
  { id: 'cod', label: 'Bayar di tempat (COD)', desc: multiSeller ? 'Tidak tersedia untuk pesanan dari lebih dari satu penjual' : 'Bayar tunai ke kurir saat paket tiba', disabled: multiSeller },
];

export const CHECKOUT_STEPS = ['Pengiriman', 'Pembayaran', 'Tinjau dan bayar'];

export function validateStep(step: number, c: CheckoutForm): Record<string, string> {
  if (step === 1) return fieldErrors(addressSchema.safeParse(c));
  const e: Record<string, string> = {};
  if (step === 2 && !c.pay) e.pay = 'Pilih metode pembayaran.';
  else if (step === 2 && c.pay === 'va' && !c.bank) e.pay = 'Pilih bank untuk virtual account.';
  else if (step === 2 && c.pay === 'ewallet' && !c.wallet) e.pay = 'Pilih e-wallet yang kamu pakai.';
  if (step === 3 && !c.agree) e.agree = 'Centang persetujuan terlebih dahulu.';
  return e;
}

export const checkoutInit = (name = 'Dinda Pratiwi', phone = '0812 3456 7890'): CheckoutForm => ({
  name, phone, addr: 'Jl. Cihampelas No. 21, RT 02/RW 05, Kel. Cipaganti, Kec. Coblong', city: 'Bandung', zip: '40131', ship: {}, pay: '', bank: '', wallet: '', agree: false,
});

export const checkoutService = {
  calcShipping,

  async placeOrder(groups: CartGroup[], c: CheckoutForm, _buyerId: string): Promise<{ orders: Order[]; payment: Payment | null }> {
    const formattedGroups = groups.map((g) => ({
      ...g,
      shipCost: shipFor(g, c).cost,
    }));

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ groups: formattedGroups, checkoutForm: c }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const msg = data.error || 'Gagal membuat pesanan';
      toast(msg, { kind: 'warn' });
      throw new Error(msg);
    }

    const { orders, payment } = data as { orders: Order[]; payment: Payment | null };
    const ids = orders.map((o) => o.id);
    dbPatch((s) => ({
      orders: [...orders, ...s.orders],
      ...(payment ? { payments: [payment, ...s.payments] } : {}),
      ...(c.pay === 'cod'
        ? {
            lastSuccess: {
              title: 'Pesanan dibuat',
              text: 'Bayar tunai ke kurir saat paket tiba. Penjual sudah diberi tahu dan mulai mengemas pesananmu.',
              orderIds: ids,
            },
          }
        : {}),
    }));
    await cartService.clear();
    void hydrateFromServer(true);
    return { orders, payment };
  },
};
