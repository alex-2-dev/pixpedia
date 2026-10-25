import { useState } from 'react';
import {
  PIX_MOODS,
  PIX_MOOD_LABELS,
  PIX_OUTFITS,
  PIX_SLOT_LABELS,
  type PixMood,
} from '@pixpedia/shared';
import { Pix } from '../pix/Pix';
import { PixBubble } from '../pix/PixBubble';
import { t } from '../pix/i18n';

const SIZES = [2, 3, 4, 6, 8];

/**
 * Contrôle de Pix (dev seulement, `/dev/pix`) : toutes les expressions à toutes les tailles,
 * chaque tenue avec chaque expression, thème clair, bulle. Pour valider une grille remplacée.
 */
export function DevPix() {
  const [mood, setMood] = useState<PixMood>('neutral');
  const [still, setStill] = useState(false);
  return (
    <section className="dev-pix" data-testid="dev-pix">
      <h1>Pix</h1>
      <label className="small">
        <input type="checkbox" checked={still} onChange={(e) => setStill(e.target.checked)} /> Sans
        animation
      </label>
      <h2>Expressions × tailles</h2>
      <div className="dev-pix-grid">
        {PIX_MOODS.map((m) => (
          <div key={m} className="dev-pix-row" data-testid={`dev-pix-${m}`}>
            <span className="px-label">{PIX_MOOD_LABELS[m]}</span>
            {SIZES.map((s) => (
              <Pix key={s} mood={m} size={s} still={still} />
            ))}
            <span className="dev-pix-light">
              <Pix mood={m} size={4} theme="light" still={still} />
            </span>
          </div>
        ))}
      </div>
      <h2>Tenues × expressions</h2>
      <div className="dev-pix-grid">
        {PIX_OUTFITS.map((o) => (
          <div key={o.code} className="dev-pix-row" data-testid={`dev-pix-outfit-${o.code}`}>
            <span className="px-label">
              {o.name} · {PIX_SLOT_LABELS[o.slot]}
            </span>
            {PIX_MOODS.map((m) => (
              <Pix
                key={m}
                mood={m}
                size={4}
                outfit={{ [o.slot]: o.code }}
                clanColor="#E04848"
                still={still}
              />
            ))}
          </div>
        ))}
      </div>
      <h2>Bulle</h2>
      <div className="filters-chips">
        {PIX_MOODS.map((m) => (
          <button
            key={m}
            type="button"
            className={`ach-chip${m === mood ? ' is-on' : ''}`}
            onClick={() => setMood(m)}
          >
            {PIX_MOOD_LABELS[m]}
          </button>
        ))}
      </div>
      <PixBubble
        key={mood}
        mood={mood}
        text={t('pix.intro.1')}
        onNext={() => undefined}
        onSkip={() => undefined}
      />
    </section>
  );
}
