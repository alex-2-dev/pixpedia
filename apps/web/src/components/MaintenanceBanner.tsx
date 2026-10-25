import { useEffect, useState } from 'react';
import { api } from '../api';
import { Pix } from '../pix/Pix';
import { t } from '../pix/i18n';

/** Message de maintenance réglé dans le dashboard (page Configuration), relu toutes les 5 minutes. */
export function MaintenanceBanner() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      api<{ maintenance: string | null }>('/site/notice').then(
        (r) => setMessage(r.maintenance),
        () => undefined,
      );
    void load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, []);
  if (!message) return null;
  return (
    <div className="maintenance-banner" role="status" data-testid="maintenance-banner">
      <Pix mood="thinking" size={2} still />
      <span>
        {message}
        <span> · {t('pix.maintenance')}</span>
      </span>
    </div>
  );
}
