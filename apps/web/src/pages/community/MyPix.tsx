import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  PIX_MOOD_LABELS,
  PIX_SLOTS,
  PIX_SLOT_LABELS,
  type PixMood,
  type PixSlot,
} from '@pixpedia/shared';
import { api, errorMessage } from '../../api';
import { useSession } from '../../session';
import { Pix, type PixOutfitSet } from '../../pix/Pix';
import { publishMyPix, type MyPix as MyPixData } from '../../pix/useMyPix';

/**
 * Profil → « Mon Pix » (25/10) : aperçu animé, une tenue par emplacement (ou aucune),
 * l'expression du profil, « Aléatoire », « Enregistrer ». Tenues et expressions se gagnent en
 * jouant (passe, succès, événements, clan, bêta) : jamais achetées, jamais échangées.
 */
export function MyPix() {
  const { me } = useSession();
  const [data, setData] = useState<MyPixData | null>(null);
  const [choice, setChoice] = useState<Record<PixSlot, string | null> | null>(null);
  const [mood, setMood] = useState<PixMood>('neutral');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<MyPixData>('/me/pix').then(
      (d) => {
        setData(d);
        setChoice(d.equipped);
        setMood(d.profileMood);
      },
      (err) => setMsg({ ok: false, text: errorMessage(err) }),
    );
  }, []);
  if (!data || !choice)
    return msg ? <p className="error">{msg.text}</p> : <p className="muted">…</p>;

  const outfit: PixOutfitSet = {};
  for (const slot of PIX_SLOTS) {
    const item = data.items.find((i) => i.code === choice[slot]);
    if (item) outfit[slot] = { ...item, effect: item.effect ?? undefined };
  }
  const bySlot = (slot: PixSlot) => data.items.filter((i) => i.slot === slot);
  const unlocked = data.moods.filter((m) => m.unlocked).map((m) => m.mood);
  const random = () => {
    const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
    const next = { ...choice };
    for (const slot of PIX_SLOTS) {
      const list = bySlot(slot);
      next[slot] = Math.random() < 0.3 || !list.length ? null : pick(list)!.code;
    }
    setChoice(next);
    setMood(pick(unlocked) ?? 'neutral');
  };
  const save = async () => {
    setBusy(true);
    try {
      const d = await api<MyPixData>('/me/pix', {
        method: 'PUT',
        body: { ...choice, profileMood: mood },
      });
      setData(d);
      publishMyPix(me!.id, d);
      setMsg({ ok: true, text: 'Ton Pix est enregistré.' });
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="friends my-pix" data-testid="my-pix">
      <header className="collection-head">
        <h1>Mon Pix</h1>
        <Link to="/moi" className="btn btn-ghost btn-small">
          Mon profil
        </Link>
      </header>
      <div className="my-pix__layout">
        <div className="panel my-pix__preview" data-testid="my-pix-preview">
          <Pix mood={mood} outfit={outfit} size={10} clanColor={data.clanColor ?? undefined} />
          <div className="my-pix__actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={random}>
              Aléatoire
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => void save()}
              data-testid="my-pix-save"
            >
              Enregistrer
            </button>
          </div>
          {msg && <p className={msg.ok ? 'success small' : 'error small'}>{msg.text}</p>}
        </div>
        <div className="my-pix__options">
          <div className="panel">
            <h2>Expression du profil</h2>
            <div className="filters-chips">
              {data.moods.map((m) => (
                <button
                  key={m.mood}
                  type="button"
                  className={`ach-chip${mood === m.mood ? ' is-on' : ''}`}
                  disabled={!m.unlocked}
                  title={m.unlocked ? undefined : 'À débloquer en jouant'}
                  onClick={() => setMood(m.mood)}
                  data-testid={`my-pix-mood-${m.mood}`}
                >
                  {m.unlocked ? '' : '🔒 '}
                  {PIX_MOOD_LABELS[m.mood]}
                </button>
              ))}
            </div>
          </div>
          {PIX_SLOTS.map((slot) => (
            <div key={slot} className="panel">
              <h2>{PIX_SLOT_LABELS[slot]}</h2>
              <div className="my-pix__slot">
                <button
                  type="button"
                  className={`my-pix__item${choice[slot] === null ? ' is-on' : ''}`}
                  onClick={() => setChoice({ ...choice, [slot]: null })}
                >
                  <span className="small">Aucune</span>
                </button>
                {bySlot(slot).map((i) => (
                  <button
                    key={i.code}
                    type="button"
                    className={`my-pix__item${choice[slot] === i.code ? ' is-on' : ''}`}
                    onClick={() => setChoice({ ...choice, [slot]: i.code })}
                    data-testid={`my-pix-item-${i.code}`}
                    title={i.name}
                  >
                    <Pix
                      size={3}
                      still
                      outfit={{ [slot]: { ...i, effect: i.effect ?? undefined } }}
                      clanColor={data.clanColor ?? undefined}
                    />
                    <span className="small">{i.name}</span>
                  </button>
                ))}
                {!bySlot(slot).length && (
                  <p className="muted small">
                    Rien pour l’instant : passe de saison, succès, événements et clan en donnent.
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
