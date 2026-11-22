import 'server-only';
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

function resolveProviderOrder(): ProviderName[] {
  const groqCount = getGroqKeys().length;
  const geminiCount = getGeminiKeys().length;
  const available: ProviderName[] = [];
  if (groqCount > 0) available.push('groq');
  if (geminiCount > 0) available.push('gemini');
  if (available.length <= 1) return available;

  const explicit = (process.env.TEXT_PROVIDER_ORDER || '').trim().toLowerCase();
  if (explicit.startsWith('gemini')) return ['gemini', 'groq'];
  if (explicit.startsWith('groq')) return ['groq', 'gemini'];

  // Mode default: rotasi bergantian (round-robin) antara Groq dan Gemini agar pemakaian token seimbang.
  const idx = (globalForProviderCursor.__rupaProviderCursor ?? 0) % 2;
  globalForProviderCursor.__rupaProviderCursor = idx + 1;
  return idx === 0 ? ['groq', 'gemini'] : ['gemini', 'groq'];
}

export function isRotatedAuthError(err: unknown): boolean {
  if (err instanceof GroqError) return err.status === 401 || err.status === 403;
  if (err instanceof GeminiClientError) return err.status === 401 || err.status === 403;
  return false;
}

export async function rotatedTextChat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
  const providers = resolveProviderOrder();
  if (!providers.length) {
    throw new GroqError('config');
  }

  let lastError: unknown;
  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    try {
      return provider === 'groq' ? await groq.chat(messages, opts) : await gemini.chat(messages, opts);
    } catch (err) {
      lastError = err;
      // Langsung failover ke provider berikutnya (beserta seluruh pool key-nya) kalau provider ini gagal/habis kuota.
    }
  }

  throw lastError;
}
