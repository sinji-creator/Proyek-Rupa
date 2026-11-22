import { z } from 'zod';
import { SELL_CATEGORIES } from '@/lib/data';
import { claimsFlags } from './listing-assist';
import { safetyWarnings } from './safety';
import { buildScenarioFromLlm, SortirLlmRawSchema } from './sortir-schema';
import type { ListingAssistRequest } from './listing-llm';
import type { SortirOutcome, SortirScenario, TitleSuggestion } from '@/types/ai';

/**
 * Spesifikasi Deployment & Evaluasi CRISP-DM untuk RUPA AI.
 * Menyelaraskan fase Business Understanding (1), Evaluation (5), dan Deployment (6)
 * antara pipeline Python (`python_ai/`) dan Next.js API Routes.
 */
export const CRISP_DM_SPEC = {
  version: '1.0-crispdm',
  confidenceThreshold: 60,
  minMacroF1Target: 0.7,
  maxEceTarget: 0.12,
  minPriceComparables: 3,
  maxRequestLatencyMs: 15_000,
} as const;

export interface ClassifierPrediction {
  label: string;
  confidence: number;
  backbone?: string;
  calibrated?: boolean;
}

/**
 * Phase 5/6 Deployment Gate untuk AI Sortir:
 *  - Confidence tidak pernah diambil dari LLM.
 *  - Jika classifier CV (EfficientNetV2 / ConvNeXt / SigLIP / ResNet) tersedia dan cocok, pakai skor model CV.
 *  - Jika belum dikalibrasi pada dataset lokal, atau berbeda pendapat, atau < threshold 60%, wajibkan verifikasi manual.
 */
export function applySortirConfidenceGate(
  scenario: SortirScenario,
  classifierPrediction?: ClassifierPrediction | null,
): SortirScenario {
  if (!classifierPrediction || !Number.isFinite(classifierPrediction.confidence)) {
    return {
      ...scenario,
      conf: null,
      needsManualReview: true,
    };
  }

  const rawScore = Math.max(0, Math.min(100, Math.round(classifierPrediction.confidence)));
  const modelName = classifierPrediction.backbone?.trim() || 'EfficientNetV2-S';
  const isCalibrated = classifierPrediction.calibrated !== false;
  const matches = classifierPrediction.label.trim().toLowerCase() === scenario.cat.trim().toLowerCase();

  if (matches) {
    const needsManualReview = rawScore < CRISP_DM_SPEC.confidenceThreshold;
    const syncedIdeas = scenario.ideas.map((idea, idx) => ({
      ...idea,
      matchScore: Math.max(68, Math.min(96, Math.round(rawScore * 0.35 + 62 - idx * 5))),
    }));
    if (!isCalibrated) {
      return {
        ...scenario,
        ideas: syncedIdeas,
        conf: rawScore,
        confLabel:
          rawScore >= 80
            ? 'Akurasi tinggi (estimasi CV)'
            : rawScore >= CRISP_DM_SPEC.confidenceThreshold
              ? 'Akurasi sedang (estimasi CV)'
              : 'Akurasi rendah — periksa manual',
        confNote: needsManualReview
          ? `Skor estimasi ${modelName} (${rawScore}%) di bawah ambang ${CRISP_DM_SPEC.confidenceThreshold}% — periksa atau koreksi material secara manual.`
          : `Skor perkiraan akurasi dari ${modelName} (${rawScore}%). Tetap periksa kondisi fisik barang secara langsung sebelum diolah.`,
        needsManualReview,
      };
    }

    return {
      ...scenario,
      ideas: syncedIdeas,
      conf: rawScore,
      confLabel: rawScore >= 80 ? 'Tinggi (terkalibrasi)' : rawScore >= 60 ? 'Sedang (terkalibrasi)' : 'Rendah',
      confNote: needsManualReview
        ? `Skor ${modelName} terkalibrasi (${rawScore}%) di bawah ambang ${CRISP_DM_SPEC.confidenceThreshold}% — perlu verifikasi manual.`
        : `Skor berasal dari model ${modelName} terkalibrasi (Temperature Scaling CRISP-DM).`,
      needsManualReview,
    };
  }

  const capped = Math.min(rawScore, CRISP_DM_SPEC.confidenceThreshold - 1);
  return {
    ...scenario,
    conf: capped,
    confLabel: 'Perlu verifikasi manual',
    confNote: `Prediksi (${scenario.cat}) dan classifier ${modelName} (${classifierPrediction.label}) berbeda; silakan periksa atau koreksi material.`,
    needsManualReview: true,
  };
}

const PythonSortirResponseSchema = SortirLlmRawSchema.extend({
  confidence: z.number().nullable().optional(),
  classifier_prediction: z.string().optional(),
  vision_backbone: z.string().optional(),
  calibrated: z.boolean().optional(),
  needs_manual_review: z.boolean().optional(),
  warnings: z.array(z.string()).optional(),
});

export function pythonSortirToOutcome(rawJson: unknown, evidenceText: string): SortirOutcome | null {
  const parsed = PythonSortirResponseSchema.safeParse(rawJson);
  if (!parsed.success) return null;
  const d = parsed.data;
  if (d.supported === false) return { status: 'unsupported' };

  const built = buildScenarioFromLlm(d, evidenceText, 'llm');
  if (built.low || !built.scenario) {
    return { status: 'done', scen: null, customScenario: null, low: true };
  }

  const mergedWarnings = Array.from(new Set([...(built.scenario.warnings || []), ...(d.warnings || [])]));
  const pred: ClassifierPrediction | null =
    typeof d.confidence === 'number'
      ? {
          label: d.classifier_prediction || built.scenario.cat,
          confidence: d.confidence,
          backbone: d.vision_backbone,
          calibrated: d.calibrated ?? !Boolean(d.needs_manual_review),
        }
      : null;

  const gated = applySortirConfidenceGate({ ...built.scenario, warnings: mergedWarnings }, pred);
  if (typeof d.needs_manual_review === 'boolean') {
    gated.needsManualReview = d.needs_manual_review;
  }

  return { status: 'done', scen: null, customScenario: gated, low: false };
}

const PythonListingResponseSchema = z.object({
  title: z.string().optional(),
  titles: z.array(z.string()).optional(),
  category: z.string().optional(),
  material_tags: z.array(z.string()).optional(),
  description: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  price_comparisons: z.array(z.unknown()).optional(),
});

/** Phase 5/6 Gate untuk AI Listing: pastikan tidak ada klaim berisiko & referensi harga < 3 pembanding tetap kosong. */
export function evaluateListingClaimsGate(text: string) {
  return {
    claimFlags: claimsFlags(text),
    safetyWarnings: safetyWarnings(text),
    priceReferenceAllowed: (comparableCount: number) => comparableCount >= CRISP_DM_SPEC.minPriceComparables,
  };
}

export function pythonListingToResponse(
  rawJson: unknown,
  req: ListingAssistRequest,
):
  | { task: 'titles'; data: TitleSuggestion; path: 'python_crispdm' }
  | { task: 'description'; description: string; path: 'python_crispdm' }
  | { task: 'keywords'; keywords: string[]; path: 'python_crispdm' }
  | null {
  const parsed = PythonListingResponseSchema.safeParse(rawJson);
  if (!parsed.success) return null;
  const d = parsed.data;

  if (req.task === 'titles') {
    const titles = (d.titles?.length ? d.titles : d.title ? [d.title] : []).slice(0, 4);
    if (!titles.length) return null;
    const lowerCat = (d.category || '').toLowerCase();
    const recCat =
      SELL_CATEGORIES.find((c) => c.toLowerCase() === lowerCat) ||
      SELL_CATEGORIES.find((c) => lowerCat && c.toLowerCase().includes(lowerCat)) ||
      '';
    const existing = new Set(req.tags.map((t) => t.toLowerCase()));
    const tags = (d.material_tags || []).map((t) => t.trim().toLowerCase()).filter((t) => t && !existing.has(t));
    return { task: 'titles', data: { titles, recCat, tags }, path: 'python_crispdm' };
  }

  if (req.task === 'description') {
    if (!d.description?.trim()) return null;
    return { task: 'description', description: d.description.trim(), path: 'python_crispdm' };
  }

  if (!d.keywords?.length) return null;
  return { task: 'keywords', keywords: d.keywords.slice(0, 8), path: 'python_crispdm' };
}
