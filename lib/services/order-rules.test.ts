import test from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCTS } from '../data';
import { emptyFilter, filterProducts, filterFromParams, filterToParams } from './product.service';
import { shipOptions, validateStep, checkoutInit } from './checkout.service';
import { orderTotal, inOrderTab, timelineIndex } from './order.service';

test('filterProducts filters by category and price range accurately', () => {
  const f = { ...emptyFilter(), cat: 'tekstil' as const, price: 'lt100' as const };
  const res = filterProducts(PRODUCTS, f);
  assert.ok(res.length > 0);
  assert.ok(res.every((p) => p.cat === 'tekstil' && p.price < 100000));
});

test('filterFromParams and filterToParams round-trip search criteria', () => {
  const qs = filterToParams({ q: 'denim', cat: 'tekstil', avail: true, sort: 'asc' });
  const parsed = filterFromParams(new URLSearchParams(qs.slice(1)));
  assert.equal(parsed.q, 'denim');
  assert.equal(parsed.cat, 'tekstil');
  assert.equal(parsed.avail, true);
  assert.equal(parsed.sort, 'asc');
});

test('shipOptions computes lower cost for same city than inter-island', () => {
  const sameCity = shipOptions('Bandung', 'Bandung');
  const interIsland = shipOptions('Bandung', 'Medan');
  assert.ok(sameCity[0].cost < interIsland[0].cost);
  assert.ok(sameCity[1].cost > sameCity[0].cost);
});

test('checkout validateStep enforces payment method and bank selection', () => {
  const form = checkoutInit();
  const step2Empty = validateStep(2, form);
  assert.ok(step2Empty.pay);

  const step2VaNoBank = validateStep(2, { ...form, pay: 'va' });
  assert.ok(step2VaNoBank.pay);

  const step2VaOk = validateStep(2, { ...form, pay: 'va', bank: 'BCA' });
  assert.deepEqual(step2VaOk, {});
});

test('order helpers calculate total, tab membership, and timeline index', () => {
  const sampleOrder = {
    id: 'UPL-1',
    date: '19 Okt 2026',
    seller: 'laras',
    buyer: 'dinda',
    items: [{ id: 'p1', qty: 2 }],
    ship: 15000,
    status: 'dikemas' as const,
  };
  const p1 = PRODUCTS.find((p) => p.id === 'p1')!;
  assert.equal(orderTotal(sampleOrder), p1.price * 2 + 15000);
  assert.equal(inOrderTab(sampleOrder, 'run'), true);
  assert.equal(inOrderTab(sampleOrder, 'done'), false);
  assert.equal(timelineIndex('dikemas'), 2);
});
