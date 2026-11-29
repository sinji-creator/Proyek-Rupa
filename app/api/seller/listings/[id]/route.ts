import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { mapListing, mapProduct } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;
    const { user } = auth;
    const { id } = await params;
    const body = await req.json();

    const listing = await prisma.listing.findUnique({ where: { id } });
    if (!listing) {
      return NextResponse.json({ ok: false, error: 'Listing tidak ditemukan' }, { status: 404 });
    }
    if (listing.ownerId !== user.id && user.role !== 'admin') {
      return NextResponse.json({ ok: false, error: 'Tidak memiliki akses ke listing ini' }, { status: 403 });
    }

    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : listing.title;
    const nextPrice = body.price !== undefined && Number.isFinite(Number(body.price)) ? Math.round(Number(body.price)) : listing.price;
    const nextStock = body.stock !== undefined && Number.isFinite(Number(body.stock)) ? Math.max(0, Math.round(Number(body.stock))) : listing.stock;
    const nextStatus =
      body.status === 'aktif' || body.status === 'dijeda' || body.status === 'habis' || body.status === 'draf'
        ? body.status
        : nextStock === 0 && listing.status === 'aktif'
          ? 'habis'
          : listing.status;
    const nextImg = body.img !== undefined ? (typeof body.img === 'string' && !body.img.startsWith('blob:') ? body.img : null) : listing.img;

    const result = await prisma.$transaction(async (tx) => {
      let productId = listing.productId;
      let syncedProduct = null;

      if (productId) {
        syncedProduct = await tx.product.update({
          where: { id: productId },
          data: {
            title: nextTitle,
            price: nextPrice,
            stock: nextStock,
            img: nextImg,
            hidden: nextStatus !== 'aktif',
          },
        });
      } else if (nextStatus === 'aktif') {
        productId = `P-${Date.now()}`;
        syncedProduct = await tx.product.create({
          data: {
            id: productId,
            title: nextTitle,
            price: nextPrice,
            stock: nextStock,
            sellerId: listing.ownerId,
            cat: 'tekstil',
            type: listing.cat || 'Karya Upcycle',
            mats: JSON.stringify(['kain']),
            matShort: listing.matOrigin || 'Material upcycle',
            cond: listing.cond || 'baru',
            origin: listing.matOrigin || 'Material daur ulang pilihan',
            originShort: user.shop?.city || 'Lokal',
            made: 'Dibuat oleh kreator lokal',
            finished: 'Koleksi terbaru',
            comp: '100% material upcycle',
            dims: listing.dims || 'Standar',
            care: 'Bersihkan lembut',
            note: listing.description || '',
            date: Math.floor(Date.now() / 1000),
            img: nextImg,
            gallery: JSON.stringify(nextImg ? [nextImg] : []),
            ph: listing.ph || 'textile',
            uses: JSON.stringify([]),
            kw: nextTitle.toLowerCase(),
            hidden: false,
          },
        });
      }

      const updated = await tx.listing.update({
        where: { id },
        data: {
          title: nextTitle,
          price: nextPrice,
          stock: nextStock,
          status: nextStatus,
          img: nextImg,
          productId,
        },
      });

      return { updated, syncedProduct };
    });

    return NextResponse.json({
      ok: true,
      listing: mapListing(result.updated),
      product: result.syncedProduct ? mapProduct(result.syncedProduct) : null,
    });
  } catch (error) {
    console.error('Update listing error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal memperbarui listing' }, { status: 500 });
  }
}
