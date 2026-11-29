import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapProduct, safeJsonParse } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';
import type { CategoryKey, ConditionKey, MaterialKey } from '@/types/product';

function mapSellCategoryToKey(catInput?: string, matOrigin?: string): CategoryKey {
  const c = (catInput || '').toLowerCase();
  const m = (matOrigin || '').toLowerCase();
  if (c === 'tekstil' || c === 'kayu' || c === 'plastik' || c === 'aksesori' || c === 'lainnya') {
    return c as CategoryKey;
  }
  if (c.includes('tas') || c.includes('pakaian')) return 'tekstil';
  if (c.includes('aksesori')) return 'aksesori';
  if (c.includes('furnitur')) return 'kayu';
  if (m.includes('plastik') || m.includes('hdpe') || m.includes('botol')) return 'plastik';
  if (m.includes('kayu') || m.includes('pallet') || m.includes('kusen')) return 'kayu';
  if (m.includes('denim') || m.includes('jeans') || m.includes('kain') || m.includes('katun')) return 'tekstil';
  return 'lainnya';
}

function inferMaterials(matOrigin?: string): MaterialKey[] {
  const m = (matOrigin || '').toLowerCase();
  const found: MaterialKey[] = [];
  if (m.includes('denim') || m.includes('jeans')) found.push('denim');
  if (m.includes('kain') || m.includes('kanvas') || m.includes('perca') || m.includes('katun')) found.push('kain');
  if (m.includes('kayu') || m.includes('jati') || m.includes('palet')) found.push('kayu');
  if (m.includes('plastik') || m.includes('botol') || m.includes('hdpe')) found.push('plastik');
  if (m.includes('logam') || m.includes('kaleng') || m.includes('besi')) found.push('logam');
  if (m.includes('karet') || m.includes('ban')) found.push('karet');
  return found.length ? found : ['kain'];
}

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') || '').trim().toLowerCase();
    const cat = sp.get('kategori') || sp.get('cat') || '';
    const mats = (sp.get('material') || sp.get('mats') || '').split(',').filter(Boolean);
    const price = sp.get('harga') || sp.get('price') || '';
    const conds = (sp.get('kondisi') || sp.get('conds') || '').split(',').filter(Boolean);
    const city = sp.get('lokasi') || sp.get('city') || '';
    const r47 = sp.get('rating') === '4.7';
    const avail = sp.get('tersedia') === '1' || sp.get('avail') === 'true';
    const sort = sp.get('urut') || sp.get('sort') || 'rel';
    const seller = sp.get('penjual') || sp.get('seller') || '';
    const includeHidden = sp.get('includeHidden') === 'true';

    const where: Record<string, unknown> = {};
    if (!includeHidden) where.hidden = false;
    if (cat) where.cat = cat;
    if (seller) where.sellerId = seller;
    if (avail) where.stock = { gt: 0 };
    if (price === 'lt100') where.price = { lt: 100000 };
    else if (price === '100-200') where.price = { gte: 100000, lte: 200000 };
    else if (price === 'gt200') where.price = { gt: 200000 };

    let orderBy: Record<string, 'asc' | 'desc'> | undefined;
    if (sort === 'new') orderBy = { date: 'desc' };
    else if (sort === 'asc') orderBy = { price: 'asc' };
    else if (sort === 'desc') orderBy = { price: 'desc' };
    else if (sort === 'pop') orderBy = { sold: 'desc' };

    const rawProducts = await prisma.product.findMany({ where, orderBy });
    let products = rawProducts.map(mapProduct);

    if (mats.length > 0) {
      products = products.filter((p) => p.mats.some((m) => mats.includes(m)));
    }
    if (conds.length > 0) {
      products = products.filter((p) => conds.includes(p.cond));
    }
    if (city || r47) {
      const sellers = await prisma.sellerProfile.findMany();
      const sellerMap = new Map(sellers.map((s) => [s.userId, s]));
      if (city) products = products.filter((p) => sellerMap.get(p.seller)?.city === city);
      if (r47) products = products.filter((p) => (sellerMap.get(p.seller)?.rating || 0) >= 4.7);
    }
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      products = products
        .map((p) => {
          const haystack = `${p.title} ${p.kw} ${p.matShort} ${p.cat} ${p.uses.join(' ')}`.toLowerCase();
          const score = tokens.filter((t) => haystack.includes(t)).length;
          return { p, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.p);
    }

    return NextResponse.json({ ok: true, products });
  } catch (error) {
    console.error('Get products error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil katalog produk' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;
    if (!user.shop) {
      return NextResponse.json({ ok: false, error: 'Buka toko terlebih dahulu untuk membuat listing.' }, { status: 403 });
    }

    const body = await req.json();
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const price = Number(body?.price);
    const stock = Number(body?.stock);
    if (!title || !Number.isFinite(price) || price <= 0 || !Number.isFinite(stock) || stock < 0) {
      return NextResponse.json({ ok: false, error: 'Data produk belum lengkap atau tidak valid' }, { status: 400 });
    }

    const cat = mapSellCategoryToKey(body.cat, body.matOrigin);
    const mats = Array.isArray(body.mats) ? body.mats : inferMaterials(body.matOrigin);
    const cond = (body.cond === 'rekon' || body.cond === 'bahan' ? body.cond : 'baru') as ConditionKey;
    const isDraft = body.status === 'draf';
    const listingStatus = isDraft ? 'draf' : stock === 0 ? 'habis' : 'aktif';
    const now = Date.now();
    const productId = isDraft ? null : `P-${now}`;
    const listingId = `L${now}`;
    const imgUrl = typeof body.img === 'string' && !body.img.startsWith('blob:') ? body.img : null;
    const kwList = Array.isArray(body.keywords) ? body.keywords.map(String) : [];

    const result = await prisma.$transaction(async (tx) => {
      let createdProduct = null;
      if (productId) {
        createdProduct = await tx.product.create({
          data: {
            id: productId,
            title,
            price: Math.round(price),
            stock: Math.round(stock),
            sellerId: user.id,
            cat,
            type: typeof body.type === 'string' && body.type ? body.type : body.cat || 'Karya Upcycle',
            mats: JSON.stringify(mats),
            matShort: body.matShort || body.matOrigin || 'Material upcycle',
            cond,
            origin: body.matOrigin || body.origin || 'Material daur ulang pilihan',
            originShort: body.originShort || body.city || user.shop?.city || 'Lokal',
            made: body.process || 'Dibuat oleh kreator lokal',
            finished: 'Koleksi terbaru',
            comp: body.comp || '100% material upcycle',
            dims: body.dims || 'Standar',
            care: body.care || 'Bersihkan lembut dan simpan di tempat kering',
            note: body.description || body.note || '',
            date: Math.floor(now / 1000),
            img: imgUrl,
            gallery: JSON.stringify(imgUrl ? [imgUrl] : []),
            ph: body.ph || (cat === 'kayu' ? 'wood' : cat === 'plastik' ? 'plastic' : 'textile'),
            uses: JSON.stringify(safeJsonParse<string[]>(JSON.stringify(kwList.slice(0, 3)), [])),
            kw: [title, body.matOrigin || '', ...kwList].join(' ').toLowerCase(),
            hidden: stock === 0,
          },
        });
      }

      const listing = await tx.listing.create({
        data: {
          id: listingId,
          ownerId: user.id,
          productId,
          title,
          price: Math.round(price),
          stock: Math.round(stock),
          status: listingStatus,
          views: 0,
          img: imgUrl,
          ph: body.ph || (cat === 'kayu' ? 'wood' : cat === 'plastik' ? 'plastic' : 'textile'),
          cat: typeof body.cat === 'string' ? body.cat : cat,
          matOrigin: typeof body.matOrigin === 'string' ? body.matOrigin : '',
          cond,
          dims: typeof body.dims === 'string' ? body.dims : '',
          description: typeof body.description === 'string' ? body.description : '',
          keywords: JSON.stringify(kwList),
        },
      });

      return { createdProduct, listing };
    });

    return NextResponse.json({
      ok: true,
      product: result.createdProduct ? mapProduct(result.createdProduct) : null,
      listing: {
        id: result.listing.id,
        owner: result.listing.ownerId,
        title: result.listing.title,
        price: result.listing.price,
        stock: result.listing.stock,
        status: result.listing.status,
        views: result.listing.views,
        img: result.listing.img,
        ph: result.listing.ph,
      },
      listingId: result.listing.id,
    });
  } catch (error) {
    console.error('Create product error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menyimpan produk' }, { status: 500 });
  }
}
