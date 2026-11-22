import 'server-only';
import { z } from 'zod';

/**
 * Client Groq (API kompatibel OpenAI). Hanya boleh dipanggil di server (route handler),
 * karena GROQ_API_KEY rahasia — `server-only` membuat build gagal kalau modul ini terimpor ke klien.
 *
 * Dipakai oleh:
 *  - assistant (app/api/assistant) → chat(messages, opts)
 *  - listing-assist                → chat(messages, opts) (belum disambung)
 *  - sortir.service                → vision(image, prompt) (STUB)
 */
export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type GroqContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface GroqMultimodalMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | GroqContentPart[];
}

export interface ChatOptions {
  /** Minta keluaran JSON (`response_format: json_object`); prompt wajib menyebut kata "JSON". */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  /** Batas waktu total termasuk satu kali coba ulang. */
  timeoutMs?: number;
  /** Model override (opsional). */
  model?: string;
}

export type GroqErrorKind = 'config' | 'http' | 'timeout' | 'network' | 'format';

/** Galat Groq tanpa isi respons, supaya aman dicatat di log server. */
export class GroqError extends Error {
  constructor(public readonly kind: GroqErrorKind, public readonly status?: number, public readonly retryAfterMs?: number) {
    super('groq_' + kind + (status ? '_' + status : ''));
    this.name = 'GroqError';
  }
}

const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const getBaseUrl = () => (process.env.OPENAI_COMPATIBLE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
const getChatUrl = () => getBaseUrl() + '/chat/completions';
const isGroqEndpoint = () => getBaseUrl().includes('api.groq.com');

// llama-3.3-70b-versatile dimatikan Groq 16 Agustus 2026; ini pengganti yang direkomendasikan.
const DEFAULT_CHAT_MODEL = 'openai/gpt-oss-120b';
// Model vision akurasi tertinggi di Groq (128 experts MoE), dengan Scout sebagai cadangan cepat.
const DEFAULT_VISION_MODEL = 'meta-llama/llama-4-maverick-17b-128e-instruct';
const FALLBACK_VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';

const LEGACY_OR_LOW_TIER_GROQ_VISION = new Set([
  'qwen/qwen2.5-vl-7b-instruct',
  'llama-3.2-11b-vision-preview',
  'llama-3.2-90b-vision-preview',
  'meta-llama/llama-4-scout-17b-16e-instruct',
]);

function resolveChatModel(): string {
  const explicit = process.env.GROQ_CHAT_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.TEXT_MODEL?.trim();
  if (!legacy) return DEFAULT_CHAT_MODEL;
  if (isGroqEndpoint() && legacy === 'llama-3.3-70b-versatile') return DEFAULT_CHAT_MODEL;
  return legacy;
}

function resolveVisionModel(): string {
  const explicit = process.env.GROQ_VISION_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.VISION_MODEL?.trim();
  if (!legacy) return DEFAULT_VISION_MODEL;
  if (isGroqEndpoint() && LEGACY_OR_LOW_TIER_GROQ_VISION.has(legacy.toLowerCase())) {
    return DEFAULT_VISION_MODEL;
  }
  return legacy;
}

export const GROQ_TIMEOUT_MS = 9_000;
export const GROQ_VISION_TIMEOUT_MS = 20_000;
const getConfiguredTimeoutMs = (fallbackMs: number, minMs = 0) => {
  const raw = Number(process.env.REQUEST_TIMEOUT);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(minMs, Math.min(30_000, Math.round(raw * 1_000)));
  }
  return fallbackMs;
};
const DEFAULT_MAX_TOKENS = 512;
/**
 * Model gpt-oss bernalar dulu sebelum menjawab. Upaya nalar dibuat rendah supaya cepat, dan
 * token nalar diberi ruang tambahan supaya tidak menghabiskan `maxTokens` milik jawaban.
 */
const REASONING_TOKEN_HEADROOM = 512;
const isReasoningModel = (model: string) => model.startsWith('openai/gpt-oss');
const DEFAULT_TEMPERATURE = 0.3;
const RETRY_DELAY_MS = 400;
/** Coba ulang hanya kalau sisa waktu masih cukup untuk satu panggilan yang berguna. */
const MIN_RETRY_BUDGET_MS = 2_500;
/** `retry-after` lebih lama dari ini → langsung fallback, daripada pengguna menunggu lama untuk hasil yang sama. */
const MAX_RETRY_WAIT_MS = 2_000;

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

const isTransient = (e: unknown): e is GroqError => e instanceof GroqError && e.kind === 'http' && (e.status === 429 || (e.status ?? 0) >= 500);
const isUnsupportedModelError = (e: unknown): e is GroqError =>
  e instanceof GroqError && e.kind === 'http' && (e.status === 400 || e.status === 404);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Header `retry-after` (detik, boleh pecahan) yang dikirim Groq bersama 429. */
function retryAfterMs(header: string | null): number | undefined {
  const sec = Number(header);
  return header && Number.isFinite(sec) && sec >= 0 ? sec * 1_000 : undefined;
}

async function requestOnce(
  key: string,
  messages: GroqMultimodalMessage[],
  opts: ChatOptions,
  timeoutMs: number,
  defaultModel: string,
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const model = opts.model || defaultModel;
  const reasoning = isReasoningModel(model);
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS;
  try {
    const res = await fetch(getChatUrl(), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
        max_tokens: reasoning ? maxTokens + REASONING_TOKEN_HEADROOM : maxTokens,
        ...(reasoning ? { reasoning_effort: 'low', include_reasoning: false } : {}),
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new GroqError('http', res.status, retryAfterMs(res.headers.get('retry-after')));
    const parsed = CompletionSchema.safeParse(await res.json());
    const content = parsed.success ? parsed.data.choices[0].message.content : null;
    if (!content) throw new GroqError('format');
    return content;
  } catch (e) {
    if (e instanceof GroqError) throw e;
    throw new GroqError(ctrl.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}

async function executeWithRetry(
  messages: GroqMultimodalMessage[],
  opts: ChatOptions,
  preferredModel: string,
  fallbackModels: string[],
  defaultTimeout: number,
  minTimeout = 0,
): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new GroqError('config');
  const timeoutMs = opts.timeoutMs ?? getConfiguredTimeoutMs(defaultTimeout, minTimeout);
  const deadline = Date.now() + timeoutMs;

  const tryChain = async (models: string[]): Promise<string> => {
    let lastError: unknown;
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      const remaining = deadline - Date.now();
      if (remaining < MIN_RETRY_BUDGET_MS && i > 0) break;
      try {
        return await requestOnce(key, messages, { ...opts, model: m }, Math.max(MIN_RETRY_BUDGET_MS, remaining), m);
      } catch (e) {
        lastError = e;
        // Jika model menolak `response_format: json_object` pada request multimodal (HTTP 400), coba lagi tanpa `response_format`.
        if (opts.json && e instanceof GroqError && e.kind === 'http' && e.status === 400) {
          const remNoJson = deadline - Date.now();
          if (remNoJson >= MIN_RETRY_BUDGET_MS) {
            try {
              return await requestOnce(key, messages, { ...opts, json: false, model: m }, remNoJson, m);
            } catch (e2) {
              lastError = e2;
            }
          }
        }
        if (isUnsupportedModelError(lastError) && i + 1 < models.length) {
          continue;
        }
        if (isTransient(lastError)) {
          const wait = Math.max(RETRY_DELAY_MS, (lastError as GroqError).retryAfterMs ?? 0);
          const remAfterWait = deadline - Date.now() - wait;
          if (wait <= MAX_RETRY_WAIT_MS && remAfterWait >= MIN_RETRY_BUDGET_MS) {
            await sleep(wait);
            try {
              return await requestOnce(key, messages, { ...opts, model: m }, remAfterWait, m);
            } catch (e3) {
              lastError = e3;
            }
          }
          if (i + 1 < models.length) continue;
        }
        throw lastError;
      }
    }
    throw lastError;
  };

  const uniqueModels = Array.from(new Set([preferredModel, ...fallbackModels].filter(Boolean)));
  return tryChain(uniqueModels);
}

export const groq = {
  /**
   * Satu chat completion → teks jawaban. 429/5xx dicoba ulang maksimal sekali dalam batas waktu
   * yang sama, setelah menunggu `retry-after` dari Groq (kalau ada).
   */
  async chat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
    const model = resolveChatModel();
    return executeWithRetry(messages, opts, model, [DEFAULT_CHAT_MODEL], GROQ_TIMEOUT_MS);
  },

  /**
   * Analisis gambar + prompt (Groq Vision / API kompatibel OpenAI).
   * Memakai model vision akurasi tertinggi (`llama-4-maverick-17b-128e-instruct`) dengan fallback otomatis ke Scout.
   */
  async vision(imageDataUrlOrBase64: string, prompt: string, opts: ChatOptions = {}): Promise<string> {
    const imageUrl = imageDataUrlOrBase64.startsWith('data:')
      ? imageDataUrlOrBase64
      : `data:image/jpeg;base64,${imageDataUrlOrBase64}`;
    const model = resolveVisionModel();
    const messages: GroqMultimodalMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageUrl } },
        ],
      },
    ];
    return executeWithRetry(
      messages,
      { json: true, temperature: 0.15, maxTokens: 1024, ...opts },
      model,
      [DEFAULT_VISION_MODEL, FALLBACK_VISION_MODEL],
      GROQ_VISION_TIMEOUT_MS,
      15_000,
    );
  },
};
