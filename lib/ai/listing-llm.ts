import { z } from 'zod';
import { SELL_CATEGORIES } from '@/lib/data';
import type { ChatOptions, GroqMessage } from '@/lib/clients/groq';
import { claimsFlags, generateDescription, generateKeywords, suggestTitles } from './listing-assist';
import { safetyWarnings } from './safety';
import { extractJsonObject } from './sortir-schema';
import type { TitleSuggestion } from '@/types/ai';

export const ListingAssistRequestSchema = z.discriminatedUnion('task', [
  z.object({
    task: z.literal('titles'),
    draft: z.string().min(3).max(800),
    matOrigin: z.string().max(300).optional().default(''),
    tags: z.array(z.string().max(40)).max(12).optional().default([]),
  }),
  z.object({
    task: z.literal('description'),
    title: z.string().max(120).optional().default(''),
    draft: z.string().max(800).optional().default(''),
    matOrigin: z.string().max(300).optional().default(''),
    process: z.string().max(600).optional().default(''),
    cond: z.string().max(60).optional().default(''),
    dims: z.string().max(120).optional().default(''),
  }),
  z.object({
    task: z.literal('keywords'),
    title: z.string().max(120).optional().default(''),
    draft: z.string().max(800).optional().default(''),
    matOrigin: z.string().max(300).optional().default(''),
  }),
]);

export type ListingAssistRequest = z.infer<typeof ListingAssistRequestSchema>;

const TitlesOutSchema = z.object({
  titles: z.array(z.string().min(3).max(70)).min(1).max(5).optional(),
  title: z.string().min(3).max(70).optional(),
  category: z.string().max(60).optional().default(''),
  material_tags: z.array(z.string().max(36)).max(8).optional().default([]),
});

const DescriptionOutSchema = z.object({
  description: z.string().min(10).max(1200),
});

const KeywordsOutSchema = z.object({
  keywords: z.array(z.string().min(2).max(40)).min(1).max(10),
});

export interface ListingDeps {
  chat: (messages: GroqMessage[], opts?: ChatOptions) => Promise<string>;
}

function sanitizeTextAgainstClaims(text: string): string {
  const warnings = [...claimsFlags(text).map((f) => f.phrase), ...safetyWarnings(text)];
  if (!warnings.length) return text;
  return text
    .replace(/100\s*%\s*ramah lingkungan/gi, 'dibuat dari material daur ulang')
    .replace(/\bzero waste\b/gi, 'memanfaatkan bahan sisa')
    .replace(/\bbebas (bahan )?kimia\b/gi, 'dibuat secara manual')
    .replace(/\bbebas racun\b/gi, 'untuk penggunaan wajar')
    .replace(/\banti ?bakteri\b/gi, '')
    .replace(/\baman untuk semua orang\b/gi, 'periksa kecocokan penggunaan sebelum dipakai')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeSellCategory(raw: string, fallbackCat: string): string {
  const lower = (raw || '').trim().toLowerCase();
  const exact = SELL_CATEGORIES.find((c) => c.toLowerCase() === lower);
  if (exact) return exact;
  const partial = SELL_CATEGORIES.find((c) => lower && (c.toLowerCase().includes(lower) || lower.includes(c.toLowerCase().split(' ')[0])));
  return partial || fallbackCat;
}

export async function runListingAssistWithLlm(
  req: ListingAssistRequest,
  deps: ListingDeps,
): Promise<
  | { task: 'titles'; data: TitleSuggestion; path: 'llm' | 'fallback' }
  | { task: 'description'; description: string; path: 'llm' | 'fallback' }
  | { task: 'keywords'; keywords: string[]; path: 'llm' | 'fallback' }
> {
  if (req.task === 'titles') {
    const fb = suggestTitles(req.draft, req.matOrigin, req.tags);
    const prompt = `Anda adalah AI Listing untuk marketplace RUPA.
Buat draf saran judul, kategori, dan tag material yang jujur dan tidak mengarang fakta.
Hindari klaim absolut seperti "100% ramah lingkungan", "zero waste", "bebas racun", "antibakteri", atau "aman untuk semua orang".
Jangan membuat referensi harga.

Cerita produk penjual: ${req.draft}
Material asal: ${req.matOrigin || 'Belum diisi'}
Tag yang sudah ada: ${req.tags.join(', ') || 'Belum ada'}

Pilihan kategori valid (pilih tepat satu): ${SELL_CATEGORIES.join(', ')}

Kembalikan JSON valid:
{
  "titles": ["judul ringkas 1 (maks 70 karakter)", "judul 2", "judul 3"],
  "category": "salah satu kategori valid di atas",
  "material_tags": ["tag 1", "tag 2", "tag 3"]
}
Gunakan Bahasa Indonesia sederhana dan informatif.`;

    try {
      const text = await deps.chat([{ role: 'user', content: prompt }], { json: true, temperature: 0.3, maxTokens: 450 });
      const parsed = TitlesOutSchema.safeParse(extractJsonObject(text));
      if (!parsed.success) return { task: 'titles', data: fb, path: 'fallback' };
      const rawTitles = parsed.data.titles || (parsed.data.title ? [parsed.data.title] : fb.titles);
      const titles = rawTitles.map((t) => sanitizeTextAgainstClaims(t).slice(0, 70)).filter(Boolean);
      const existing = new Set(req.tags.map((x) => x.toLowerCase()));
      const tags = (parsed.data.material_tags || fb.tags)
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t && !existing.has(t))
        .slice(0, 5);
      return {
        task: 'titles',
        data: {
          titles: titles.length ? titles : fb.titles,
          recCat: normalizeSellCategory(parsed.data.category, fb.recCat),
          tags: tags.length ? tags : fb.tags,
        },
        path: 'llm',
      };
    } catch {
      return { task: 'titles', data: fb, path: 'fallback' };
    }
  }

  if (req.task === 'description') {
    const fb = generateDescription({
      title: req.title,
      matOrigin: req.matOrigin,
      process: req.process,
      cond: req.cond,
      dims: req.dims,
    });
    const prompt = `Anda adalah AI Listing pada marketplace RUPA.
Buat draf deskripsi produk berbahasa Indonesia yang jelas dan jujur berdasarkan data penjual berikut:
Judul: ${req.title || 'Belum diisi'}
Cerita/draft: ${req.draft || 'Belum diisi'}
Material asal: ${req.matOrigin || 'Belum diisi'}
Kondisi: ${req.cond || 'Belum dipilih'}
Proses pembuatan: ${req.process || 'Belum diisi'}
Ukuran: ${req.dims || 'Belum diisi'}

Aturan:
1. Gunakan Bahasa Indonesia yang jelas dan singkat (2–4 kalimat).
2. Jangan mengarang kondisi, ukuran, atau karakteristik yang tidak diberikan penjual.
3. Jangan menambahkan klaim lingkungan mutlak tanpa bukti ("100% ramah lingkungan", "zero waste", "bebas racun", "antibakteri", "organik").
4. Jangan menuliskan referensi harga.

Kembalikan JSON valid:
{
  "description": "teks deskripsi produk"
}`;

    try {
      const text = await deps.chat([{ role: 'user', content: prompt }], { json: true, temperature: 0.3, maxTokens: 500 });
      const parsed = DescriptionOutSchema.safeParse(extractJsonObject(text));
      if (!parsed.success) return { task: 'description', description: fb, path: 'fallback' };
      const cleaned = sanitizeTextAgainstClaims(parsed.data.description);
      return { task: 'description', description: cleaned || fb, path: 'llm' };
    } catch {
      return { task: 'description', description: fb, path: 'fallback' };
    }
  }

  const fbKw = generateKeywords({ title: req.title, matOrigin: req.matOrigin, draft: req.draft });
  const prompt = `Anda adalah AI Listing untuk marketplace RUPA.
Buat 5–8 kata kunci pencarian pendek dalam Bahasa Indonesia untuk membantu pembeli menemukan produk ini:
Judul: ${req.title || 'Belum diisi'}
Material asal: ${req.matOrigin || 'Belum diisi'}
Cerita produk: ${req.draft || 'Belum diisi'}

Kembalikan JSON valid:
{
  "keywords": ["kata kunci 1", "kata kunci 2"]
}`;

  try {
    const text = await deps.chat([{ role: 'user', content: prompt }], { json: true, temperature: 0.2, maxTokens: 300 });
    const parsed = KeywordsOutSchema.safeParse(extractJsonObject(text));
    if (!parsed.success) return { task: 'keywords', keywords: fbKw, path: 'fallback' };
    const keywords = Array.from(new Set(parsed.data.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))).slice(0, 8);
    return { task: 'keywords', keywords: keywords.length ? keywords : fbKw, path: 'llm' };
  } catch {
    return { task: 'keywords', keywords: fbKw, path: 'fallback' };
  }
}
