'use client';
import { Icon } from '@/components/ui/Icon';
import { confidenceClass, LOW_PICKS } from '@/lib/ai/sortir-engine';
import { SourceVisual, type SourceVis } from './SourceVisual';
import type { SortirMaterialCategory, SortirScenario, SortirSource } from '@/types/ai';

/** Langkah 2 — hasil identifikasi, angka akurasi prediksi yang jelas, peringatan keamanan, serta ringkasan saran upcycle. */
export function SortirResult({
  S, vis, src, picked, correcting, onToggleCorrect, onPick, onNext,
}: {
  S: SortirScenario;
  vis: SourceVis;
  src: SortirSource | null;
  picked: boolean;
  correcting: boolean;
  onToggleCorrect: () => void;
  onPick: (k: Exclude<SortirMaterialCategory, 'unknown'>) => void;
  onNext: () => void;
}) {
  const isLlm = S.sourcePath === 'llm';
  const isFallback = S.sourcePath === 'fallback';
  const srcNote = !src
    ? ''
    : isLlm
      ? (src.kind === 'upload' ? 'Analisis Computer Vision (ConvNeXt-Tiny + SigLIP / EfficientNetV2 CRISP-DM) + saran teks AI.' : 'Analisis deskripsi teks dengan AI.')
      : isFallback
        ? (picked ? 'Material dipilih manual olehmu.' : 'Analisis aturan teks berdasarkan deskripsi.')
        : src.kind === 'manual'
          ? 'Berdasarkan deskripsi teks, bukan foto.'
          : 'Analisis foto contoh (simulasi).';

  const scoreValue = S.conf ?? (picked ? 100 : 65);

  return (
    <div className="res">
      <div className="res-img">
        <div className="frame"><SourceVisual vis={vis} /></div>
        <p className="fine">{srcNote}</p>
      </div>
      <div className="res-main">
        <div className="col gap-8">
          <div className="row gap-8 wrapf center">
            <span className="tag tag-ai">Perkiraan AI{isFallback && !picked ? ' · aturan' : ''}</span>
            <span className="tag tag-data">Akurasi prediksi {scoreValue}%</span>
            {S.needsManualReview && !picked ? <span className="tag tag-warn">Perlu verifikasi manual</span> : null}
          </div>
          <h2 className="h1">{S.catLabel}</h2>
          <p className="muted">{S.sub}</p>
        </div>
        <div className="conf">
          <div className="conf-l">
            <span>Perkiraan Akurasi Prediksi</span>
            <b>
              {picked
                ? `Ditetapkan olehmu · ${scoreValue}%`
                : `${S.confLabel} · ${scoreValue}%`}
            </b>
          </div>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={scoreValue} aria-label="Tingkat akurasi prediksi">
            <span className={confidenceClass(scoreValue)} style={{ width: scoreValue + '%' }} />
          </div>
          <p className="fine">{picked ? 'Kamu menentukan materialnya sendiri, jadi saran di bawah menyesuaikan kategori ini.' : S.confNote}</p>
        </div>
        <dl className="res-dl">
          <div><dt>Kategori material</dt><dd>{S.cat}</dd></div>
          <div><dt>Perkiraan komposisi</dt><dd>{S.comp} <span className="tag tag-est">Perkiraan</span></dd></div>
          <div><dt>Kondisi yang terlihat</dt><dd><ul>{S.cond.map((c) => <li key={c}>{c}</li>)}</ul></dd></div>
          <div><dt>Kategori pemanfaatan</dt><dd>{S.reuse}</dd></div>
        </dl>
        {S.ideas.length ? (
          <div className="conf" aria-label="Ringkasan saran upcycle">
            <div className="conf-l">
              <span>Saran Upcycle untuk Barang Ini</span>
              <b>{S.ideas.length} rekomendasi</b>
            </div>
            <ul className="steps" style={{ margin: 0 }}>
              {S.ideas.slice(0, 3).map((idea, idx) => (
                <li key={`${idea.name}-${idx}`}>
                  <b>{idea.name}</b>
                  {typeof idea.matchScore === 'number' ? ` (Kecocokan ${idea.matchScore}%)` : ''}
                  {' — '}
                  {idea.out}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {S.warnings.length ? (
          <div className="warn-box" role="note">
            <Icon name="warn" />
            <div><b>Perhatikan sebelum digunakan</b><ul>{S.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>
          </div>
        ) : null}
        {S.limitations && S.limitations.length ? (
          <div className="notice">
            <Icon name="info" />
            <div><b>Batasan analisis:</b> {S.limitations.join(' ')}</div>
          </div>
        ) : (
          <p className="fine">Batasan: analisis dari foto tidak dapat memastikan komposisi kimia, kontaminasi, kekuatan struktur, atau apakah barang diterima fasilitas daur ulang tertentu.</p>
        )}
        {correcting ? (
          <div className="col gap-8">
            <h3 className="h4">Material yang benar:</h3>
            <div className="chips">{LOW_PICKS.map(([k, l]) => <button key={k} type="button" className="chip" onClick={() => onPick(k)}>{l}</button>)}</div>
          </div>
        ) : null}
        <div className="row gap-8 wrapf">
          <button type="button" className="btn btn-primary btn-lg" onClick={onNext}>Lihat langkah &amp; ide upcycle<Icon name="arrowRight" /></button>
          <button type="button" className="btn btn-ghost btn-lg" onClick={onToggleCorrect} aria-expanded={correcting}>Bukan ini? Koreksi material</button>
        </div>
      </div>
    </div>
  );
}
