import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';
import { TODAY } from '@/lib/data';
import { requireAdmin, requireUser } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const disputes = await prisma.dispute.findMany({ orderBy: { createdAt: 'desc' } });
    return NextResponse.json({
      ok: true,
      disputes: disputes.map((d) => ({
        id: d.id,
        order: d.orderId,
        buyer: d.buyer,
        seller: d.seller,
        date: d.date,
        reason: d.reason,
        detail: d.detail,
        amount: d.amount,
        status: d.status,
        decision: d.decision,
      })),
    });
  } catch (error) {
    console.error('Get disputes error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil sengketa' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireUser(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const orderId = typeof body?.orderId === 'string' ? body.orderId : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    const sellerName = typeof body?.sellerName === 'string' ? body.sellerName : 'Penjual';
    const amount = Number(body?.amount || 0);
    if (!orderId || !reason) {
      return NextResponse.json({ ok: false, error: 'Data pengajuan sengketa tidak lengkap' }, { status: 400 });
    }

    const count = await prisma.dispute.count();
    const id = 'DSP-' + String(1000 + count + 1);
    const dispute = await prisma.dispute.create({
      data: {
        id,
        orderId,
        buyer: auth.user.name,
        seller: sellerName,
        userId: auth.user.id,
        date: TODAY,
        reason,
        detail: 'Diajukan pembeli dari halaman Pesanan Saya.',
        amount: Number.isFinite(amount) ? amount : 0,
        status: 'open',
        decision: '',
      },
    });
    return NextResponse.json({
      ok: true,
      dispute: {
        id: dispute.id,
        order: dispute.orderId,
        buyer: dispute.buyer,
        seller: dispute.seller,
        date: dispute.date,
        reason: dispute.reason,
        detail: dispute.detail,
        amount: dispute.amount,
        status: dispute.status,
        decision: dispute.decision,
      },
    });
  } catch (error) {
    console.error('Create dispute error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal membuat sengketa' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const auth = await requireAdmin(req);
    if ('error' in auth) return auth.error;

    const body = await req.json();
    const disputeId = typeof body?.disputeId === 'string' ? body.disputeId : '';
    const decision = typeof body?.decision === 'string' ? body.decision.trim() : '';
    if (!disputeId) {
      return NextResponse.json({ ok: false, error: 'ID sengketa diperlukan' }, { status: 400 });
    }

    const dispute = await prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: 'closed',
        decision: decision || 'Diputuskan oleh admin.',
      },
    });
    return NextResponse.json({ ok: true, dispute });
  } catch (error) {
    console.error('Resolve dispute error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal menyelesaikan sengketa' }, { status: 500 });
  }
}
