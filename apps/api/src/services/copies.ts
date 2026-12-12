/**
 * Transfert d'exemplaires entre joueurs (échanges, marché, dons) : le service commun vit dans
 * `@pixpedia/db` (`card-transfer.ts`), partagé avec les dons de l'équipe (dashboard et CLI).
 */
export { giveCopy, takeCopy } from '@pixpedia/db';
