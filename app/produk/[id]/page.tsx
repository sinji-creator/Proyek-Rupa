import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PRODUCTS } from '@/lib/data';
import { prisma } from '@/lib/prisma';
import { ProductDetail } from '@/components/product/ProductDetail';

export function generateStaticParams() {
  return PRODUCTS.map((p) => ({ id: p.id }));
}

export async function generateMetadata({ params }: PageProps<'/produk/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const staticProd = PRODUCTS.find((x) => x.id === id);
  if (staticProd) return { title: staticProd.title };
  const dbProd = await prisma.product.findUnique({ where: { id }, select: { title: true } }).catch(() => null);
  return { title: dbProd ? dbProd.title : 'Produk tidak ditemukan' };
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inStatic = PRODUCTS.some((p) => p.id === id);
  if (!inStatic) {
    const inDb = await prisma.product.findUnique({ where: { id }, select: { id: true } }).catch(() => null);
    if (!inDb) notFound();
  }
  return <ProductDetail key={id} id={id} />;
}

export default function Page({ params }: PageProps<'/produk/[id]'>) {
  return (
    <Suspense fallback={null}>
      <Detail params={params} />
    </Suspense>
  );
}
