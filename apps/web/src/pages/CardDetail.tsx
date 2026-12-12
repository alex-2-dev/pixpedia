import { PixLoading } from '../pix/PixMoments';
import { CardMarketInfo } from '../components/CardMarketInfo';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  CLASSIC_PACK_ODDS,
  formatChance,
  getRevealAnimation,
  normalizeFinish,
  parseCardVersion,
  perCardChance,
  RARITIES,
  type EditionView,
  type SlotOdds,
} from '@pixpedia/shared';
import { api, errorMessage, type CardDetail as Detail, type PacksResponse } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { CopyActions } from '../components/CopyActions';
import { ReportButton } from '../components/ReportButton';
import { RevealOverlay } from '../components/reveal/RevealOverlay';
import { useSession } from '../session';
import { ForgePanel } from '../components/economy/ForgePanel';
import { useFeature } from '../flags';
import { useCardWidth } from '../useCardWidth';
import { useReducedMotionPref } from '../useReducedMotion';

const EDITION_LABEL: Record<EditionView['kind'], string> = {
  remake: 'remake',
  remaster: 'remaster',
  port: 'portage',
  version: 'édition',
};

const FINISH_LABEL: Record<string, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  full_art: 'Full art',
  arena: 'Édition Arène',
};

/**
 * « ← Retour » : page précédente (classeur, catalogue, sets, récap), avec ses filtres (dans
 * l'URL) et sa position de défilement ; arrivée directe (lien partagé) : le classeur.
 * Échap fait de même sur desktop, sauf si une fenêtre (confirmation, animation) est ouverte.
 */
function BackButton() {
  const navigate = useNavigate();
  const location = useLocation();
  const fromSite = location.key !== 'default';
  const back = useCallback(
    () => (fromSite ? navigate(-1) : navigate('/codex')),
    [fromSite, navigate],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back]);
  return (
    <button type="button" className="btn-back" onClick={back} data-testid="back">
      ← Retour
    </button>
  );
}

/** Nom d'un exemplaire : son édition (Combat) ou sa finition (Normale, Holo, Full art…). */
const copyLabel = (o: { finish: string; combat?: boolean; vip?: boolean }) => {
  const finish = FINISH_LABEL[normalizeFinish(o.finish)] ?? o.finish;
  if (o.combat) return finish === 'Normale' ? 'Combat' : `Combat · ${finish}`;
  return o.vip ? (finish === 'Normale' ? 'VIP' : `VIP · ${finish}`) : finish;
};

export function CardDetail() {
  const { id } = useParams();
  // Version affichée : classique ou Saison (`?version=S0`), gardée dans l'URL.
  const [search, setSearch] = useSearchParams();
  const cardVersion = parseCardVersion(search.get('version'));
  const width = useCardWidth(300, 1);
  const [card, setCard] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const [selectedCopyId, setSelectedCopyId] = useState<number | null>(null);
  const [dropOpen, setDropOpen] = useState(false);
  const [odds, setOdds] = useState<SlotOdds[]>(CLASSIC_PACK_ODDS);
  const reduced = useReducedMotionPref();

  // Chances affichées dans le drop : celles du pack standard.
  useEffect(() => {
    api<PacksResponse>('/packs').then(
      (r) => {
        const standard = r.packs.find((p) => p.code === 'standard');
        if (standard) setOdds(standard.odds);
      },
      () => {},
    );
  }, []);
  const { refresh } = useSession();
  const [lookBusy, setLookBusy] = useState(false);
  const [lookError, setLookError] = useState<string | null>(null);
  // « Afficher comme » : le serveur renvoie la carte habillée de l'édition choisie.
  const chooseLook = async (gameId: number | null) => {
    if (!card) return;
    setLookBusy(true);
    setLookError(null);
    try {
      const view = await api<
        Pick<Detail, 'name' | 'coverUrl' | 'year' | 'platform' | 'edition' | 'looks'>
      >(`/cards/${card.cardId}/look`, {
        method: 'PUT',
        body: { gameId },
      });
      setCard({
        ...card,
        name: view.name,
        coverUrl: view.coverUrl,
        year: view.year,
        platform: view.platform,
        edition: view.edition,
        looks: view.looks,
      });
    } catch (err) {
      setLookError(errorMessage(err));
    } finally {
      setLookBusy(false);
    }
  };
  const economy = useFeature('FEATURE_ECONOMY');
  const gifts = useFeature('FEATURE_GIFTS');

  useEffect(() => {
    let cancelled = false;
    api<Detail>(`/cards/${id}${cardVersion === 'classic' ? '' : `?version=${cardVersion}`}`).then(
      (c) => !cancelled && setCard(c),
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [id, version, cardVersion]);

  if (error) {
    return (
      <section className="panel center">
        <p className="error">Carte introuvable.</p>
        <Link to="/codex" className="btn">
          Retour au codex
        </Link>
      </section>
    );
  }
  if (!card) return <PixLoading />;

  const preferred =
    card.owned.find((o) => normalizeFinish(o.finish) === 'fullart') ??
    card.owned.find((o) => o.finish === 'holo') ??
    card.owned.find((o) => o.combat) ??
    card.owned.find((o) => o.vip);
  const selected =
    card.owned.find((o) => o.copyId === selectedCopyId) ?? preferred ?? card.owned[0];
  const selectedFinish = selected ? normalizeFinish(selected.finish) : 'normal';
  const cardData = toCardData({
    ...card,
    finish: selectedFinish,
    eventName: selected?.eventName,
    combat: selected?.combat ?? false,
    vip: selected?.vip ?? false,
    obtainedAt: selected?.firstObtainedAt,
  });
  const animation = getRevealAnimation(card.rarity, selectedFinish);
  const hasAnimation = animation.some(
    (step) => step.startsWith('drop-') || step.startsWith('finish-'),
  );
  // Date du premier exemplaire, toutes finitions confondues.
  const firstDrawn = card.owned.length
    ? new Date(Math.min(...card.owned.map((o) => new Date(o.firstObtainedAt).getTime())))
    : null;

  return (
    <article className="detail">
      <BackButton />
      <div className="detail-card">
        {card.versions.length > 1 && (
          <div className="segmented version-switch" role="group" aria-label="Version de la carte">
            {card.versions.map((v) => (
              <button
                key={v.key}
                type="button"
                aria-pressed={card.version === v.key}
                data-testid={`version-${v.key}`}
                onClick={() =>
                  setSearch(
                    (p) => {
                      const next = new URLSearchParams(p);
                      if (v.key === 'classic') next.delete('version');
                      else next.set('version', v.key);
                      return next;
                    },
                    { replace: true },
                  )
                }
              >
                {v.label} · {RARITIES[v.rarity].label}
              </button>
            ))}
          </div>
        )}
        <Card data={cardData} width={width} specialBack />
        <p className="muted small center">Touchez la carte pour la retourner</p>
        {card.owned.length > 0 && (
          <label className="small">
            <span className="px-label muted">Exemplaire</span>
            <select
              aria-label="Exemplaire affiché"
              value={selected?.copyId ?? ''}
              onChange={(e) => setSelectedCopyId(Number(e.target.value))}
            >
              {card.owned.map((o) => (
                <option key={o.copyId} value={o.copyId}>
                  {copyLabel(o)}
                  {o.eventName ? ` · ${o.eventName}` : ''}
                  {` · ${new Date(o.firstObtainedAt).toLocaleDateString('fr-FR')}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {card.looks && card.looks.choices.length > 1 && (
          <label className="small look-field">
            <span className="px-label muted">Afficher comme</span>
            <select
              aria-label="Édition affichée"
              data-testid="look-select"
              value={card.looks.current ?? card.gameId}
              disabled={lookBusy}
              onChange={(e) => {
                // L'original est l'affichage par défaut : aucun choix gardé.
                const gameId = Number(e.target.value);
                void chooseLook(gameId === card.gameId ? null : gameId);
              }}
            >
              {card.looks.choices.map((c) => (
                <option key={c.gameId} value={c.gameId}>
                  {c.name}
                  {c.kind === 'original' ? ' · original' : ` · ${EDITION_LABEL[c.kind]}`}
                  {c.year ? ` (${c.year})` : ''}
                </option>
              ))}
            </select>
            <span className="muted small">
              {card.looks.choices.length - 1} édition
              {card.looks.choices.length > 2 ? 's' : ''} débloquée
              {card.looks.choices.length > 2 ? 's' : ''} · nom et jaquette seulement
            </span>
          </label>
        )}
        {lookError && (
          <p className="error small" role="alert">
            {lookError}
          </p>
        )}
        {firstDrawn && (
          <p className="px-label center drawn-on" data-testid="drawn-on">
            Tirée le {firstDrawn.toLocaleDateString('fr-FR')}
          </p>
        )}
        {/* Disponible pour tous, même sans posséder la carte : ça donne envie de la tirer. */}
        {hasAnimation && (
          <button
            type="button"
            className="btn"
            data-testid="play-drop"
            onClick={() => setDropOpen(true)}
          >
            ▶ Voir l'animation
          </button>
        )}
        {/* Offrir (12/12) : un doublon libre de la version classique ; le serveur revérifie. */}
        {gifts &&
          selected &&
          card.version === 'classic' &&
          !selected.isBound &&
          selected.quantity - selected.locked > 1 && (
            <Link
              to={`/dons/nouveau?carte=${selected.copyId}`}
              className="btn btn-small"
              data-testid="gift-from-card"
            >
              🎁 Offrir un exemplaire
            </Link>
          )}
        <CardMarketInfo cardId={card.cardId} name={card.name} />
        <ReportButton gameId={card.gameId} name={card.name} />
      </div>
      {dropOpen && (
        <RevealOverlay
          card={{ ...cardData, isNew: false }}
          steps={animation}
          chance={formatChance(perCardChance(card.rarity, card.odds ?? odds))}
          mode="catalogue"
          reduced={reduced}
          onClose={() => setDropOpen(false)}
        />
      )}
      <div className="panel detail-info">
        <p className="px-label muted">
          {card.number} · Série {card.seriesCode} · {card.rarityLabel} · {card.familyLabel}
        </p>
        <h1>{card.name}</h1>
        {card.parentGame && (
          <p className="px-label" data-testid="parent-game">
            {card.addon === 'dlc' ? 'DLC de ' : 'Extension de '}
            {card.parentGame.cardId ? (
              <Link to={`/carte/${card.parentGame.cardId}`}>{card.parentGame.name}</Link>
            ) : (
              card.parentGame.name
            )}
          </p>
        )}
        <p className="muted">{[card.year, card.developer].filter(Boolean).join(' · ')}</p>
        {card.summary && (
          <>
            <Summary text={card.summary} />
            {card.summaryLang === 'en' && (
              <p className="px-label muted small">Description en anglais</p>
            )}
          </>
        )}
        {card.platforms.length > 0 && (
          <p className="small">
            <span className="px-label muted">Plateformes</span>
            <br />
            {card.platforms.join(', ')}
          </p>
        )}
        <dl className="stats-list">
          <div>
            <dt>ATK</dt>
            <dd>{card.atk}</dd>
          </div>
          <div>
            <dt>DEF</dt>
            <dd>{card.def}</dd>
          </div>
          <div>
            <dt>PV</dt>
            <dd>{card.hp}</dd>
          </div>
          <div>
            <dt>VIT</dt>
            <dd>{card.spd}</dd>
          </div>
        </dl>
        {card.owned.length > 0 ? (
          <div className="small">
            <span className="px-label muted">Dans ton codex</span>
            <ul className="owned">
              {card.owned.map((o) => (
                <li key={o.copyId}>
                  {copyLabel(o)} ×{o.quantity}
                  {o.isBound ? ' · liée au compte' : ''} · depuis le{' '}
                  {new Date(o.firstObtainedAt).toLocaleDateString('fr-FR')}
                  {o.eventName ? ` · ${o.eventName}` : ''}
                  {o.editions.length > 0 && (
                    <span className="owned-editions" data-testid="owned-editions">
                      {' · dont '}
                      {o.editions
                        .map(
                          (e) =>
                            `${EDITION_LABEL[e.kind]}${e.year ? ` ${e.year}` : ''} ×${e.quantity}`,
                        )
                        .join(', ')}
                    </span>
                  )}
                  <CopyActions
                    cardId={card.cardId}
                    name={card.name}
                    rarity={card.rarity}
                    copy={o}
                    onChanged={() => {
                      void refresh();
                      setVersion((v) => v + 1);
                    }}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="muted small">Tu ne possèdes pas encore cette carte.</p>
        )}
        {economy && (
          <ForgePanel
            cardId={card.cardId}
            card={{ ...cardData, finish: 'normal', isNew: false }}
            onForged={() => {
              void refresh();
              setVersion((v) => v + 1);
            }}
          />
        )}
        <p className="small">
          Données et fiche du jeu :{' '}
          <a href={card.igdbUrl} target="_blank" rel="noreferrer">
            IGDB.com
          </a>
        </p>
      </div>
    </article>
  );
}

/** Retour #8 : au-delà de 6 lignes, la description se replie (« Lire la suite »). */
const SUMMARY_FOLD_CHARS = 420;

function Summary({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > SUMMARY_FOLD_CHARS;
  return (
    <>
      <p
        className={`summary${long && !open ? ' summary--folded' : ''}`}
        id="card-summary"
        data-testid="card-summary"
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          className="btn-link summary-toggle"
          aria-expanded={open}
          aria-controls="card-summary"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Réduire' : 'Lire la suite'}
        </button>
      )}
    </>
  );
}
