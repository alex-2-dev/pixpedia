import { describe, expect, it } from 'vitest';
import { mailHtml } from './mailer';

describe('email HTML (logo du 25/10)', () => {
  it('logo fond clair en PNG absolu, alt Pixpedia, liens et texte échappé', () => {
    const html = mailHtml(
      'Salut <toi> !\n\nConfirme ici : https://jeu.test/pixpedia/verifier?jeton=abc',
      'https://jeu.test/pixpedia/',
    );
    expect(html).toContain(
      '<img src="https://jeu.test/pixpedia/brand/pixpedia-logo-fond-clair.png" alt="Pixpedia"',
    );
    expect(html).toContain('Salut &lt;toi&gt; !');
    expect(html).toContain('<a href="https://jeu.test/pixpedia/verifier?jeton=abc"');
  });
  it('sans adresse publique : pas de logo cassé', () => {
    expect(mailHtml('Bonjour', undefined)).not.toContain('<img');
  });
});
