import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureSeeded } from '@/lib/prisma-seed';

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const threadKey = req.nextUrl.searchParams.get('threadKey') || 'laras';
    const messages = await prisma.chatMessage.findMany({
      where: { threadKey },
      orderBy: { createdAt: 'asc' },
    });
    return NextResponse.json({
      ok: true,
      messages: messages.map((m) => ({
        from: m.from as 'me' | 'them',
        text: m.text,
        time: m.time,
      })),
    });
  } catch (error) {
    console.error('Get messages error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengambil pesan' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded(prisma);
    const body = await req.json();
    const threadKey = typeof body?.threadKey === 'string' ? body.threadKey.trim() : '';
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const from = body?.from === 'them' ? 'them' : 'me';

    if (!threadKey || !text) {
      return NextResponse.json({ ok: false, error: 'Pesan tidak boleh kosong' }, { status: 400 });
    }

    const userMsg = await prisma.chatMessage.create({
      data: {
        threadKey,
        from,
        text,
        time: 'Baru saja',
      },
    });
    return NextResponse.json({ ok: true, message: userMsg });
  } catch (error) {
    console.error('Send message error:', error);
    return NextResponse.json({ ok: false, error: 'Gagal mengirim pesan' }, { status: 500 });
  }
}
