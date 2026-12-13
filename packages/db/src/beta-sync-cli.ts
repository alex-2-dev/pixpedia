import pg from 'pg';
import { createBetaSeasonCopies, keepBetaData } from './beta-sync';

/**
 * Étape « garder les données de la bêta » de `deploy/beta-sync.sh` (lancée dans le conteneur de la
 * bêta) : `BETA_OLD_URL` = base bêta en service, `BETA_NEXT_URL` = copie neuve du jeu (…_next).
 */
const oldUrl = process.env.BETA_OLD_URL;
const nextUrl = process.env.BETA_NEXT_URL;
if (!oldUrl || !nextUrl) throw new Error('BETA_OLD_URL et BETA_NEXT_URL sont obligatoires');
if (process.env.PIXPEDIA_ENV !== 'beta')
  throw new Error('à lancer dans la pile de la bêta seulement');

const oldPool = new pg.Pool({ connectionString: oldUrl, max: 1 });
const nextPool = new pg.Pool({ connectionString: nextUrl, max: 1 });
try {
  const report = await keepBetaData(oldPool, nextPool);
  if (Object.keys(report.dropped).length)
    console.log(`[beta-sync] abandonné (joueur effacé du jeu) : ${JSON.stringify(report.dropped)}`);
  // Saisons ouvertes en bêta sur le jeu depuis la dernière synchro : copie de test.
  await createBetaSeasonCopies(nextPool);
} finally {
  await oldPool.end();
  await nextPool.end();
}
