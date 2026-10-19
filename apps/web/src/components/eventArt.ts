/**
 * Visuel d'une carte d'équipe (§18.5) : envoyé dans le dashboard (`/events/art/…`) ou externe.
 * Partagé par la page Événements du jeu et le planificateur du dashboard admin.
 */
export const artSrc = (ref: string) =>
  ref.startsWith('/') ? `${import.meta.env.BASE_URL.replace(/admin\/$/, '')}api${ref}` : ref;
