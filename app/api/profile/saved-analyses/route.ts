import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { safeJsonParse } from '@/lib/backend-mappers';
import { requireUser } from '@/lib/server-auth';
import type { SortirScenario } from '@/types/ai';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const bp = await prisma.buyerProfile.findUnique({
      where: { userId: auth.user.id },
      include: { savedAnalyses: { orderBy: { id: 'desc' } } },
    });

    const saved = (bp?.savedAnalyses || []).map((s) => ({
      id: s.id,
      title: s.title,
      date: s.date,
      scen: s.scen,
      ...(s.customScenario ? { customScenario: safeJsonParse<SortirScenario | undefined>(s.customScenario, undefined) } : {}),
    }));

    return NextResponse.json({ ok: true, saved });
  } catch (error) {
    console.error('Get saved analyses error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil hasil tersimpan' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const scen = typeof body?.scen === 'string' ? body.scen : 'custom';
    const customScenario = body?.customScenario ?? null;
    if (!title) {
      return NextResponse.json({ ok: false, error: 'Judul analisis wajib diisi' }, { status: 400 });
    }

    const bp = await prisma.buyerProfile.upsert({
      where: { userId: auth.user.id },
      update: {},
      create: { userId: auth.user.id },
    });

    const item = await prisma.savedAnalysis.create({
      data: {
        id: 's' + Date.now(),
        buyerProfileId: bp.id,
        title,
        date: 'Disimpan hari ini',
        scen,
        customScenario: customScenario ? JSON.stringify(customScenario) : null,
      },
    });

    return NextResponse.json({
      ok: true,
      item: {
        id: item.id,
        title: item.title,
        date: item.date,
        scen: item.scen,
        ...(customScenario ? { customScenario } : {}),
      },
    });
  } catch (error) {
    console.error('Save analysis error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menyimpan hasil analisis' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ ok: false, error: 'ID analisis diperlukan' }, { status: 400 });
    }

    const bp = await prisma.buyerProfile.findUnique({ where: { userId: auth.user.id } });
    if (!bp) {
      return NextResponse.json({ ok: false, error: 'Profil tidak ditemukan' }, { status: 404 });
    }

    await prisma.savedAnalysis.deleteMany({
      where: { id, buyerProfileId: bp.id },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Delete saved analysis error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menghapus hasil analisis' }, { status: 500 });
  }
}
