import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { AvatarsTab } from './legacy/AvatarsTab';
import {
  Feedback,
  Invites,
  Log,
  Quarantine,
  Reports,
  Review,
  Stats,
  type Summary,
} from './legacy/Backoffice';
import { EventsTab } from './legacy/EventsTab';
import { LinksTab } from './legacy/LinksTab';
import { ReferralsTab } from './legacy/ReferralsTab';
import { SeasonsTab } from './legacy/SeasonsTab';
import { SettingsTab } from './legacy/SettingsTab';
import { TranslationsTab } from './legacy/TranslationsTab';

/**
 * Pages du dashboard qui reprennent les onglets du back-office d'avant, sans perte de fonction.
 * Les pages suivantes de la partie B (fiche joueur, catalogue, économie…) s'y ajoutent.
 */
export function ModerationPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const refresh = useCallback(() => {
    void api<Summary>('/admin/summary').then(setSummary, () => undefined);
  }, []);
  useEffect(refresh, [refresh]);
  return (
    <section className="admin admin-page">
      <h1>Modération</h1>
      <Tabs
        label="Modération"
        tabs={[
          {
            key: 'signalements',
            label: 'Signalements',
            badge: summary?.openReports,
            render: () => <Reports refresh={refresh} />,
          },
          {
            key: 'quarantaine',
            label: 'Quarantaine',
            badge: summary?.quarantine,
            render: () => <Quarantine refresh={refresh} />,
          },
          {
            key: 'revue',
            label: 'Revue Boss et plus',
            badge: summary ? summary.review.total - summary.review.done : null,
            render: () => <Review summary={summary} refresh={refresh} />,
          },
          {
            key: 'photos',
            label: 'Photos de profil',
            badge: summary?.pendingAvatars,
            render: () => <AvatarsTab refresh={refresh} />,
          },
        ]}
      />
    </section>
  );
}

export function PlayersPage() {
  return (
    <section className="admin admin-page">
      <h1>Joueurs</h1>
      <Tabs
        label="Joueurs"
        tabs={[
          { key: 'parrainages', label: 'Parrainages à vérifier', render: () => <ReferralsTab /> },
        ]}
      />
    </section>
  );
}

export function CataloguePage() {
  return (
    <section className="admin admin-page">
      <h1>Catalogue</h1>
      <Tabs
        label="Catalogue"
        tabs={[{ key: 'traductions', label: 'Traductions', render: () => <TranslationsTab /> }]}
      />
    </section>
  );
}

export const SeasonsPage = () => (
  <section className="admin admin-page">
    <h1>Saisons</h1>
    <SeasonsTab />
  </section>
);

export const EventsPage = () => (
  <section className="admin admin-page">
    <h1>Événements</h1>
    <EventsTab />
  </section>
);

export function EconomyPage() {
  return (
    <section className="admin admin-page">
      <h1>Économie</h1>
      <Tabs
        label="Économie"
        tabs={[{ key: 'equilibrage', label: 'Équilibrage', render: () => <Stats /> }]}
      />
    </section>
  );
}

export const DiscordPage = () => (
  <section className="admin admin-page">
    <LinksTab />
  </section>
);

export function BetaPage() {
  const { can } = useSession();
  return (
    <section className="admin admin-page">
      <h1>Bêta</h1>
      <Tabs
        label="Bêta"
        tabs={[
          { key: 'invitations', label: 'Codes d’invitation', render: () => <Invites /> },
          { key: 'retours', label: 'Retours des testeurs', render: () => <Feedback /> },
        ].filter(() => can('beta.read'))}
      />
    </section>
  );
}

export const ConfigPage = () => (
  <section className="admin admin-page">
    <h1>Configuration</h1>
    <SettingsTab />
  </section>
);

export const JournalPage = () => (
  <section className="admin admin-page">
    <h1>Journal</h1>
    <Log />
  </section>
);
