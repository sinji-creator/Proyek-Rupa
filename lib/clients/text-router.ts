import 'server-only';
import { isAuthErrorMessage, type KeyPoolStatus } from '@/lib/ai/key-rotation';
import { gemini, GeminiClientError, getGeminiKeys } from './gemini';
import { groq, GroqError, getGroqKeys, type ChatOptions, type GroqMessage } from './groq';

/**
 * Router Teks LLM dengan rotasi antar-key dan failover otomatis lintas provider (Groq <-> Gemini).
 * Digunakan untuk:
 *  - Pembuatan teks saran pengolahan bahan setelah Computer Vision mengenali gambar (/api/sortir)
 *  - Asisten Rupa (/api/assistant)
 *  - Asisten Listing (/api/listing-assist)
 */

type ProviderName = 'groq' | 'gemini';

const globalForProviderCursor = globalThis as typeof globalThis & { __rupaProviderCursor?: number };

export function hasAnyTextLlmKey(): boolean {
  return getGroqKeys().length > 0 || getGeminiKeys().length > 0;
}

function isProviderHealthy(p: ProviderName): boolean {
  return p === 'groq' ? groq.hasHealthyKey() : gemini.hasHealthyKey();
}

function prioritizeHealthyProviders(order: ProviderName[]): ProviderName[] {
  if (order.length <= 1) return order;
  const healthy = order.filter(isProviderHealthy);
  const cooling = order.filter((p) => !isProviderHealthy(p));
  return [...healthy, ...cooling];
}

function resolveRoundRobinOrder(): ProviderName[] {
  const groqCount = getGroqKeys().length;
  const geminiCount = getGeminiKeys().length;
  const available: ProviderName[] = [];
  if (groqCount > 0) available.push('groq');
  if (geminiCount > 0) available.push('gemini');
  if (available.length <= 1) return available;

  const idx = (globalForProviderCursor.__rupaProviderCursor ?? 0) % 2;
  globalForProviderCursor.__rupaProviderCursor = idx + 1;
  return prioritizeHealthyProviders(idx === 0 ? ['groq', 'gemini'] : ['gemini', 'groq']);
}

function resolveProviderOrder(preferRoundRobin = false): ProviderName[] {
  const groqCount = getGroqKeys().length;
  const geminiCount = getGeminiKeys().length;
  const available: ProviderName[] = [];
  if (groqCount > 0) available.push('groq');
  if (geminiCount > 0) available.push('gemini');
  if (available.length <= 1) return available;

  const explicit = (process.env.TEXT_PROVIDER_ORDER || '').trim().toLowerCase();
  if (!preferRoundRobin) {
    if (explicit === 'gemini' || explicit.startsWith('gemini,')) return prioritizeHealthyProviders(['gemini', 'groq']);
    if (explicit === 'groq' || explicit.startsWith('groq,')) return prioritizeHealthyProviders(['groq', 'gemini']);
  } else if (explicit === 'gemini-only') {
    return ['gemini'];
  } else if (explicit === 'groq-only') {
    return ['groq'];
  }

  return resolveRoundRobinOrder();
}

function resolveGroqFirstOrder(): ProviderName[] {
  const base: ProviderName[] = [];
  if (getGroqKeys().length > 0) base.push('groq');
  if (getGeminiKeys().length > 0) base.push('gemini');
  return prioritizeHealthyProviders(base);
}

const MIN_PROVIDER_BUDGET_MS = 1_500;

function computeProviderAttemptTimeout(deadline: number, index: number, providers: ProviderName[]): number {
  const remaining = deadline - Date.now();
  if (index > 0 && remaining < MIN_PROVIDER_BUDGET_MS) return 0;
  const hasBackup = index + 1 < providers.length;
  if (!hasBackup || remaining <= MIN_PROVIDER_BUDGET_MS * 2) return Math.max(MIN_PROVIDER_BUDGET_MS, remaining);
  const reserve = isProviderHealthy(providers[index + 1]) ? 2_200 : 1_500;
  return Math.max(MIN_PROVIDER_BUDGET_MS, Math.min(remaining - reserve, Math.floor(remaining * 0.6)));
}

export function getTextRouterKeyStatus(): { groq: KeyPoolStatus; gemini: KeyPoolStatus } {
  return {
    groq: groq.getPoolStatus(),
    gemini: gemini.getPoolStatus(),
  };
}

export function isRotatedAuthError(err: unknown): boolean {
  if (err instanceof GroqError) {
    return err.status === 401 || err.status === 403 || isAuthErrorMessage(err.detail);
  }
  if (err instanceof GeminiClientError) {
    return err.status === 401 || err.status === 403 || isAuthErrorMessage(err.detail);
  }
  return false;
}

async function runAcrossProviders(
  providers: ProviderName[],
  messages: GroqMessage[],
  opts: ChatOptions,
  defaultTotalTimeoutMs = 9_000,
): Promise<{ text: string; provider: 'Groq' | 'Gemini'; model: string }> {
  if (!providers.length) {
    throw new GroqError('config');
  }
  const deadline = Date.now() + (opts.timeoutMs ?? defaultTotalTimeoutMs);
  let lastError: unknown;

  for (let i = 0; i < providers.length; i++) {
    const attemptTimeout = computeProviderAttemptTimeout(deadline, i, providers);
    if (attemptTimeout <= 0) break;
    const provider = providers[i];
    const attemptOpts: ChatOptions = { ...opts, timeoutMs: attemptTimeout };
    try {
      return provider === 'groq'
        ? await groq.chatWithMeta(messages, attemptOpts)
        : await gemini.chatWithMeta(messages, attemptOpts);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError;
}

export async function rotatedTextChat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
  const out = await runAcrossProviders(resolveProviderOrder(false), messages, opts);
  return out.text;
}

/**
 * Router khusus AI Assistant: rotasi bergantian (round-robin) antar-key Groq & Gemini
 * plus failover otomatis lintas provider jika key terkena 429/kuota/auth/timeout dalam satu batas waktu.
 */
export async function assistantRotatedTextChat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
  const out = await runAcrossProviders(resolveProviderOrder(true), messages, opts);
  return out.text;
}

/**
 * Sesuai listing.py terbaru: Groq menjadi provider utama dan Gemini cadangan otomatis
 * (otomatis mendahulukan Gemini sementara jika seluruh key Groq sedang cooldown karena token habis).
 */
export async function groqFirstTextChatWithMeta(
  messages: GroqMessage[],
  opts: ChatOptions = {},
): Promise<{ text: string; provider: 'Groq' | 'Gemini'; model: string }> {
  return runAcrossProviders(resolveGroqFirstOrder(), messages, opts, 10_000);
}

/**
 * Sesuai sortir.py terbaru: Groq Vision menjadi provider utama dan Gemini Vision cadangan otomatis
 * (otomatis mendahulukan Gemini sementara jika seluruh key Groq sedang cooldown karena token habis).
 */
export async function rotatedVision(
  imageDataUrl: string,
  prompt: string,
  opts: ChatOptions = {},
): Promise<{ text: string; provider: 'Groq' | 'Gemini'; model: string }> {
  const providers = resolveGroqFirstOrder();
  if (!providers.length) throw new GroqError('config');

  const deadline = Date.now() + (opts.timeoutMs ?? 12_000);
  let lastError: unknown;
  for (let i = 0; i < providers.length; i++) {
    const attemptTimeout = computeProviderAttemptTimeout(deadline, i, providers);
    if (attemptTimeout <= 0) break;
    const provider = providers[i];
    const attemptOpts: ChatOptions = { ...opts, timeoutMs: attemptTimeout };
    try {
      return provider === 'groq'
        ? await groq.vision(imageDataUrl, prompt, attemptOpts)
        : await gemini.vision(imageDataUrl, prompt, attemptOpts);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError;
}
