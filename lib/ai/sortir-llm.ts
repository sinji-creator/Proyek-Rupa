import type { ChatOptions, GroqMessage } from '@/lib/clients/groq';
import {
  buildScenarioFromLlm,
  extractJsonObject,
  SortirLlmRawSchema,
  type SortirLlmRaw,
  type SortirRequest,
} from './sortir-schema';
import type { SortirOutcome } from '@/types/ai';

export type SortirPath = 'llm' | 'fallback';

export interface SortirAnalyzeResult {
  outcome: SortirOutcome;
  path: SortirPath;
  reason?: string;
}

export interface SortirDeps {
  vision: (imageDataUrl: string, prompt: string, opts?: ChatOptions) => Promise<string>;
  chat: (messages: GroqMessage[], opts?: ChatOptions) => Promise<string>;
}

/** Prompt AI Sortir Barang — diadaptasi langsung dari `sortir.py` dan `ai_features.py`. */
export const SORTIR_PROMPT = `Anda adalah AI Sortir Barang untuk RUPA.
Periksa foto dengan teliti: amati kilau permukaan, ketebalan dinding, garis patahan/retakan (misalnya pecahan kaca bening vs plastik tipis/akrilik), tekstur serat kain, serat kayu, karat/pantulan logam, dan kondisi keausan.
Perkirakan material hanya dari bukti yang terlihat pada foto atau deskripsi pengguna.
Jangan mengarang komposisi kimia, jenis polimer, persentase serat, atau keamanan barang.
Jangan keluarkan angka confidence atau persentase keyakinan.
Jika bukti tidak cukup untuk menentukan material, gunakan material_category = "unknown".
Jika foto berupa tangkapan layar aplikasi, dokumen, meme, teks saja, atau bukan barang fisik nyata, isi supported = false.

Kategori material yang diizinkan (pilih tepat satu):
Tekstil, Plastik, Kertas, Kaca, Logam, Kayu, Karet, Lainnya / Campuran, unknown

Keluarkan JSON valid dengan struktur persis berikut:
{
  "supported": true,
  "item_name": "nama barang singkat dalam bahasa Indonesia (mis. gelas kaca pecah, botol plastik, celana denim)",
  "material_category": "salah satu kategori di atas",
  "composition_estimate": "perkiraan singkat atau ketidakpastiannya",
  "visible_conditions": ["kondisi terlihat 1", "kondisi terlihat 2"],
  "limitations": ["batasan analisis dari foto/deskripsi"],
  "recommended_action": "saran langkah awal yang aman dan realistis",
  "upcycle_ideas": [
    {"title": "ide 1", "description": "penjelasan singkat cara pemanfaatan"},
    {"title": "ide 2", "description": "penjelasan singkat cara pemanfaatan"},
    {"title": "ide 3", "description": "penjelasan singkat cara pemanfaatan"}
  ],
  "marketplace_search_terms": ["kata kunci 1", "kata kunci 2"]
}

Aturan:
- Gunakan Bahasa Indonesia sederhana dan jujur.
- Jika terlihat pecahan tajam, retak, atau barang rusak, sebutkan kondisi tersebut di visible_conditions dan utamakan langkah aman di recommended_action.
- Berikan tepat tiga ide upcycle atau pengolahan ulang yang realistis untuk kondisi barang tersebut.
- Pisahkan fakta yang terlihat dari perkiraan, dan jangan menganggap barang aman tanpa pemeriksaan langsung.`;

const FALLBACK_RULES: { re: RegExp; material: string; label: string; action: string }[] = [
  {
    re: /\b(kaca|beling|cermin|botol kaca|toples kaca|gelas kaca)\b/i,
    material: 'Kaca',
    label: 'wadah atau barang kaca',
    action: 'Periksa retakan atau tepi tajam terlebih dahulu; bersihkan untuk dipakai ulang atau setor ke bank sampah kaca.',
  },
  {
    re: /\b(jeans|denim|jins|kain|katun|kaos|kemeja|jaket|baju|celana|perca|handuk|tekstil)\b/i,
    material: 'Tekstil',
    label: 'pakaian atau kain bekas',
    action: 'Jika masih kuat dan bersih, jahit ulang menjadi tas/pouch atau tawarkan ke kreator tekstil.',
  },
  {
    re: /\b(botol|plastik|galon|tutup botol|wadah plastik|ember|sedotan|jerigen|kresek|hdpe|pet)\b/i,
    material: 'Plastik',
    label: 'wadah atau kemasan plastik',
    action: 'Lepas label, cuci bersih, lalu setor ke bank sampah atau pisahkan tutup HDPE untuk kreator.',
  },
  {
    re: /\b(kursi|meja|kayu|lemari|palet|rak|papan|jati|triplek|bambu|rotan)\b/i,
    material: 'Kayu',
    label: 'barang atau furnitur kayu',
    action: 'Periksa kekuatan sambungan dan retakan terlebih dahulu sebelum diperbaiki atau diambil kayunya.',
  },
  {
    re: /\b(kertas|kardus|karton|koran|majalah|buku bekas|kotak paket)\b/i,
    material: 'Kertas',
    label: 'kertas atau kardus bekas',
    action: 'Pastikan kering dan bebas minyak, lalu pakai ulang untuk packing atau setor ke daur ulang kertas.',
  },
  {
    re: /\b(kaleng|logam|besi|aluminium|seng|baja|kaleng cat|kaleng biskuit|panci)\b/i,
    material: 'Logam',
    label: 'wadah atau barang logam',
    action: 'Hati-hati tepi tajam; bersihkan kaleng yang aman untuk dijadikan pot atau salurkan ke kreator/bank sampah logam.',
  },
  {
    re: /\b(karet|ban|ban dalam|selang|sandal karet|sol karet)\b/i,
    material: 'Karet',
    label: 'bahan karet bekas',
    action: 'Cuci bersih dan keringkan; bahan karet yang masih elastis bisa diolah menjadi tali atau disalurkan ke kreator karet.',
  },
];

export function fallbackSortirAnalysis(description: string): SortirOutcome {
  const trimmed = (description || '').trim();
  const matched = FALLBACK_RULES.find((r) => r.re.test(trimmed));
  if (!matched) {
    return { status: 'done', scen: null, customScenario: null, low: true };
  }
  const raw: SortirLlmRaw = {
    supported: true,
    item_name: matched.label,
    material_category: matched.material,
    composition_estimate: `Perkiraan berdasarkan deskripsi pengguna (${matched.material}); komposisi pasti perlu dicek langsung.`,
    visible_conditions: [trimmed.slice(0, 140)],
    limitations: ['Analisis hanya didasarkan pada deskripsi teks singkat (model AI server belum aktif).'],
    recommended_action: matched.action,
    upcycle_ideas: [],
    marketplace_search_terms: [matched.material.toLowerCase(), 'upcycle'],
  };
  const built = buildScenarioFromLlm(raw, trimmed, 'fallback');
  if (built.low || !built.scenario) {
    return { status: 'done', scen: null, customScenario: null, low: true };
  }
  return { status: 'done', scen: null, customScenario: built.scenario, low: false };
}

export async function analyzeSortirWithLlm(req: SortirRequest, deps: SortirDeps): Promise<SortirAnalyzeResult> {
  const note = (req.description || '').trim();
  let rawText: string;

  if (req.imageDataUrl) {
    const prompt = `${SORTIR_PROMPT}\nKeterangan tambahan pengguna: ${note || 'Tidak ada.'}`;
    rawText = await deps.vision(req.imageDataUrl, prompt, { json: true, temperature: 0.2, maxTokens: 900 });
  } else {
    const prompt = `${SORTIR_PROMPT}\nDeskripsi pengguna: ${note}`;
    rawText = await deps.chat([{ role: 'user', content: prompt }], { json: true, temperature: 0.2, maxTokens: 900 });
  }

  const json = extractJsonObject(rawText);
  if (json === undefined) {
    return { outcome: note ? fallbackSortirAnalysis(note) : { status: 'error', errMsg: 'Respons AI tidak berbentuk JSON yang valid.' }, path: 'fallback', reason: 'invalid_json' };
  }

  const parsed = SortirLlmRawSchema.safeParse(json);
  if (!parsed.success) {
    return { outcome: note ? fallbackSortirAnalysis(note) : { status: 'error', errMsg: 'Format hasil AI tidak lengkap.' }, path: 'fallback', reason: 'invalid_schema' };
  }

  if (parsed.data.supported === false) {
    return { outcome: { status: 'unsupported' }, path: 'llm' };
  }

  const built = buildScenarioFromLlm(parsed.data, note, 'llm');
  if (built.low || !built.scenario) {
    return {
      outcome: { status: 'done', scen: null, customScenario: null, low: true },
      path: 'llm',
    };
  }

  return {
    outcome: { status: 'done', scen: null, customScenario: built.scenario, low: false },
    path: 'llm',
  };
}
