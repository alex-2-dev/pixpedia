import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createSettings } from '@pixpedia/db';
import {
  FAMILY_KEYS,
  FAMILY_LABELS,
  parseEconomyValue,
  seededRandom,
  duelHealth,
  suggestCostOverrides,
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
 *   --suggest-costs                 (+1 de coût aux cartes les plus fortes : plusieurs seuils comparés)
 *   --apply-costs 0.9               (enregistre duel.costOverrides pour ce centile, global)
 *   --health                        (bilan du combat v2 : postures, durée, rareté, familles)
 */
const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '100000' },
    seed: { type: 'string', default: '1' },
    season: { type: 'string' },
    rules: { type: 'string' },
    'suggest-costs': { type: 'boolean', default: false },
    'apply-costs': { type: 'string' },
    health: { type: 'boolean', default: false },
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
  // Corrections de coût : comparaison de plusieurs seuils (familles, durée), puis enregistrement.
  if (values['suggest-costs'] || values['apply-costs']) {
    const base = rows.map((r) => ({
      ...cards.find((c) => c.cardId === r.id)!,
      cost: rules.costs[r.rarity],
    }));
    const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
    if (values['apply-costs']) {
      const p = Number(values['apply-costs']);
      if (!(p > 0 && p < 1)) throw new Error('--apply-costs : un centile entre 0 et 1 (ex. 0.9)');
      const o = suggestCostOverrides(base, p);
      await db.execute(sql`
        insert into economy_config (season_id, key, value, updated_at)
        values (null, 'duel.costOverrides', ${JSON.stringify(o)}::jsonb, now())
        on conflict (coalesce(season_id, 0), key) do update set value = excluded.value, updated_at = now()
      `);
      await db.execute(sql`
        insert into moderation_log (admin_id, action, details)
        values (null, 'economy', ${JSON.stringify({ key: 'duel.costOverrides', cards: Object.keys(o).length, percentile: p, by: 'sim:duel' })}::jsonb)
      `);
      console.log(
        `duel.costOverrides enregistré : ${Object.keys(o).length} cartes à +1 (centile ${p}).`,
      );
    } else {
      for (const p of [1, 0.95, 0.9, 0.85, 0.8]) {
        const o = p === 1 ? {} : suggestCostOverrides(base, p);
        const pool = base.map((c) => ({ ...c, cost: o[String(c.cardId)] ?? c.cost }));
        const s = simulateDuels({
          pool,
          rules,
          games: Number(values.games),
          rng: seededRandom(Number(values.seed)),
        });
        const fams = FAMILY_KEYS.map((f) => s.families[f].winRate);
        console.log(
          `${p === 1 ? 'sans correction' : `centile ${p}`} : ${Object.keys(o).length} cartes à +1 · familles ${pct(Math.min(...fams))} à ${pct(Math.max(...fams))} (${FAMILY_KEYS.map((f) => `${FAMILY_LABELS[f].split(' ')[0]} ${pct(s.families[f].winRate)}`).join(', ')}) · VIT ${pct(s.fasterDeckWinRate)}`,
        );
      }
    }
    process.exit(0);
  }
  if (values.health) {
    const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
    const started = Date.now();
    const h = duelHealth({
      pool: cards,
      rules,
      games: Number(values.games),
      rng: seededRandom(Number(values.seed)),
    });
    const ok = (good: boolean) => (good ? '✓' : '✗');
    const stub = Math.max(h.stubborn.attack, h.stubborn.parry, h.stubborn.charge);
    const share = Object.values(h.positionShare);
    console.log(
      `Bilan du combat v2 : ${values.games} duels par mesure (${Math.round((Date.now() - started) / 1000)} s)`,
    );
    console.log(
      `${ok(stub < 0.35)} Une seule posture contre le Difficile (< 35 %) : attaque ${pct(h.stubborn.attack)} · parade ${pct(h.stubborn.parry)} · charge ${pct(h.stubborn.charge)}`,
    );
    console.log(
      `${ok(share.every((x) => x >= 0.25 && x <= 0.45))} Postures du Difficile (25 à 45 %) : attaque ${pct(h.positionShare.attack)} · parade ${pct(h.positionShare.parry)} · charge ${pct(h.positionShare.charge)}`,
    );
    console.log(
      `${ok(h.turns.p50 >= 10 && h.turns.p50 <= 13)} Tours (médiane 10 à 13) : moyenne ${h.turns.mean.toFixed(1).replace('.', ',')}, médiane ${h.turns.p50}, 90 % ${h.turns.p90} · environ ${Math.round(h.durationSeconds / 60)} min`,
    );
    console.log(
      `${ok(h.turnLimitShare < 0.05)} Au dernier tour (< 5 %) : ${pct(h.turnLimitShare)}`,
    );
    console.log(`${ok(h.drawShare < 0.03)} Matchs nuls (< 3 %) : ${pct(h.drawShare)}`);
    console.log(
      `${ok(Math.abs(h.mirrorSide0 - 0.5) <= 0.02)} Miroir, joueur 0 (50 % ± 2) : ${pct(h.mirrorSide0)}`,
    );
    console.log(
      `${ok(h.strongVsStarter >= 0.6 && h.strongVsStarter <= 0.7)} Deck Boss+ contre deck Bonus et Combo (60 à 70 %) : ${pct(h.strongVsStarter)}`,
    );
    console.log(
      `${ok(h.familyEdge >= 0.58 && h.familyEdge <= 0.6)} Avantage de famille (58 à 60 %) : ${pct(h.familyEdge)}`,
    );
    console.log(
      `${ok(h.retreatGames >= 0.2 && h.retreatGames <= 0.4)} Duels avec une relève (20 à 40 %) : ${pct(h.retreatGames)}`,
    );
    process.exit(0);
  }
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
