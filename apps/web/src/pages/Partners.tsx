import { PARTNER_SECTIONS, PARTNERS, type Partner } from './partners-data';

const CONTACT = 'contact@alex2.fr';

function PartnerLink({ partner }: { partner: Partner }) {
  return (
    <a href={partner.url} target="_blank" rel="noreferrer">
      {partner.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
    </a>
  );
}

/** Page Partenaires (15/12) : partenaires principaux en haut, puis boutiques et autres. */
export function Partners() {
  const main = PARTNERS.filter((p) => p.category === 'main');
  return (
    <article className="panel partners">
      <h1>Partenaires</h1>
      <p className="muted">Ceux qui rendent Pixpedia possible.</p>

      <h2 className="partners__label px-label">Partenaires principaux</h2>
      <ul className="partners__main">
        {main.map((p) => (
          <li key={p.name} className="partners__hero">
            <span className="partners__name">{p.name}</span>
            <p>{p.description}</p>
            <PartnerLink partner={p} />
          </li>
        ))}
      </ul>

      {PARTNER_SECTIONS.map((section) => {
        const list = PARTNERS.filter((p) => p.category === section.category);
        return (
          <section key={section.category} className="partners__section">
            <h2>{section.title}</h2>
            {list.length === 0 ? (
              <p className="muted">
                Bientôt ici. Tu tiens une boutique ou un projet qui colle à Pixpedia ? Écris-nous à{' '}
                <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
              </p>
            ) : (
              <ul className="partners__list">
                {list.map((p) => (
                  <li key={p.name}>
                    <strong>{p.name}</strong>
                    {p.city && <span className="muted"> · {p.city}</span>}
                    <p>{p.description}</p>
                    <PartnerLink partner={p} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </article>
  );
}
