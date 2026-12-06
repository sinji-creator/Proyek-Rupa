import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mapAccount,
  mapBuyerProfile,
  mapListing,
  mapOrder,
  mapPayment,
  mapProduct,
  mapSeller,
  mapSellerOrder,
  safeJsonParse,
} from './backend-mappers';
import { createSessionToken, isHttpsRequest, setSessionCookies, signSession, verifySessionSignature } from './server-auth';
import { collectKeysFromEnv, EnvApiKeyRotator, redactSecrets } from './ai/key-rotation';
import { NextRequest, NextResponse } from 'next/server';

test('safeJsonParse returns parsed value or fallback on invalid JSON', () => {
  assert.deepEqual(safeJsonParse<string[]>('["denim","kain"]', []), ['denim', 'kain']);
  assert.deepEqual(safeJsonParse<string[]>('not-json', ['fallback']), ['fallback']);
  assert.deepEqual(safeJsonParse<string[]>(null, ['empty']), ['empty']);
});

test('mapSeller computes two-letter initials from shop name', () => {
  const twoWords = mapSeller('u1', {
    name: 'Jahit Ulang',
    city: 'Bandung',
    rating: 4.9,
    nrev: 12,
    resp: '± 1 jam',
    accepts: 'denim',
  });
  assert.equal(twoWords.initials, 'JU');
  assert.equal(twoWords.id, 'u1');

  const oneWord = mapSeller('u2', {
    name: 'Rupa',
    city: 'Solo',
    rating: 4.7,
    nrev: 3,
    resp: '',
    accepts: '',
  });
  assert.equal(oneWord.initials, 'RU');
  assert.equal(oneWord.resp, '± 1 jam');
});

test('mapProduct parses JSON array columns and defaults safely', () => {
  const p = mapProduct({
    id: 'p-1',
    title: 'Tas Denim Patchwork',
    price: 125000,
    sellerId: 'dinda',
    cat: 'tekstil',
    type: 'Tas',
    mats: '["denim","kain"]',
    matShort: 'Denim bekas',
    cond: 'baru',
    origin: 'Limbah konveksi',
    originShort: 'Bandung',
    made: 'Jahit ulang',
    finished: '2026',
    comp: '100% katun denim',
    dims: '30x40 cm',
    care: 'Cuci tangan',
    note: 'Rapi',
    stock: 2,
    sold: 5,
    rating: 4.9,
    nrev: 4,
    date: 1700000000,
    img: '/assets/tas.jpg',
    gallery: '["/assets/tas.jpg"]',
    ph: 'textile',
    uses: '["kerja","kuliah"]',
    kw: 'tas denim',
  });

  assert.deepEqual(p.mats, ['denim', 'kain']);
  assert.deepEqual(p.gallery, ['/assets/tas.jpg']);
  assert.deepEqual(p.uses, ['kerja', 'kuliah']);
  assert.equal(p.seller, 'dinda');
});

test('mapBuyerProfile maps preferences, addresses, and customScenario JSON', () => {
  const custom = {
    item: 'Kotak Plastik',
    cat: 'Plastik',
    catLabel: 'Plastik',
    sub: 'Wadah HDPE',
    comp: 'HDPE',
    cond: ['bersih'],
    reuse: 'Tinggi',
    conf: 88,
    confLabel: 'Tinggi',
    confNote: 'Jelas',
    warnings: [],
    mat: 'plastik',
    rec: 'diy',
    actions: {
      diy: ['rec', 'Cocok untuk DIY'],
      repair: ['', ''],
      sell: ['', ''],
      creator: ['', ''],
      recycle: ['', ''],
    },
    ideas: [],
    similar: [],
    creators: [],
    sellMat: 'Plastik HDPE',
    sellDraft: 'Pot tanaman HDPE',
    tags: ['plastik'],
  };
  const profile = mapBuyerProfile(
    { name: 'Raka', email: 'raka@contoh.id', phone: '08123' },
    {
      city: 'Jakarta',
      bio: 'Kolektor upcycle',
      notifOrder: true,
      notifChat: false,
      notifSortir: true,
      notifPromo: false,
      delPhoto: true,
      personal: true,
      addresses: [{ id: 'a1', label: 'Rumah', text: 'Jl. Melati 1', main: true }],
      savedAnalyses: [
        {
          id: 'sa1',
          title: 'Botol HDPE',
          date: '2026-11-28',
          scen: 'bottle',
          customScenario: JSON.stringify(custom),
        },
      ],
    },
  );

  assert.equal(profile.city, 'Jakarta');
  assert.equal(profile.notif.chat, false);
  assert.equal(profile.privacy.delPhoto, true);
  assert.equal(profile.addresses.length, 1);
  assert.equal(profile.saved[0].customScenario?.item, 'Kotak Plastik');
});

test('mapAccount, mapOrder, mapPayment, mapListing, mapSellerOrder preserve statuses', () => {
  const acc = mapAccount({
    id: 'u1',
    name: 'Dinda',
    email: 'dinda@contoh.id',
    phone: '0812',
    role: 'user',
    status: 'aktif',
    joined: '2025-01-01',
    shop: null,
  });
  assert.equal(acc.role, 'user');
  assert.equal(acc.shop, null);

  const ord = mapOrder({
    id: 'ORD-1',
    date: '2026-11-28',
    sellerId: 'dinda',
    buyerId: 'raka',
    ship: 15000,
    status: 'dikemas',
    note: null,
    resi: null,
    reviewed: false,
    items: [{ productId: 'p1', qty: 2 }],
  });
  assert.deepEqual(ord.items, [{ id: 'p1', qty: 2 }]);
  assert.equal(ord.status, 'dikemas');

  const pay = mapPayment({
    id: 'PAY-1',
    amount: 140000,
    method: 'va',
    bank: 'BCA',
    wallet: '',
    va: '880123456',
    createdAt: '1700000000000',
    deadline: '1700086400000',
    status: 'menunggu',
    orders: [{ id: 'ORD-1' }],
  });
  assert.deepEqual(pay.orderIds, ['ORD-1']);
  assert.equal(pay.createdAt, 1700000000000);

  const listing = mapListing({
    id: 'L1',
    ownerId: 'dinda',
    title: 'Dompet Banner',
    price: 50000,
    stock: 3,
    status: 'aktif',
    views: 10,
    img: null,
    ph: 'plastic',
  });
  assert.equal(listing.owner, 'dinda');

  const sellerOrder = mapSellerOrder({
    id: 'ORD-1',
    ownerId: 'dinda',
    buyer: 'Raka',
    items: 'Tas Denim ×1',
    total: 140000,
    status: 'perlu',
    date: '2026-11-28',
    resi: null,
  });
  assert.equal(sellerOrder.owner, 'dinda');
});

test('signSession and verifySessionSignature reject tampered userId, role, or signature', () => {
  const sig = signSession('dinda', 'user');
  assert.equal(verifySessionSignature('dinda', 'user', sig), true);
  assert.equal(verifySessionSignature('dinda', 'admin', sig), false);
  assert.equal(verifySessionSignature('raka', 'user', sig), false);
  assert.equal(verifySessionSignature('dinda', 'user', 'deadbeef'), false);
});

test('createSessionToken and setSessionCookies adapt SameSite/Secure for HTTPS iframe vs HTTP localhost', () => {
  const token = createSessionToken('u123', 'user');
  const [uid, role, sig] = token.split('.');
  assert.equal(uid, 'u123');
  assert.equal(role, 'user');
  assert.equal(verifySessionSignature(uid, role, sig), true);

  const httpsReq = new NextRequest('https://ais-dev-example.run.app/api/auth/register', {
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.equal(isHttpsRequest(httpsReq), true);
  const httpsRes = NextResponse.json({ ok: true });
  setSessionCookies(httpsRes, 'u123', 'user', httpsReq);
  const httpsSetCookie = httpsRes.headers.get('set-cookie') || '';
  assert.match(httpsSetCookie, /SameSite=none/i);
  assert.match(httpsSetCookie, /Secure/i);

  const httpReq = new NextRequest('http://localhost:3000/api/auth/register');
  assert.equal(isHttpsRequest(httpReq), false);
  const httpRes = NextResponse.json({ ok: true });
  setSessionCookies(httpRes, 'u123', 'user', httpReq);
  const httpSetCookie = httpRes.headers.get('set-cookie') || '';
  assert.match(httpSetCookie, /SameSite=lax/i);
});

test('EnvApiKeyRotator collects numbered env keys and switches on 429 and auth errors', async () => {
  const keys = collectKeysFromEnv(
    {
      GROQ_API_KEY_1: 'gsk_key_one_11111111',
      GROQ_API_KEY_2: 'gsk_key_two_22222222',
      GROQ_API_KEY_3: 'gsk_key_three_333333',
    },
    'GROQ',
  );
  assert.deepEqual(keys, ['gsk_key_one_11111111', 'gsk_key_two_22222222', 'gsk_key_three_333333']);

  const rotator = new EnvApiKeyRotator({
    prefix: 'GROQ',
    env: {
      GROQ_API_KEY_1: 'gsk_key_one_11111111',
      GROQ_API_KEY_2: 'gsk_key_two_22222222',
      GROQ_API_KEY_3: 'gsk_key_three_333333',
    },
  });

  const tried: string[] = [];
  const res = await rotator.execute(async (key) => {
    tried.push(key);
    if (key === 'gsk_key_one_11111111') throw { status: 429, message: 'rate limit' };
    if (key === 'gsk_key_two_22222222') throw { status: 403, message: 'forbidden' };
    return 'ok';
  });

  assert.equal(res, 'ok');
  assert.deepEqual(tried, ['gsk_key_one_11111111', 'gsk_key_two_22222222', 'gsk_key_three_333333']);
  assert.equal(rotator.getStatus().cooling, 2);
  assert.equal(redactSecrets('Bad key gsk_key_one_11111111'), 'Bad key [redacted]');
});

test('parseJson unwraps markdown code fences and ignores invalid JSON', async () => {
  const { parseJson } = await import('./ai/assistant-schema');
  assert.deepEqual(parseJson('{"intent":"shop"}'), { intent: 'shop' });
  assert.deepEqual(parseJson('```json\n{"intent":"consult","gift":false}\n```'), {
    intent: 'consult',
    gift: false,
  });
  assert.deepEqual(parseJson('```\n{"ok":true}\n```'), { ok: true });
  assert.equal(parseJson('not valid json'), undefined);
  assert.equal(parseJson('   '), undefined);
});

test('server-otp generates 6-digit codes, hashes deterministically per email/purpose, and verifies proof tokens', async () => {
  const Module = (await import('node:module')).default as unknown as {
    _resolveFilename: (request: string, parent: unknown, isMain: boolean, options: unknown) => string;
  };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request: string, parent: unknown, isMain: boolean, options: unknown) {
    if (request === 'server-only') return origResolve.call(this, 'zod', parent, isMain, options);
    return origResolve.call(this, request, parent, isMain, options);
  };

  try {
    const { generateOtpCode, hashOtpCode, createOtpProofToken, verifyOtpProofToken } = await import('./server-otp');
    const code = generateOtpCode();
    assert.match(code, /^\d{6}$/);

    const h1 = hashOtpCode('User@Example.COM', 'register', code);
    const h2 = hashOtpCode(' user@example.com ', 'register', code);
    const hReset = hashOtpCode('user@example.com', 'reset', code);
    assert.equal(h1, h2);
    assert.notEqual(h1, hReset);

    const token = createOtpProofToken('User@Example.COM', 'register', 'otp_row_1');
    assert.equal(verifyOtpProofToken('user@example.com', 'register', token), true);
    assert.equal(verifyOtpProofToken('other@example.com', 'register', token), false);
    assert.equal(verifyOtpProofToken('user@example.com', 'reset', token), false);
    assert.equal(verifyOtpProofToken('user@example.com', 'register', token.slice(0, -4) + 'AAAA'), false);
  } finally {
    Module._resolveFilename = origResolve;
  }
});

