import { expect, test } from '@playwright/test';
import {
  applySortirConfidenceGate,
  CRISP_DM_SPEC,
  evaluateListingClaimsGate,
  pythonListingToResponse,
  pythonSortirToOutcome,
} from '@/lib/ai/crisp-dm';
import { buildScenarioFromLlm } from '@/lib/ai/sortir-schema';

test('CRISP-DM gate: confidence >= 60 & cocok tidak wajib manual review; < 60 atau beda pendapat wajib review', () => {
  const base = buildScenarioFromLlm(
    {
      supported: true,
      item_name: 'Celana jeans',
      material_category: 'Tekstil',
      composition_estimate: 'Katun denim',
      visible_conditions: ['Pudar'],
      limitations: [],
      recommended_action: 'Jahit ulang jadi tas',
      upcycle_ideas: [],
      marketplace_search_terms: ['denim'],
    },
    'jeans bekas',
    'llm',
  ).scenario!;

  const highMatch = applySortirConfidenceGate(base, { label: 'Tekstil', confidence: 84.3 });
  expect(highMatch.conf).toBe(84);
  expect(highMatch.needsManualReview).toBe(false);

  const lowMatch = applySortirConfidenceGate(base, { label: 'Tekstil', confidence: 52.1 });
  expect(lowMatch.conf).toBe(52);
  expect(lowMatch.needsManualReview).toBe(true);

  const mismatch = applySortirConfidenceGate(base, { label: 'Plastik', confidence: 91 });
  expect(mismatch.conf).toBeLessThan(CRISP_DM_SPEC.confidenceThreshold);
  expect(mismatch.needsManualReview).toBe(true);

  const noClassifier = applySortirConfidenceGate(base, null);
  expect(noClassifier.conf).toBeNull();
  expect(noClassifier.needsManualReview).toBe(true);
});

test('CRISP-DM bridge: pythonSortirToOutcome memetakan respons FastAPI terkalibrasi ke SortirOutcome', () => {
  const outcome = pythonSortirToOutcome(
    {
      supported: true,
      item_name: 'Toples kaca',
      material_category: 'Kaca',
      composition_estimate: 'Kaca bening',
      visible_conditions: ['Utuh'],
      limitations: ['Ketebalan kaca tidak dapat dipastikan'],
      recommended_action: 'Bersihkan untuk wadah non-pangan',
      upcycle_ideas: [{ title: 'Wadah alat tulis', description: 'Bersihkan dan beri label.' }],
      marketplace_search_terms: ['kaca'],
      confidence: 78.4,
      classifier_prediction: 'Kaca',
      needs_manual_review: false,
    },
    'toples kaca',
  );
  expect(outcome?.status).toBe('done');
  if (outcome?.status === 'done') {
    expect(outcome.customScenario?.cat).toBe('Kaca');
    expect(outcome.customScenario?.conf).toBe(78);
    expect(outcome.customScenario?.needsManualReview).toBe(false);
  }
});

test('CRISP-DM Listing gate: klaim berisiko & aturan minimal 3 pembanding harga', () => {
  const gate = evaluateListingClaimsGate('Tote bag 100% ramah lingkungan bebas racun');
  expect(gate.claimFlags.length).toBeGreaterThanOrEqual(1);
  expect(gate.safetyWarnings.length).toBeGreaterThanOrEqual(1);
  expect(gate.priceReferenceAllowed(2)).toBe(false);
  expect(gate.priceReferenceAllowed(3)).toBe(true);

  const mapped = pythonListingToResponse(
    {
      titles: ['Tote Bag Denim Bekas'],
      category: 'Tas dan Dompet',
      material_tags: ['denim bekas'],
    },
    { task: 'titles', draft: 'tote denim bekas', matOrigin: 'denim', tags: [] },
  );
  expect(mapped?.task).toBe('titles');
  if (mapped?.task === 'titles') {
    expect(mapped.data.recCat).toBe('Tas dan Dompet');
  }
});
