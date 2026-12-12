import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage, type GiftsView, type TradeCard } from '../../api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PixLoading } from '../../pix/PixMoments';
import { Cards, ConfirmTrade, Picker } from './Trades';

/**
 * Dons de cartes (`FEATURE_GIFTS`, 06/12) : offrir des doublons libres à un joueur, sans
 * contrepartie. Reçus tout de suite. Garde-fous des échanges ; jamais entre comptes liés.
 */
export function GiftNew() {
  const { username: fromUrl = '' } = useParams();
  const [search] = useSearchParams();
  // Sans pseudo dans l'adresse (fiche d'une carte, don par pseudo) : champ à remplir.
  const [username, setUsername] = useState(fromUrl);
  const navigate = useNavigate();
  const [mine, setMine] = useState<TradeCard[] | null>(null);
  const [rules, setRules] = useState<GiftsView | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sure, setSure] = useState(false);
  const [ask, setAsk] = useState<{ confirm: string; partner: string } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<{ cards: TradeCard[] }>('/trades/tradeable'), api<GiftsView>('/gifts')]).then(
      ([a, g]) => {
        setMine(a.cards);
        setRules(g);
        // « Offrir » depuis la fiche : exemplaire déjà choisi s'il peut être offert.
        const copy = Number(search.get('carte'));
        if (copy && a.cards.some((c) => c.copyId === copy)) setPicked([copy]);
      },
      (err) => setError(errorMessage(err)),
    );
  }, [search]);

  if (error && !mine) return <p className="error">{error}</p>;
  if (!mine || !rules) return <PixLoading />;

  const pick = (c: TradeCard) =>
    setPicked((p) => {
      const n = p.filter((id) => id === c.copyId).length;
      if (n >= (c.available ?? 1) || p.length >= rules.maxCards) {
        return p.filter((id) => id !== c.copyId);
      }
      return [...p, c.copyId!];
    });
  const cards = picked.map((id) => mine.find((c) => c.copyId === id)!);

  const send = async (confirm?: { confirm: string; username: string }) => {
    setPending(true);
    setError(null);
    setAskError(null);
    try {
      await api('/gifts', {
        method: 'POST',
        body: { to: username.trim(), give: picked, ...confirm },
      });
      navigate('/echanges#dons');
    } catch (err) {
      // Carte Boss ou plus : le serveur demande le pseudo retapé (jeton neuf).
      if (err instanceof ApiError && err.code === 'gift_confirm_required') {
        setAsk({ confirm: String(err.body.confirm), partner: String(err.body.partner) });
      } else if (confirm) setAskError(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      setSure(false);
      setPending(false);
    }
  };

  return (
    <section className="friends trades-page" data-testid="gift-new">
      <header className="collection-head">
        <h1>{fromUrl ? `Offrir à ${fromUrl}` : 'Offrir des cartes'}</h1>
      </header>
      {!fromUrl && (
        <label className="panel field" data-testid="gift-username">
          <span className="px-label muted">Pseudo du joueur</span>
          <input
            className="input"
            value={username}
            maxLength={40}
            autoComplete="off"
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
      )}
      <div className="panel trade-summary" data-testid="gift-summary">
        <span className="px-label muted">Tu offres</span>
        <Cards cards={cards} />
        {error && <p className="error">{error}</p>}
        <button
          type="button"
          className="btn"
          disabled={pending || picked.length === 0 || !username.trim()}
          onClick={() => setSure(true)}
          data-testid="gift-submit"
        >
          Offrir {picked.length > 1 ? `ces ${picked.length} cartes` : 'cette carte'}
        </button>
        <p className="muted small">
          Sans contrepartie, reçu tout de suite. {rules.maxCards} cartes au plus par don,{' '}
          {rules.dailyLimit} dons par jour (envoyés ou reçus, {rules.today} aujourd’hui). Jamais ton
          dernier exemplaire ni une carte liée, jamais entre tes comptes liés.
        </p>
      </div>
      <div className="panel friends-block">
        <h2 className="px-label profile-section">Tes doublons</h2>
        <Picker cards={mine} picked={picked} onPick={pick} testId="gift-mine" />
      </div>
      {sure && (
        <ConfirmDialog
          title={'Offrir ?'}
          confirmLabel="Offrir"
          pending={pending}
          onConfirm={() => void send()}
          onCancel={() => setSure(false)}
        >
          <p>
            {picked.length > 1 ? `Ces ${picked.length} cartes partent` : 'Cette carte part'} chez{' '}
            {username}, sans contrepartie. Un don fait ne s’annule pas.
          </p>
        </ConfirmDialog>
      )}
      {ask && (
        <ConfirmTrade
          gift
          partner={ask.partner}
          given={cards}
          pending={pending}
          error={askError}
          onConfirm={(u) => void send({ confirm: ask.confirm, username: u })}
          onCancel={() => setAsk(null)}
        />
      )}
    </section>
  );
}
