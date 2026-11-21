'use client';
import { Icon } from '@/components/ui/Icon';
import { LOW_PICKS } from '@/lib/ai/sortir-engine';
import { SourceVisual, type SourceVis } from './SourceVisual';
import type { SortirMaterialCategory } from '@/types/ai';

/** Keyakinan < 60, material unknown, atau deskripsi belum dikenali → minta pengguna memilih material. */
export function LowConfidencePanel({
  vis, manual, onPick, onRetake, onManual,
}: {
  vis: SourceVis;
  manual: boolean;
  onPick: (k: Exclude<SortirMaterialCategory, 'unknown'>) => void;
  onRetake: () => void;
  onManual: () => void;
}) {
  const reason = manual
    ? 'Deskripsinya belum memberi cukup bukti tentang jenis material barang.'
    : 'Foto buram, terpotong, atau tidak memiliki cukup bukti visual untuk memastikan jenis material.';
  return (
    <div className="res">
      <div className="res-img"><div className="frame"><SourceVisual vis={vis} /></div></div>
      <div className="res-main">
        <div className="col gap-8">
          <span className="tag tag-warn" style={{ alignSelf: 'flex-start' }}>Perlu pemilihan manual</span>
          <h2 className="h2">Kami belum yakin ini material apa</h2>
        </div>
        <div className="conf">
          <div className="conf-l"><span>Keyakinan</span><b>Belum cukup bukti</b></div>
          <p className="fine">{reason}</p>
        </div>
        <div className="col gap-12">
          <h3 className="h4">Bantu kami: barang ini berbahan apa?</h3>
          <div className="chips">
            {LOW_PICKS.map(([k, l]) => <button key={k} type="button" className="chip" onClick={() => onPick(k)}>{l}</button>)}
          </div>
        </div>
        <div className="notice"><Icon name="camera" /><span>Tips foto ulang: letakkan barang di permukaan polos, foto dari jarak 30–50 cm, dan pastikan seluruh barang masuk bingkai.</span></div>
        <div className="row gap-8 wrapf">
          <button type="button" className="btn btn-secondary" onClick={onRetake}>Foto ulang</button>
          <button type="button" className="btn btn-ghost" onClick={onManual}>Jelaskan dengan teks</button>
        </div>
      </div>
    </div>
  );
}
