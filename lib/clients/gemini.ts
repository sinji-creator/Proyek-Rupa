import 'server-only';
import { GoogleGenAI } from '@google/genai';
import {
  classifyHttpStatusForRotation,
  collectKeysFromEnv,
  executeWithKeyRotation,
  RotatingKeyPool,
} from '@/lib/ai/key-rotation';
import type { ChatOptions, GroqMessage } from './groq';

/**
 * Klien Gemini Text server-side (`@google/genai`) dengan rotasi API Key otomatis (Round-Robin + Cooldown).
 * Memakai `gemini-4-hydrogen` untuk saran teks pengolahan barang, assistant, dan listing.
 * Pengenalan gambar tidak memakai Gemini Vision, melainkan Computer Vision jurnal internasional.
 */
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export class GeminiClientError extends Error {
  constructor(
    public readonly kind: 'config' | 'http' | 'format',
    public readonly status?: number,
  ) {
    super('gemini_' + kind + (status ? '_' + status : ''));
    this.name = 'GeminiClientError';
  }
}

const globalForGeminiPool = globalThis as typeof globalThis & { __rupaGeminiKeyPool?: RotatingKeyPool };
const geminiPool = (globalForGeminiPool.__rupaGeminiKeyPool ??= new RotatingKeyPool(60_000));

function createClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const e = err as { status?: unknown; code?: unknown; message?: unknown };
    if (typeof e.status === 'number') return e.status;
    if (typeof e.code === 'number') return e.code;
    const msg = typeof e.message === 'string' ? e.message : '';
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) return 429;
    if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
    if (/401|UNAUTHENTICATED|API_KEY_INVALID/i.test(msg)) return 401;
  }
  return undefined;
}

export function getGeminiKeys(): string[] {
  return collectKeysFromEnv(process.env, 'GEMINI');
}

function parseImageDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec((dataUrl || '').trim());
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

export const gemini = {
  hasKeys(): boolean {
    return getGeminiKeys().length > 0;
  },

  async chatWithMeta(messages: GroqMessage[], opts: ChatOptions = {}): Promise<{ text: string; provider: 'Gemini'; model: string }> {
    const keys = getGeminiKeys();
    if (!keys.length) throw new GeminiClientError('config');

    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => (m.role === 'assistant' ? `Asisten: ${m.content}` : m.content))
      .join('\n\n');
    const model = opts.model || process.env.GEMINI_TEXT_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

    const text = await executeWithKeyRotation(
      keys,
      geminiPool,
      async (apiKey) => {
        const ai = createClient(apiKey);
        try {
          const response = await ai.models.generateContent({
            model,
            contents: contents || 'Halo',
            config: {
              ...(systemParts ? { systemInstruction: systemParts } : {}),
              ...(opts.json ? { responseMimeType: 'application/json' } : {}),
            },
          });
          const out = response.text?.trim();
          if (!out) throw new GeminiClientError('format');
          return out;
        } catch (err) {
          if (err instanceof GeminiClientError) throw err;
          throw new GeminiClientError('http', extractStatus(err));
        }
      },
      (err) => {
        if (err instanceof GeminiClientError && err.kind === 'http') {
          return classifyHttpStatusForRotation(err.status);
        }
        return { rotate: true, cooldownMs: 15_000, reason: 'transient' };
      },
    );
    return { text, provider: 'Gemini', model };
  },

  async chat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
    const out = await this.chatWithMeta(messages, opts);
    return out.text;
  },

  async vision(
    imageDataUrl: string,
    prompt: string,
    opts: ChatOptions = {},
  ): Promise<{ text: string; provider: 'Gemini'; model: string }> {
    const keys = getGeminiKeys();
    if (!keys.length) throw new GeminiClientError('config');
    const parsedImg = parseImageDataUrl(imageDataUrl);
    if (!parsedImg) throw new GeminiClientError('format');

    const model = opts.model || process.env.GEMINI_VISION_MODEL?.trim() || process.env.GEMINI_TEXT_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

    const text = await executeWithKeyRotation(
      keys,
      geminiPool,
      async (apiKey) => {
        const ai = createClient(apiKey);
        try {
          const response = await ai.models.generateContent({
            model,
            contents: {
              parts: [
                { inlineData: { mimeType: parsedImg.mimeType, data: parsedImg.data } },
                { text: prompt },
              ],
            },
            config: {
              responseMimeType: 'application/json',
            },
          });
          const out = response.text?.trim();
          if (!out) throw new GeminiClientError('format');
          return out;
        } catch (err) {
          if (err instanceof GeminiClientError) throw err;
          throw new GeminiClientError('http', extractStatus(err));
        }
      },
      (err) => {
        if (err instanceof GeminiClientError && err.kind === 'http') {
          return classifyHttpStatusForRotation(err.status);
        }
        return { rotate: true, cooldownMs: 15_000, reason: 'transient' };
      },
    );
    return { text, provider: 'Gemini', model };
  },
};
