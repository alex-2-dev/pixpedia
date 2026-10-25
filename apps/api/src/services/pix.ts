import { sql } from 'drizzle-orm';
import type { Db } from '@pixpedia/db';
import {
  PIX_CATALOG,
  PIX_FREE_MOODS,
  PIX_MOODS,
  PIX_OUTFITS_BY_CODE,
  PIX_SLOTS,
  SPECIAL_ACHIEVEMENTS,
  specialKey,
  type PixChoice,
  type PixMood,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

type Exec = Pick<Db, 'execute'>;

const SECRET_METRICS = SPECIAL_ACHIEVEMENTS.filter((a) => a.secret).map((a) => specialKey(a.code));

/**
 * « Mon Pix » (décision du 25/10) : tenues et expressions gagnées en jouant (jamais vendues,
 * jamais échangées, jamais dans un pack). L'obtention se vérifie sur les données du jeu
 * (`syncPixItems`, à l'ouverture de « Mon Pix » et du profil) : rien ne se perd si une action
 * a eu lieu avant la sortie d'une tenue.
 */

/** Tenues livrées par le code : ajoutées si absentes (jamais d'écrasement du dashboard). */
export async function seedPixItems(db: Exec): Promise<number> {
  let added = 0;
  for (const c of PIX_CATALOG) {
    const o = PIX_OUTFITS_BY_CODE.get(c.code);
    const { rows } = await db.execute(sql`
      insert into pix_items (code, slot, name, grid, effect, source)
      values (${c.code}, ${c.slot}, ${c.name}, ${sql.param(o ? [...o.grid] : [])}::text[],
        ${o?.effect ?? null}, ${c.source})
      on conflict (code) do nothing returning id
    `);
    added += rows.length;
  }
  return added;
}

/** Condition SQL d'obtention d'une source pour `userId` (vrai / faux). */
function condition(source: string, userId: number) {
  let m: RegExpExecArray | null;
  if ((m = /^pass:([a-z0-9-]+):(\d+)$/.exec(source))) {
    return sql`exists (select 1 from user_seasons us join seasons s on s.id = us.season_id
      where us.user_id = ${userId} and s.theme_slug = ${m[1]!} and us.tier >= ${Number(m[2])})`;
  }
  if ((m = /^hof:(\d+)$/.exec(source))) {
    return sql`(select count(distinct uc.card_id) from user_cards uc join cards c on c.id = uc.card_id
      where uc.user_id = ${userId} and c.rarity = 'hof') >= ${Number(m[1])}`;
  }
  if (source === 'first_hof') {
    return sql`exists (select 1 from user_cards uc join cards c on c.id = uc.card_id
      where uc.user_id = ${userId} and c.rarity = 'hof')`;
  }
  if (source === 'tutorial') {
    return sql`exists (select 1 from users where id = ${userId} and tutorial_duel_done_at is not null)`;
  }
  if ((m = /^beta:(S\d+)$/.exec(source))) {
    // A joué la saison (avant la remise à zéro), en garde un cosmétique, ou s'était pré-inscrit.
    return sql`(exists (select 1 from user_seasons us join seasons s on s.id = us.season_id
        where us.user_id = ${userId} and s.code = ${m[1]!} and us.packs_opened > 0)
      or exists (select 1 from user_cosmetics where user_id = ${userId}
        and (cosmetic_ref like ${`${m[1]!}:%`} or cosmetic_ref like 'prereg:%')))`;
  }
  if (source === 'clan') {
    return sql`exists (select 1 from clan_members where user_id = ${userId})`;
  }
  if ((m = /^event:([A-Z0-9-]+)$/.exec(source))) {
    return sql`exists (select 1 from event_participants p join events e on e.id = p.event_id
      where p.user_id = ${userId} and e.code = ${m[1]!})`;
  }
  if ((m = /^quest:([a-z0-9_]+)$/.exec(source))) {
    return sql`exists (select 1 from user_quests where user_id = ${userId} and code = ${m[1]!})`;
  }
  if (source === 'secret') {
    return sql`exists (select 1 from user_achievements where user_id = ${userId}
      and metric = any(${sql.param(SECRET_METRICS)}::text[]))`;
  }
  if (source === 'season_set') {
    return sql`exists (select 1 from user_seasons where user_id = ${userId} and completed_at is not null)`;
  }
  return null;
}

/** Donne les tenues et expressions dont la condition est remplie (une fois chacune). */
export async function syncPixItems(db: Exec, userId: number, now: Date): Promise<string[]> {
  const { rows } = await db.execute<{ id: number; code: string; source: string }>(sql`
    select i.id, i.code, i.source from pix_items i
    where i.active and i.source <> 'admin'
      and not exists (select 1 from user_pix_items u where u.user_id = ${userId} and u.item_id = i.id)
  `);
  const granted: string[] = [];
  for (const r of rows) {
    const cond = condition(r.source, userId);
    if (!cond) continue;
    const { rows: ok } = await db.execute<{ ok: boolean }>(sql`select (${cond}) as ok`);
    if (!ok[0]?.ok) continue;
    await db.execute(sql`
      insert into user_pix_items (user_id, item_id, obtained_at)
      values (${userId}, ${r.id}, ${now.toISOString()}::timestamptz) on conflict do nothing
    `);
    granted.push(r.code);
  }
  return granted;
}

export type PixItemView = {
  code: string;
  slot: string;
  name: string;
  grid: string[];
  effect: string | null;
};

/** Apparence publique de Pix de plusieurs joueurs (profil, membres de clan, image du bot). */
export async function pixLooks(db: Exec, userIds: readonly number[]) {
  const out = new Map<
    number,
    { outfit: Record<string, PixItemView>; mood: PixMood; clanColor: string | null }
  >();
  if (!userIds.length) return out;
  const { rows } = await db.execute<{
    user_id: number;
    profile_mood: string | null;
    clan_color: string | null;
    items: PixItemView[] | null;
  }>(sql`
    select u.id as user_id, p.profile_mood,
      (select c.emblem_color from clan_members m join clans c on c.id = m.clan_id where m.user_id = u.id) as clan_color,
      (select json_agg(json_build_object('code', i.code, 'slot', i.slot, 'name', i.name, 'grid', i.grid, 'effect', i.effect))
         from pix_items i where i.id in (p.head, p.face, p.body, p.hand, p.aura) and i.active) as items
    from users u left join user_pix p on p.user_id = u.id
    where u.id = any(${sql.param([...userIds])}::int[])
  `);
  for (const r of rows) {
    out.set(Number(r.user_id), {
      outfit: Object.fromEntries((r.items ?? []).map((i) => [i.slot, i])),
      mood: (PIX_MOODS as readonly string[]).includes(r.profile_mood ?? '')
        ? (r.profile_mood as PixMood)
        : 'neutral',
      clanColor: r.clan_color,
    });
  }
  return out;
}

/** « Mon Pix » : tenues obtenues, choix en cours, expressions débloquées. */
export async function myPix(db: Db, userId: number, now: Date) {
  await syncPixItems(db, userId, now);
  const { rows: owned } = await db.execute<PixItemView & { obtained_at: Date }>(sql`
    select i.code, i.slot, i.name, i.grid, i.effect, u.obtained_at from user_pix_items u
    join pix_items i on i.id = u.item_id where u.user_id = ${userId} and i.active
    order by u.obtained_at
  `);
  const look = (await pixLooks(db, [userId])).get(userId)!;
  const moodItems = new Set(owned.filter((i) => i.slot === 'mood').map((i) => i.code));
  return {
    items: owned.filter((i) => i.slot !== 'mood'),
    equipped: Object.fromEntries(PIX_SLOTS.map((s) => [s, look.outfit[s]?.code ?? null])),
    profileMood: look.mood,
    clanColor: look.clanColor,
    moods: PIX_MOODS.map((m) => ({
      mood: m,
      unlocked: PIX_FREE_MOODS.includes(m) || moodItems.has(`mood_${m}`),
    })),
  };
}

/** Enregistre « Mon Pix » : refuse une tenue non obtenue ou une expression verrouillée. */
export async function savePix(db: Db, userId: number, choice: PixChoice, now: Date) {
  const mine = await myPix(db, userId, now);
  const ownedBySlot = new Map(mine.items.map((i) => [i.code, i.slot]));
  const ids: Record<string, number | null> = {};
  for (const slot of PIX_SLOTS) {
    const code = choice[slot];
    if (code === null) {
      ids[slot] = null;
      continue;
    }
    if (ownedBySlot.get(code) !== slot) throw new ApiError(409, 'pix_item_not_owned');
    const { rows } = await db.execute<{ id: number }>(
      sql`select id from pix_items where code = ${code}`,
    );
    ids[slot] = rows[0]!.id;
  }
  if (!mine.moods.find((m) => m.mood === choice.profileMood)?.unlocked) {
    throw new ApiError(409, 'pix_mood_locked');
  }
  await db.execute(sql`
    insert into user_pix (user_id, head, face, body, hand, aura, profile_mood, updated_at)
    values (${userId}, ${ids.head}, ${ids.face}, ${ids.body}, ${ids.hand}, ${ids.aura},
      ${choice.profileMood}, ${now.toISOString()}::timestamptz)
    on conflict (user_id) do update set head = excluded.head, face = excluded.face,
      body = excluded.body, hand = excluded.hand, aura = excluded.aura,
      profile_mood = excluded.profile_mood, updated_at = excluded.updated_at
  `);
  return myPix(db, userId, now);
}
