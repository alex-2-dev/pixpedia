/** « 20 décembre 2026 » depuis « 2026-12-20 ». */
export const dateFr = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** « 1 234,5 ». */
export const nombre = (n: number, digits = 0) =>
  n.toLocaleString('fr-FR', { maximumFractionDigits: digits });

/** Part (0 à 1) en pourcentage : « 22,6 % ». */
export const pourcent = (p: number, digits = 1) => `${nombre(p * 100, digits)} %`;

/** Chance d'avoir au moins une réussite en `n` essais indépendants. */
export const auMoinsUne = (p: number, n: number) => 1 - (1 - p) ** n;
