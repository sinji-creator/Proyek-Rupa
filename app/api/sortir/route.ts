import { NextResponse, type NextRequest } from 'next/server';
import { CRISP_DM_SPEC, pythonSortirToOutcome } from '@/lib/ai/crisp-dm';
import { generateSortirOutcomeWithAdvice } from '@/lib/ai/sortir-advice';
import { analyzeSortirWithLlm, fallbackSortirAnalysis, type SortirDeps } from '@/lib/ai/sortir-llm';
import { extractJsonObject, SortirRequestSchema } from '@/lib/ai/sortir-schema';
import { classifyImageWithVisionDecision, LOCAL_CV_ARCHITECTURE } from '@/lib/ai/vision-classifier';
import { hasAnyTextLlmKey, rotatedTextChat } from '@/lib/clients/text-router';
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
  const timer = setTimeout(() => ctrl.abort(), 18_000);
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

function buildTextDeps(): SortirDeps | null {
  if (!hasAnyTextLlmKey()) return null;
  return {
    vision: async () => {
      throw new Error('Vision LLM tidak digunakan untuk analisis gambar.');
    },
    chat: rotatedTextChat,
  };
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

  // 1. Jika backend Python CRISP-DM aktif (EfficientNetV2-S / EfficientNet-B0 / ConvNeXt-Tiny / ResNet-50), utamakan itu.
  const pyOutcome = await tryPythonBackend(req.imageDataUrl, req.description);
  if (pyOutcome) {
    log('reply', { path: 'python_crispdm', status: pyOutcome.status, ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(pyOutcome);
  }

  // 2. Untuk input FOTO:
  //    Tahap A: Pengenalan gambar murni oleh Computer Vision jurnal internasional (ConvNeXt-Tiny + SigLIP-ViT-B/16).
  //    Tahap B: Penulisan saran pengolahan barang oleh Gemini & Groq Text LLM dengan rotasi API key otomatis.
  if (hasImage) {
    try {
      const decision = await classifyImageWithVisionDecision(req.imageDataUrl!);
      const { outcome, advicePath } = await generateSortirOutcomeWithAdvice(
        decision,
        req.description,
        hasAnyTextLlmKey() ? rotatedTextChat : null,
      );
      log('reply', {
        path: 'local_cv',
        advicePath,
        model: LOCAL_CV_ARCHITECTURE,
        category: decision.category,
        confidence: decision.confidence,
        status: outcome.status,
        ms: Date.now() - started,
      });
      return NextResponse.json<SortirOutcome>(outcome);
    } catch (err) {
      log('cv_error', {
        reason: err instanceof Error ? err.message.slice(0, 120) : 'cv_failed',
        ms: Date.now() - started,
      });
      if (hasDesc) {
        return NextResponse.json<SortirOutcome>(fallbackSortirAnalysis(req.description!));
      }
      return NextResponse.json<SortirOutcome>({
        status: 'uploadChoice',
        choiceReason:
          'Model Computer Vision lokal (ConvNeXt-Tiny + SigLIP) gagal memuat atau memproses foto ini. Anda dapat mencoba ulang atau memilih kategori material secara manual di bawah.',
        canRetry: true,
      });
    }
  }

  // 3. Untuk input TEKS saja (tanpa foto): gunakan router teks Groq/Gemini dengan rotasi key otomatis.
  const textDeps = buildTextDeps();
  if (!textDeps) {
    log('reply', { path: 'fallback_text', ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(fallbackSortirAnalysis(req.description!));
  }

  try {
    const res = await analyzeSortirWithLlm({ description: req.description }, textDeps);
    log('reply', { path: res.path, provider: 'rotated_text_router', status: res.outcome.status, ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(res.outcome);
  } catch {
    log('reply', { path: 'fallback_text', ms: Date.now() - started });
    return NextResponse.json<SortirOutcome>(fallbackSortirAnalysis(req.description!));
  }
}
