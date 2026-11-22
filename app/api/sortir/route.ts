import { NextResponse, type NextRequest } from 'next/server';
import { groq, GroqError } from '@/lib/clients/groq';
import { CRISP_DM_SPEC, pythonSortirToOutcome } from '@/lib/ai/crisp-dm';
import { analyzeSortirWithLlm, fallbackSortirAnalysis } from '@/lib/ai/sortir-llm';
import { extractJsonObject, SortirRequestSchema } from '@/lib/ai/sortir-schema';
import { createRateLimiter } from '@/lib/rate-limit';
import type { SortirOutcome } from '@/types/ai';

const RATE_LIMIT = 15;
const RATE_WINDOW_MS = 60_000;
const MAX_BODY_CHARS = 5_000_000;

const takeToken = createRateLimiter(RATE_LIMIT, RATE_WINDOW_MS);

function clientIp(request: NextRequest): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
}

async function readBody(request: NextRequest): Promise<unknown> {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_CHARS) return undefined;
  const text = await request.text();
  return text.length > MAX_BODY_CHARS ? undefined : extractJsonObject(text);
}

function log(event: string, detail: Record<string, string | number | undefined> = {}) {
  console.info(JSON.stringify({ scope: 'sortir', v: CRISP_DM_SPEC.version, event, ...detail }));
}

async function tryPythonBackend(imageDataUrl: string | undefined, description: string | undefined): Promise<SortirOutcome | null> {
  const baseUrl = process.env.PYTHON_AI_URL?.trim();
  if (!baseUrl) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(baseUrl.replace(/\/+$/, '') + '/api/sortir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl, description }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return pythonSortirToOutcome(await res.json(), description || '');
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: NextRequest) {
  const started = Date.now();
  const limit = takeToken(clientIp(request), started);
  if (!limit.ok) {
    log('rate_limited');
    return NextResponse.json<SortirOutcome>(
      { status: 'error', errMsg: 'Terlalu banyak permintaan analisis. Tunggu sebentar lalu coba lagi.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    );
  }

  const body = await readBody(request);
  const parsed = SortirRequestSchema.safeParse(body);
  if (!parsed.success) {
    log('bad_request');
    return NextResponse.json<SortirOutcome>(
      { status: 'error', errMsg: 'Masukkan foto barang atau deskripsi yang valid terlebih dahulu.' },
      { status: 400 },
    );
  }

  const req = parsed.data;
  const hasImage = Boolean(req.imageDataUrl?.trim());
  const hasDesc = Boolean(req.description?.trim());

  const pyOutcome = await tryPythonBackend(req.imageDataUrl, req.description);
  if (pyOutcome) {
    log('reply', { path: 'python_crispdm', status: pyOutcome.status, ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(pyOutcome);
  }

  if (!process.env.GROQ_API_KEY) {
    if (hasDesc) {
      log('reply', { path: 'fallback', reason: 'no_key', hasImage: hasImage ? 1 : 0, ms: Date.now() - started });
      return NextResponse.json<SortirOutcome>(fallbackSortirAnalysis(req.description!));
    }
    log('reply', { path: 'upload_choice', reason: 'no_key', ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>({ status: 'uploadChoice' });
  }

  try {
    const res = await analyzeSortirWithLlm(req, { vision: groq.vision, chat: groq.chat });
    log('reply', { path: res.path, reason: res.reason, status: res.outcome.status, ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(res.outcome);
  } catch (e) {
    if (e instanceof GroqError && (e.status === 401 || e.status === 403)) {
      log('error', { reason: 'auth', status: e.status, ms: Date.now() - started });
      return NextResponse.json<SortirOutcome>({
        status: 'error',
        errMsg: 'Kunci API Groq ditolak atau belum valid. Periksa GROQ_API_KEY di file .env.local.',
      });
    }
    log('fallback', {
      reason: e instanceof GroqError ? e.kind : 'unexpected',
      status: e instanceof GroqError ? e.status : undefined,
      ms: Date.now() - started,
    });
    if (hasDesc) {
      return NextResponse.json<SortirOutcome>(fallbackSortirAnalysis(req.description!));
    }
    if (hasImage) {
      return NextResponse.json<SortirOutcome>({ status: 'uploadChoice' });
    }
    return NextResponse.json<SortirOutcome>({ status: 'error' });
  }
}
