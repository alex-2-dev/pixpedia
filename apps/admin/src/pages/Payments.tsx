import { useCallback, useEffect, useState } from 'react';
import { formatEuros } from '@pixpedia/shared';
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
  kind: string;
  ref: string;
  name: string;
  priceOctets: number;
  active: boolean;
}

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

function OffersTab() {
  const { can } = useSession();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ offers: Offer[] }>('/admin/payments/offers').then(
        (r) => setOffers(r.offers),
        (e) => setError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const save = async (o: Offer) => {
    try {
      await api(`/admin/payments/offers/${o.code}`, {
        method: 'PUT',
        body: { name: o.name, priceOctets: o.priceOctets, active: o.active },
      });
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div data-testid="payments-offers">
      <p className="muted small">
        Objets fixes seulement (tenues de Pix hors saison, titres) : jamais de pack, jamais de
        hasard.
      </p>
      {error && <p className="error">{error}</p>}
      <DataTable
        columns={[
          { key: 'code', label: 'Code' },
          {
            key: 'kind',
            label: 'Type',
            value: (r) => (r.kind === 'pix' ? 'Tenue de Pix' : 'Titre'),
          },
          { key: 'name', label: 'Nom' },
          { key: 'priceOctets', label: 'Prix (Octets)', sortable: true },
          {
            key: 'active',
            label: 'En vente',
            render: (r) =>
              can('payments.write') ? (
                <button
                  type="button"
                  className="btn btn-small btn-ghost"
                  onClick={() => void save({ ...r, active: !r.active })}
                >
                  {r.active ? 'Oui (retirer)' : 'Non (remettre)'}
                </button>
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
