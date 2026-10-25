import { useCallback, useEffect, useState } from 'react';
import { HelpUnanswered } from './Help';
import { api } from '../api';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { AvatarsTab } from './legacy/AvatarsTab';
import { Feedback, Quarantine, Reports, Review, type Summary } from './legacy/Backoffice';
import { EventsTab } from './legacy/EventsTab';
import { SeasonsTab } from './legacy/SeasonsTab';
import { SettingsTab } from './legacy/SettingsTab';
import {
  BetaCodes,
  BetaResetPanel,
  BetaWaitlist,
  Blocklist,
  JournalSearch,
  Preregistrations,
  SiteConfigPanel,
} from './Site';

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
          {
            key: 'liste-noire',
            label: 'Liste noire et jaquettes',
            render: () => <Blocklist />,
          },
        ]}
      />
    </section>
  );
}

export const SeasonsPage = () => (
  <section className="admin admin-page">
    <h1>Saisons</h1>
    <BetaResetPanel />
    <SeasonsTab />
  </section>
);

export const EventsPage = () => (
  <section className="admin admin-page">
    <h1>Événements</h1>
    <EventsTab />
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
          { key: 'invitations', label: 'Codes d’invitation', render: () => <BetaCodes /> },
          { key: 'attente', label: 'Liste d’attente', render: () => <BetaWaitlist /> },
          { key: 'preinscriptions', label: 'Pré-inscriptions', render: () => <Preregistrations /> },
          { key: 'retours', label: 'Retours des testeurs', render: () => <Feedback /> },
          { key: 'aide', label: 'Questions sans réponse', render: () => <HelpUnanswered /> },
        ].filter(() => can('beta.read'))}
      />
    </section>
  );
}

export const ConfigPage = () => (
  <section className="admin admin-page">
    <h1>Configuration</h1>
    <SiteConfigPanel />
    <h2>Lots et tâches planifiées</h2>
    <SettingsTab />
  </section>
);

export const JournalPage = () => (
  <section className="admin admin-page">
    <h1>Journal</h1>
    <JournalSearch />
  </section>
);
