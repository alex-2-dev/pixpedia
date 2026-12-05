/**
 * État de navigation de l'écran d'ouverture (`/ouverture`), dans un module à part : les pages
 * qui lancent une ouverture (accueil, boutique, saison, combat…) n'embarquent pas l'écran
 * d'ouverture lui-même, chargé à la demande.
 *
 * Tout passe par l'état de l'historique, jamais par l'adresse (05/12) : l'URL reste
 * `/ouverture`, sans numéros de tirage ni options. Cet état survit au rechargement de la page et
 * au bouton retour (React Router le garde dans `history.state.usr`).
 */
export interface OpenPackState {
  packTypeId: number;
  /** Payer en éclats un pack standard quand le stock est vide. */
  useShards: boolean;
  /** Pack payé en éclats : « Rejouer » ramène à l'accueil au lieu de rouvrir. */
  paid: boolean;
  /**
   * Une clé d'idempotence par pack, créées au clic et gardées dans l'historique du navigateur :
   * recharger la page rejoue les mêmes tirages au lieu d'ouvrir de nouveaux packs.
   */
  keys: string[];
  /** Reprise de tirages déjà ouverts (ids d'ouverture) ; prioritaire sur `keys`. */
  resume?: number[];
  /** Avec `resume` : aller droit au récapitulatif (« Tout révéler »). */
  recap?: boolean;
}

export function openPackState(
  packTypeId: number,
  {
    count = 1,
    useShards = false,
    paid = useShards,
  }: { count?: number; useShards?: boolean; paid?: boolean } = {},
): OpenPackState {
  return {
    packTypeId,
    useShards,
    paid,
    keys: Array.from({ length: count }, () => crypto.randomUUID()),
  };
}

/** Reprendre des tirages déjà ouverts : `navigate('/ouverture', { state: resumeState(ids) })`. */
export function resumeState(
  openingIds: number[],
  recap = false,
): Pick<OpenPackState, 'resume' | 'recap'> {
  return { resume: openingIds, recap };
}
