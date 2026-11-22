import 'server-only';
import { GoogleGenAI } from '@google/genai';
import type { ChatOptions, GroqMessage } from './groq';

/**
 * Klien Gemini multimodal server-side (`@google/genai`).
 * Memakai `gemini-4-hydrogen` untuk analisis gambar & teks terstruktur tanpa membocorkan kunci ke klien.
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

function createClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiClientError('config');
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseImageDataUrl(imageDataUrlOrBase64: string): { mimeType: string; data: string } {
  const match = imageDataUrlOrBase64.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (match) {
    return {
      mimeType: match[1] || 'image/jpeg',
      data: match[2],
    };
  }
  return {
    mimeType: 'image/jpeg',
    data: imageDataUrlOrBase64,
  };
}

function extractStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const e = err as { status?: unknown; code?: unknown };
    if (typeof e.status === 'number') return e.status;
    if (typeof e.code === 'number') return e.code;
  }
  return undefined;
}

export const gemini = {
  async chat(messages: GroqMessage[], opts: ChatOptions = {}): Promise<string> {
    const ai = createClient();
    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => (m.role === 'assistant' ? `Asisten: ${m.content}` : m.content))
      .join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: opts.model || process.env.GEMINI_TEXT_MODEL || DEFAULT_GEMINI_MODEL,
        contents: contents || 'Halo',
        config: {
          ...(systemParts ? { systemInstruction: systemParts } : {}),
          ...(opts.json ? { responseMimeType: 'application/json' } : {}),
        },
      });
      const text = response.text?.trim();
      if (!text) throw new GeminiClientError('format');
      return text;
    } catch (err) {
      if (err instanceof GeminiClientError) throw err;
      throw new GeminiClientError('http', extractStatus(err));
    }
  },

  async vision(imageDataUrlOrBase64: string, prompt: string, opts: ChatOptions = {}): Promise<string> {
    const ai = createClient();
    const { mimeType, data } = parseImageDataUrl(imageDataUrlOrBase64);
    const model = opts.model || process.env.GEMINI_VISION_MODEL || DEFAULT_GEMINI_MODEL;

    try {
      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data,
              },
            },
            {
              text: prompt,
            },
          ],
        },
        config: {
          responseMimeType: opts.json === false ? undefined : 'application/json',
        },
      });
      const text = response.text?.trim();
      if (!text) throw new GeminiClientError('format');
      return text;
    } catch (err) {
      if (err instanceof GeminiClientError) throw err;
      throw new GeminiClientError('http', extractStatus(err));
    }
  },
};
