import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createSettings } from '@pixpedia/db';
import {
  FAMILY_KEYS,
  FAMILY_LABELS,
  parseEconomyValue,
  seededRandom,
  simulateDuels,
  type DuelCard,
  type Family,
  type Rarity,
} from '@pixpedia/shared';

/**
 * `pnpm sim:duel` (spec §23.0, avant la mise en ligne) : duels entre bots sur les vraies cartes
 * (jeux connus de la série en cours), avec les règles de `duel.rules`. Cibles : aucune famille
 * au-dessus de 53 %, avantage de la VIT raisonnable, durée moyenne de 2 à 4 minutes.
 *
 *   --games 100000 --seed 1 --season <id>
 *   --rules '{"fatigueFromTurn":6}'   (réglages de duel.rules à essayer, sans rien enregistrer)
 */
const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '100000' },
    seed: { type: 'string', default: '1' },
    season: { type: 'string' },
    rules: { type: 'string' },
  },
});

const { db, pool } = createDb();
try {
  const eco = await createSettings(db).economy(values.season ? Number(values.season) : null);
  const tried = values.rules ? (JSON.parse(values.rules) as Record<string, unknown>) : {};
  const parsed = parseEconomyValue('duel.rules', { ...eco['duel.rules'], ...tried });
  if (!parsed.ok) throw new Error(`--rules : ${parsed.error}`);
  const rules = parsed.value;
  const overrides = eco['duel.costOverrides'];
  const { rows } = await db.execute<{
    id: number;
    rarity: Rarity;
    family: Family;
    atk: number;
    def: number;
    hp: number;
    spd: number;
  }>(sql`
    select c.id, c.rarity, c.family, c.atk, c.def, c.hp, c.spd
    from cards c join games g on g.id = c.game_id
    where c.series_id = (select id from series order by id desc limit 1)
      and g.status = 'eligible' and g.is_known and g.edition_parent_id is null
      and coalesce(g.game_type, 0) not in (1, 2, 4)
  `);
  const cards: DuelCard[] = rows.map((r) => ({
    cardId: r.id,
    rarity: r.rarity,
    family: r.family,
    atk: r.atk,
    def: r.def,
    hp: r.hp,
    spd: r.spd,
    cost: overrides[String(r.id)] ?? rules.costs[r.rarity],
  }));
  const games = Number(values.games);
  console.log(
    `Simulation : ${games} duels entre bots, ${cards.length} cartes jouables, graine ${values.seed}.`,
  );
  const started = Date.now();
  const s = simulateDuels({ pool: cards, rules, games, rng: seededRandom(Number(values.seed)) });
  const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
  const min = (sec: number) => `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')}`;
  console.log(`(${Math.round((Date.now() - started) / 1000)} s)\n`);
  console.log(
    `Joueur 0 (pose simultanée, cible 50 %) : ${pct(s.side0WinRate)} · matchs nuls : ${pct(s.draws / s.games)}`,
  );
  console.log(
    `Tours : moyenne ${s.turns.mean.toFixed(1).replace('.', ',')}, médiane ${s.turns.p50} (10 % : ${s.turns.p10}, 90 % : ${s.turns.p90})`,
  );
  console.log(
    `Durée estimée (cible 2 à 4 min) : ${min(s.durationSeconds.fast)} (pose en 3 s) · ${min(s.durationSeconds.typical)} (6 s) · ${min(s.durationSeconds.slow)} (${rules.poseSeconds} s)`,
  );
  console.log(
    `Fins : ${Object.entries(s.reasons)
      .map(
        ([k, n]) =>
          `${k === 'out_of_cards' ? 'plus de cartes' : k === 'turn_limit' ? 'limite de tours' : k} ${pct(n / s.games)}`,
      )
      .join(' · ')}`,
  );
  console.log(`Deck le plus rapide (VIT moyenne) : ${pct(s.fasterDeckWinRate)} de victoires`);
  console.log('\nFamilles (decks à thème, cible ≤ 53 %)');
  for (const f of FAMILY_KEYS) {
    const r = s.families[f];
    console.log(
      `  ${FAMILY_LABELS[f].padEnd(18)} ${pct(r.winRate).padStart(7)}  ${r.winRate > 0.53 ? '⚠ au-dessus' : ''}`,
    );
  }
  console.log(
    s.overpowered.length
      ? `\nCartes au-dessus de 55 % (500 duels au moins) : ${s.overpowered
          .slice(0, 20)
          .map((c) => `#${c.cardId} ${pct(c.winRate)} (${c.games})`)
          .join(' · ')}`
      : '\nAucune carte au-dessus de 55 % sur 500 duels.',
  );
} finally {
  await pool.end();
}
