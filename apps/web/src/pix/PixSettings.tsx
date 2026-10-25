import { useNavigate } from 'react-router-dom';
import { Pix } from './Pix';
import { introCookie, usePixPrefs } from './usePixPrefs';

/** Paramètres → Pix : revoir la présentation, Pix discret, bouton d'aide, apparitions. */
export function PixSettings() {
  const navigate = useNavigate();
  const { prefs, update } = usePixPrefs();
  const check = (
    key: 'discreet' | 'helpButton' | 'drops' | 'classic',
    label: string,
    fallback: boolean,
  ) => (
    <label className="check">
      <input
        type="checkbox"
        checked={prefs[key] ?? fallback}
        onChange={(e) => void update({ [key]: e.target.checked })}
        data-testid={`setting-pix-${key}`}
      />
      {label}
    </label>
  );
  return (
    <section className="panel form" data-testid="pix-settings">
      <h2 className="pix-settings-title">
        <Pix mood="happy" size={3} /> Pix
      </h2>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => {
          introCookie.clear();
          void update({ replay: true, discreet: false }).then(() => navigate('/'));
        }}
        data-testid="pix-replay"
      >
        Revoir la présentation avec Pix
      </button>
      {check('discreet', 'Pix discret (seulement le bouton d’aide)', false)}
      {check('helpButton', 'Bouton « Demande à Pix »', true)}
      {check('drops', 'Pix réagit aux cartes Boss final et Hall of Fame', true)}
      {check('classic', 'Pix classique dans l’aide et le tutoriel (sans ta tenue)', false)}
    </section>
  );
}
