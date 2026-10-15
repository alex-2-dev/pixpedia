import {
  resolveEconomy,
  resolveFlags,
  type EconomyConfig,
  type FeatureFlags,
} from '@pixpedia/shared';
import type { Db } from './client';
import { economyConfig, featureFlags } from './schema';

/**
 * Lecture des feature flags et des réglages d'économie, partagée par l'API et le worker.
 * Petit cache en mémoire : un changement fait dans le back-office s'applique en quelques
 * secondes partout, sans redéployer et sans relire la base à chaque requête.
 */
export interface Settings {
  flags(): Promise<FeatureFlags>;
  economy(seasonId?: number | null): Promise<EconomyConfig>;
  /** À appeler après une écriture du back-office, pour l'appliquer tout de suite dans ce processus. */
  invalidate(): void;
}

export function createSettings(db: Db, ttlMs = 5000, now = () => Date.now()): Settings {
  let flagsCache: { at: number; value: Promise<FeatureFlags> } | null = null;
  let rowsCache: {
    at: number;
    value: Promise<{ key: string; value: unknown; seasonId: number | null }[]>;
  } | null = null;
  const fresh = (c: { at: number } | null) => c !== null && now() - c.at < ttlMs;

  return {
    flags() {
      if (!fresh(flagsCache)) {
        const value = db.select().from(featureFlags).then(resolveFlags);
        // Une erreur de lecture n'est pas gardée en cache.
        value.catch(() => (flagsCache = null));
        flagsCache = { at: now(), value };
      }
      return flagsCache!.value;
    },
    async economy(seasonId = null) {
      if (!fresh(rowsCache)) {
        const value = db
          .select({
            key: economyConfig.key,
            value: economyConfig.value,
            seasonId: economyConfig.seasonId,
          })
          .from(economyConfig)
          // Une vraie promesse : une requête Drizzle se relancerait à chaque `await`.
          .then((rows) => rows);
        value.catch(() => (rowsCache = null));
        rowsCache = { at: now(), value };
      }
      return resolveEconomy(await rowsCache!.value, seasonId).config;
    },
    invalidate() {
      flagsCache = null;
      rowsCache = null;
    },
  };
}
