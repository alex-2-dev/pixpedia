import { useCallback, useEffect, useState } from 'react';
import {
  SHOP_OFFER_KINDS,
  SHOP_OFFER_KIND_LABELS,
  formatEuros,
  shopCosmeticRef,
  type ShopOfferKind,
} from '@pixpedia/shared';
import { Avatar } from '@web/components/community/Avatar';
import { DecorBackOf, FramedAvatar, ProfileBackdrop } from '@web/components/cosmetics/ShopLooks';
import { Pix } from '@web/pix/Pix';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';

interface Overview {
  revenue_month: number;
  revenue_total: number;
  refunded_total: number;
  purchases_month: number;
  refunds: number;
  disputes_open: number;
  caps_month: number;
  refused_country: number;
  available: boolean;
  blocked: { id: number; username: string; octets: number; reason: string | null; since: string }[];
}
interface PaymentRow {
  id: number;
  userId: number | null;
  username: string | null;
  bundle: string;
  cents: number;
  octets: number;
  status: string;
  refundedCents: number;
  revokedOctets: number;
  minor: boolean;
  billingCountry: string | null;
  cardCountry: string | null;
  invoiceNumber: string | null;
  createdAt: string;
  paidAt: string | null;
}
interface Offer {
  id: number;
  code: string;
  kind: ShopOfferKind;
  ref: string;
  name: string;
  priceOctets: number;
  active: boolean;
  availableFrom: string | null;
  availableUntil: string | null;
}
type Catalog = Record<
  Exclude<ShopOfferKind, 'title'>,
  { code: string; name: string; slot?: string }[]
>;

const STATUS: Record<string, string> = {
  pending: 'En attente',
  paid: 'Payé',
  failed: 'Échoué',
  refunded: 'Remboursé',
  partially_refunded: 'Remboursé en partie',
  disputed: 'Contesté',
  refused_country: 'Hors de France (remboursé)',
  expired: 'Expiré',
};
const BLOCK: Record<string, string> = {
  dispute: 'Contestation',
  negative_balance: 'Solde négatif',
};

function OverviewTab() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(
    () => api<Overview>('/admin/payments/overview').then(setO, (e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!o) return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;
  const unblock = async (u: Overview['blocked'][number]) => {
    if (
      !(await confirm({
        title: 'Débloquer les paiements',
        summary: `${u.username} : achats et dépenses d’Octets à nouveau possibles. Raison : ${reason}`,
      }))
    )
      return;
    try {
      await api(`/admin/payments/users/${u.id}/unblock`, { method: 'POST', body: { reason } });
      setReason('');
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div data-testid="payments-overview">
      {!o.available && (
        <p className="panel error">Stripe n’est pas configuré sur ce serveur : paiements coupés.</p>
      )}
      <div className="kpis">
        <div className="kpi">
          <span className="px-label muted">Chiffre d’affaires du mois</span>
          <strong>{formatEuros(o.revenue_month)}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Total (remboursements déduits)</span>
          <strong>{formatEuros(o.revenue_total)}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Achats du mois</span>
          <strong>{o.purchases_month}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Remboursements</span>
          <strong>{o.refunds}</strong>
          <span className="muted small">{formatEuros(o.refunded_total)}</span>
        </div>
        <div className="kpi">
          <span className="px-label muted">Contestations en cours</span>
          <strong className={o.disputes_open ? 'error' : ''}>{o.disputes_open}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Plafonds atteints (mois)</span>
          <strong>{o.caps_month}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Refusés hors de France</span>
          <strong>{o.refused_country}</strong>
        </div>
      </div>
      <h2>Comptes bloqués</h2>
      {error && <p className="error">{error}</p>}
      {o.blocked.length ? (
        <>
          <label className="small">
            Raison du déblocage (au journal){' '}
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <DataTable
            columns={[
              { key: 'username', label: 'Joueur', sortable: true },
              { key: 'octets', label: 'Octets', sortable: true },
              { key: 'reason', label: 'Motif', value: (r) => BLOCK[r.reason ?? ''] ?? r.reason },
              {
                key: 'since',
                label: 'Depuis',
                value: (r) => new Date(r.since).toLocaleString('fr-FR'),
              },
              {
                key: 'act',
                label: '',
                render: (r) =>
                  can('payments.write') ? (
                    <button
                      type="button"
                      className="btn btn-small"
                      data-action
                      disabled={reason.trim().length < 5 || r.octets < 0}
                      title={r.octets < 0 ? 'Solde négatif : à régulariser d’abord' : undefined}
                      onClick={() => void unblock(r)}
                    >
                      Débloquer
                    </button>
                  ) : null,
              },
            ]}
            rows={o.blocked}
            rowKey={(r) => String(r.id)}
          />
        </>
      ) : (
        <p className="muted">Aucun compte bloqué.</p>
      )}
    </div>
  );
}

function PaymentsTab() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(
    () =>
      api<{ payments: PaymentRow[] }>(
        `/admin/payments?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`,
      ).then(
        (r) => setRows(r.payments),
        (e) => setError(errorMessage(e)),
      ),
    [q, status],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const refund = async (p: PaymentRow) => {
    const left = p.cents - p.refundedCents;
    if (
      !(await confirm({
        title: 'Rembourser',
        summary: `${formatEuros(left)} à ${p.username ?? 'compte supprimé'} (paiement n° ${p.id}). Stripe rembourse, puis le webhook retire les Octets (au prorata). Raison : ${reason}`,
        danger: true,
      }))
    )
      return;
    try {
      await api(`/admin/payments/${p.id}/refund`, { method: 'POST', body: { reason } });
      setMessage('Remboursement demandé à Stripe : les Octets seront retirés à sa confirmation.');
      setReason('');
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div data-testid="payments-list">
      <div className="drop-rates-filters admin-filters">
        <input
          className="input"
          placeholder="Pseudo, n° de facture, pi_…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Chercher un paiement"
        />
        <select
          className="input"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Statut"
        >
          <option value="">Tous les statuts</option>
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder="Raison d’un remboursement (au journal)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-label="Raison du remboursement"
        />
      </div>
      {message && <p className="panel">{message}</p>}
      {error && <p className="error">{error}</p>}
      <DataTable
        columns={[
          { key: 'id', label: 'N°', sortable: true },
          {
            key: 'username',
            label: 'Joueur',
            value: (r) => r.username ?? '(supprimé)',
            sortable: true,
          },
          { key: 'cents', label: 'Montant', value: (r) => formatEuros(r.cents) },
          { key: 'octets', label: 'Octets', sortable: true },
          {
            key: 'status',
            label: 'Statut',
            value: (r) => STATUS[r.status] ?? r.status,
            sortable: true,
          },
          {
            key: 'refunded',
            label: 'Remboursé',
            value: (r) => (r.refundedCents ? formatEuros(r.refundedCents) : '—'),
            wide: true,
          },
          { key: 'invoice', label: 'Facture', value: (r) => r.invoiceNumber ?? '—', wide: true },
          {
            key: 'country',
            label: 'Pays',
            value: (r) => [r.billingCountry, r.cardCountry].filter(Boolean).join(' / ') || '—',
            wide: true,
          },
          { key: 'minor', label: '−18', value: (r) => (r.minor ? 'oui' : ''), wide: true },
          {
            key: 'date',
            label: 'Date',
            value: (r) => new Date(r.paidAt ?? r.createdAt).toLocaleString('fr-FR'),
            sortable: true,
          },
          {
            key: 'act',
            label: '',
            render: (r) =>
              can('payments.write') && ['paid', 'partially_refunded'].includes(r.status) ? (
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  disabled={reason.trim().length < 5}
                  onClick={() => void refund(r)}
                >
                  Rembourser
                </button>
              ) : null,
          },
        ]}
        rows={rows}
        rowKey={(r) => String(r.id)}
        csvName="paiements.csv"
        empty="Aucun paiement."
      />
    </div>
  );
}

/** Date ISO → valeur d'un champ `datetime-local` (heure locale du navigateur). */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

function saleLabel(o: Offer): string {
  const f = (iso: string) =>
    new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  if (o.availableFrom && o.availableUntil)
    return `du ${f(o.availableFrom)} au ${f(o.availableUntil)}`;
  if (o.availableFrom) return `dès le ${f(o.availableFrom)}`;
  if (o.availableUntil) return `jusqu’au ${f(o.availableUntil)}`;
  return 'sans limite';
}

/** Aperçu de l'objet tel que le joueur le verra. */
function OfferPreview({
  kind,
  refCode,
  name,
  slot,
}: {
  kind: ShopOfferKind;
  refCode: string;
  name: string;
  slot?: string;
}) {
  if (!refCode) return <span className="muted small">Choisis un objet.</span>;
  if (kind === 'pix') {
    return <Pix size={4} still outfit={{ [slot ?? 'head']: refCode }} label={name} />;
  }
  if (kind === 'title') return <strong>« {refCode} »</strong>;
  const ref = shopCosmeticRef(kind, refCode);
  if (kind === 'avatar') return <Avatar avatar={ref} color="#4FE3D1" size={72} label={name} />;
  if (kind === 'frame') {
    return (
      <FramedAvatar refId={ref}>
        <Avatar avatar="logo" color="#4FE3D1" size={64} />
      </FramedAvatar>
    );
  }
  if (kind === 'background') {
    return (
      <span className="shop-look-bg" style={{ width: 200, height: 90 }}>
        <ProfileBackdrop refId={ref} />
      </span>
    );
  }
  return (
    <span className="shop-look-back" style={{ width: 80, height: 112 }}>
      <span className="shop-look-back-inner" style={{ transform: 'scale(.3334)' }}>
        <DecorBackOf refId={ref} />
      </span>
    </span>
  );
}

const EMPTY: Offer = {
  id: 0,
  code: '',
  kind: 'frame',
  ref: '',
  name: '',
  priceOctets: 200,
  active: true,
  availableFrom: null,
  availableUntil: null,
};

/** Création (sans `id`) ou modification d'une offre. Type et objet ne changent plus ensuite. */
function OfferForm({
  initial,
  catalog,
  onDone,
  onCancel,
}: {
  initial: Offer;
  catalog: Catalog | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [o, setO] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editing = initial.id !== 0;
  const set = (patch: Partial<Offer>) => setO((x) => ({ ...x, ...patch }));
  const choices = o.kind === 'title' ? null : (catalog?.[o.kind] ?? []);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const common = {
      name: o.name,
      priceOctets: o.priceOctets,
      active: o.active,
      availableFrom: o.availableFrom,
      availableUntil: o.availableUntil,
    };
    try {
      if (editing) {
        await api(`/admin/payments/offers/${o.code}`, { method: 'PUT', body: common });
      } else {
        await api('/admin/payments/offers', {
          method: 'POST',
          body: { ...common, code: o.code, kind: o.kind, ref: o.ref },
        });
      }
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="admin-form panel offer-form" data-testid="offer-form">
      <h3>{editing ? `Modifier « ${initial.name} »` : 'Nouvelle offre'}</h3>
      <div className="offer-form-grid">
        <div className="offer-form-fields">
          <label className="field">
            <span>Type</span>
            <select
              value={o.kind}
              disabled={editing}
              onChange={(e) => set({ kind: e.target.value as ShopOfferKind, ref: '' })}
              data-testid="offer-kind"
            >
              {SHOP_OFFER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SHOP_OFFER_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{o.kind === 'title' ? 'Texte du titre' : 'Objet'}</span>
            {choices ? (
              <select
                value={o.ref}
                disabled={editing}
                onChange={(e) => {
                  const pick = choices.find((c) => c.code === e.target.value);
                  set({ ref: e.target.value, name: o.name || pick?.name || '' });
                }}
                data-testid="offer-ref"
              >
                <option value="">Choisir…</option>
                {choices.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={o.ref}
                maxLength={40}
                disabled={editing}
                onChange={(e) => set({ ref: e.target.value })}
                data-testid="offer-ref"
              />
            )}
          </label>
          {o.kind === 'pix' && (
            <p className="muted small">
              Tenues « boutique » seulement (jamais celles du passe ou d’une saison). Pour en
              dessiner une nouvelle : page Pix.
            </p>
          )}
          <label className="field">
            <span>Code (minuscules, chiffres, tirets)</span>
            <input
              value={o.code}
              disabled={editing}
              pattern="[a-z0-9-]{2,40}"
              onChange={(e) => set({ code: e.target.value })}
              data-testid="offer-code"
            />
          </label>
          <label className="field">
            <span>Nom affiché</span>
            <input
              value={o.name}
              maxLength={80}
              onChange={(e) => set({ name: e.target.value })}
              data-testid="offer-name"
            />
          </label>
          <label className="field">
            <span>Prix en Octets</span>
            <input
              type="number"
              min={1}
              max={100000}
              value={o.priceOctets}
              onChange={(e) => set({ priceOctets: Number(e.target.value) })}
              data-testid="offer-price"
            />
          </label>
          <label className="field">
            <span>En vente à partir du (vide = tout de suite)</span>
            <input
              type="datetime-local"
              value={toLocalInput(o.availableFrom)}
              onChange={(e) => set({ availableFrom: fromLocalInput(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Jusqu’au (vide = sans fin)</span>
            <input
              type="datetime-local"
              value={toLocalInput(o.availableUntil)}
              onChange={(e) => set({ availableUntil: fromLocalInput(e.target.value) })}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={o.active}
              onChange={(e) => set({ active: e.target.checked })}
            />
            <span>Active</span>
          </label>
        </div>
        <div className="offer-form-preview" aria-label="Aperçu">
          <OfferPreview
            kind={o.kind}
            refCode={o.ref}
            name={o.name}
            slot={catalog?.pix.find((p) => p.code === o.ref)?.slot}
          />
          <span className="small">{o.name || '…'}</span>
          <span className="muted small">{o.priceOctets.toLocaleString('fr-FR')} Octets</span>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy || !o.code || !o.ref || o.name.trim().length < 2}
          onClick={() => void submit()}
          data-testid="offer-save"
        >
          {editing ? 'Enregistrer' : 'Créer l’offre'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  );
}

function OffersTab() {
  const { can } = useSession();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [editing, setEditing] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ offers: Offer[]; catalog: Catalog }>('/admin/payments/offers').then(
        (r) => {
          setOffers(r.offers);
          setCatalog(r.catalog);
        },
        (e) => setError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const toggle = async (o: Offer) => {
    try {
      await api(`/admin/payments/offers/${o.code}`, {
        method: 'PUT',
        body: { name: o.name, priceOctets: o.priceOctets, active: !o.active },
      });
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const write = can('payments.write');
  return (
    <div data-testid="payments-offers">
      <p className="muted small">
        Objets fixes seulement (tenues de Pix hors saison, titres, avatars animés, cadres, fonds,
        dos de carte) : jamais de pack, jamais de hasard.
      </p>
      {error && <p className="error">{error}</p>}
      {write && !editing && (
        <button
          type="button"
          className="btn"
          onClick={() => setEditing(EMPTY)}
          data-testid="offer-new"
        >
          Nouvelle offre
        </button>
      )}
      {editing && (
        <OfferForm
          key={editing.code || 'new'}
          initial={editing}
          catalog={catalog}
          onCancel={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      <DataTable
        columns={[
          { key: 'code', label: 'Code' },
          {
            key: 'kind',
            label: 'Type',
            value: (r) => SHOP_OFFER_KIND_LABELS[r.kind] ?? r.kind,
          },
          { key: 'name', label: 'Nom' },
          { key: 'priceOctets', label: 'Prix (Octets)', sortable: true },
          { key: 'availableUntil', label: 'Vente', value: (r) => saleLabel(r) },
          {
            key: 'active',
            label: 'En vente',
            render: (r) =>
              write ? (
                <span className="row">
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    onClick={() => void toggle(r)}
                  >
                    {r.active ? 'Oui (retirer)' : 'Non (remettre)'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    onClick={() => setEditing(r)}
                    data-testid={`offer-edit-${r.code}`}
                  >
                    Modifier
                  </button>
                </span>
              ) : r.active ? (
                'Oui'
              ) : (
                'Non'
              ),
          },
        ]}
        rows={offers}
        rowKey={(r) => r.code}
      />
    </div>
  );
}

/** Dashboard → Paiements (chantier B, Octets) : admins seulement. */
export function PaymentsPage() {
  return (
    <section className="admin admin-page" data-testid="payments-page">
      <h1>Paiements</h1>
      <Tabs
        label="Paiements"
        tabs={[
          { key: 'vue', label: 'Vue d’ensemble', render: () => <OverviewTab /> },
          { key: 'paiements', label: 'Paiements', render: () => <PaymentsTab /> },
          { key: 'offres', label: 'Offres en Octets', render: () => <OffersTab /> },
        ]}
      />
    </section>
  );
}
