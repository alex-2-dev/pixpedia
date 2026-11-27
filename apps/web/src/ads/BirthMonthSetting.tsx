import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';

/**
 * Réglages : mois de naissance, déclaré une seule fois (chantier C1). Sans lui, le joueur est
 * traité comme mineur pour la publicité (pubs non personnalisées) ; il sert aussi aux plafonds
 * des achats d'Octets. Le serveur ne renvoie jamais la date, seulement « déclaré ».
 */
export function BirthMonthSetting() {
  const [set, setSet] = useState<boolean | null>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    api<{ set: boolean }>('/me/birth-month').then(
      (r) => setSet(r.set),
      () => setSet(null),
    );
  }, []);
  if (set === null) return null;
  const save = async () => {
    try {
      await api('/me/birth-month', { method: 'POST', body: { birthMonth: value } });
      setSet(true);
      setMessage('Mois de naissance enregistré.');
    } catch (err) {
      setMessage(errorMessage(err));
    }
  };
  return (
    <section className="panel form" data-testid="birth-month-setting">
      <h2>Mois de naissance</h2>
      {set ? (
        <p className="muted small">
          Déclaré (il ne peut plus être changé ; écris-nous en cas d’erreur).
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor="settings-birth-month">
            Ton mois de naissance (une seule fois, il ne pourra plus être changé)
          </label>
          <input
            id="settings-birth-month"
            type="month"
            className="input"
            value={value}
            required
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="submit" className="btn btn-small" disabled={!value}>
            Enregistrer
          </button>
          <p className="muted small">
            Facultatif. Sans lui, tu es traité comme mineur : pubs non personnalisées. Il sert aussi
            aux plafonds de dépense si tu achètes des Octets.
          </p>
        </form>
      )}
      {message && (
        <p className="muted small" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
