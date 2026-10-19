import { type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Sous-onglets d'une page du dashboard, gardés dans l'adresse (`?onglet=`). */
export function Tabs({
  tabs,
  label,
}: {
  tabs: { key: string; label: string; badge?: number | null; render: () => ReactNode }[];
  label: string;
}) {
  const [params, setParams] = useSearchParams();
  const current = tabs.find((t) => t.key === params.get('onglet')) ?? tabs[0]!;
  return (
    <>
      {tabs.length > 1 && (
        <nav className="tabs" aria-label={label}>
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              className={t.key === current.key ? 'is-active' : ''}
              aria-pressed={t.key === current.key}
              onClick={() => setParams({ onglet: t.key }, { replace: true })}
            >
              {t.label}
              {t.badge ? <span className="tab-count">{t.badge}</span> : null}
            </button>
          ))}
        </nav>
      )}
      {current.render()}
    </>
  );
}
