import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db, Mailer, Settings } from '@pixpedia/db';
import {
  preregSource,
  preregTiers,
  usernameStillReserved,
  type EconomyConfig,
} from '@pixpedia/shared';
import { ApiError } from '../errors';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(24).toString('base64url');
const cfgOf = async (settings: Settings) =>
  (await settings.economy(null)).preregistration as EconomyConfig['preregistration'];

/**
 * Pré-inscription (retours D1) : réponse identique que l'email soit connu ou non (pas
 * d'énumération) ; un pseudo déjà pris par un compte ou réservé par quelqu'un d'autre est refusé.
 * Email de confirmation (double opt-in) avec le lien de désinscription en un clic.
 */
export async function preregister(
  db: Db,
  mailer: Mailer,
  input: { email: string; username: string; source?: string | null; referralCode?: string | null },
  publicUrl: string,
  now: Date,
): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const { rows: taken } = await db.execute(
    sql`select 1 from users where lower(username) = lower(${input.username}) limit 1`,
  );
  if (taken.length) throw new ApiError(409, 'username_taken');
  const { rows: reserved } = await db.execute(sql`
    select 1 from preregistrations where lower(username) = lower(${input.username}) and email <> ${email}
  `);
  if (reserved.length) throw new ApiError(409, 'username_reserved');

  const confirm = token();
  const unsubscribe = token();
  const { rows } = await db.execute<{ confirmed: boolean }>(sql`
    insert into preregistrations (email, username, source, referral_code, consent_at,
      confirm_token_hash, unsubscribe_token_hash, created_at)
    values (${email}, ${input.username}, ${preregSource(input.source, !!input.referralCode)},
      ${input.referralCode ?? null}, ${now.toISOString()}::timestamptz, ${hash(confirm)},
      ${hash(unsubscribe)}, ${now.toISOString()}::timestamptz)
    on conflict (email) do update set
      username = case when preregistrations.confirmed_at is null then excluded.username else preregistrations.username end,
      confirm_token_hash = case when preregistrations.confirmed_at is null then excluded.confirm_token_hash else preregistrations.confirm_token_hash end,
      unsubscribe_token_hash = excluded.unsubscribe_token_hash
    returning confirmed_at is not null as confirmed
  `);
  const base = publicUrl.replace(/\/$/, '');
  const stop = `${base}/preinscription/desinscription?jeton=${unsubscribe}`;
  await mailer.send({
    to: email,
    subject: rows[0]?.confirmed
      ? 'Pixpedia : tu es déjà pré-inscrit'
      : 'Pixpedia : confirme ta pré-inscription',
    text: [
      'Salut,',
      '',
      ...(rows[0]?.confirmed
        ? ['Ta pré-inscription est déjà confirmée : on t’écrit dès l’ouverture.']
        : [
            `Pour confirmer ta pré-inscription et réserver le pseudo « ${input.username} », ouvre ce lien :`,
            `${base}/preinscription/confirmer?jeton=${confirm}`,
          ]),
      '',
      'Ton email sert seulement à t’envoyer ton invitation au lancement. Il est effacé 6 mois',
      'après l’ouverture si tu ne crées pas de compte.',
      `Te désinscrire en un clic : ${stop}`,
      '',
      'L’équipe Pixpedia',
    ].join('\n'),
  });
}

/** Lien de confirmation : la pré-inscription compte ; le jeton sert ensuite à lier son Discord. */
export async function confirmPreregistration(db: Db, confirmToken: string, now: Date) {
  const { rows } = await db.execute<{ id: number; username: string }>(sql`
    update preregistrations set confirmed_at = coalesce(confirmed_at, ${now.toISOString()}::timestamptz)
    where confirm_token_hash = ${hash(confirmToken)}
    returning id, username
  `);
  if (!rows[0]) throw new ApiError(404, 'prereg_not_found');
  return { id: Number(rows[0].id), username: rows[0].username };
}

/** Pré-inscription d'un jeton de confirmation (Discord en option, après confirmation). */
export async function preregByToken(db: Exec, confirmToken: string) {
  const { rows } = await db.execute<{ id: number }>(sql`
    select id from preregistrations where confirm_token_hash = ${hash(confirmToken)} and confirmed_at is not null
  `);
  return rows[0] ? Number(rows[0].id) : null;
}

/** Désinscription en un clic : tout est effacé. */
export async function unsubscribePreregistration(db: Db, unsubscribeToken: string) {
  const { rowCount } = await db.execute(
    sql`delete from preregistrations where unsubscribe_token_hash = ${hash(unsubscribeToken)}`,
  );
  return (rowCount ?? 0) > 0;
}

/** Compteur public et paliers (confirmés seulement). */
export async function preregistrationStats(db: Exec, settings: Settings) {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from preregistrations where confirmed_at is not null`,
  );
  const count = rows[0]!.n;
  const cfg = await cfgOf(settings);
  // `openedAt` : ouverture du jeu, sert aussi de compte à rebours à play.pixpedia.fr (12/12).
  return { count, tiers: preregTiers(count, cfg), openedAt: cfg.openedAt };
}

/**
 * À l'inscription : un pseudo réservé par une pré-inscription confirmée est refusé (jusqu'à
 * 7 jours après l'ouverture), sauf avec le code d'invitation envoyé à son adresse : l'email
 * n'étant pas vérifié à l'inscription, c'est la seule preuve qu'il s'agit bien de la même personne.
 */
export async function assertUsernameNotReserved(
  db: Exec,
  settings: Settings,
  username: string,
  inviteCode: string | null,
  now: Date,
) {
  if (!usernameStillReserved(await cfgOf(settings), now)) return;
  const { rows } = await db.execute(sql`
    select 1 from preregistrations
    where lower(username) = lower(${username}) and confirmed_at is not null and user_id is null
      and (invite_code is null or upper(invite_code) <> upper(${inviteCode ?? ''}))
  `);
  if (rows.length) throw new ApiError(409, 'username_reserved');
}

/**
 * Récompenses de la pré-inscription (paliers atteints) au compte créé avec le même email ou le
 * même Discord : badge, pack bonus, dos de carte ; une seule fois, liées au compte.
 */
export async function grantPreregRewards(
  db: Db,
  settings: Settings,
  userId: number,
  /**
   * Preuve de l'identité : email vérifié, email + code d'invitation envoyé à cette adresse, ou
   * Discord lié par OAuth. Un email seul (non vérifié) ne suffit jamais.
   */
  match: { email?: string; inviteCode?: string; discordId?: string },
  now: Date,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`
      select id from preregistrations
      where confirmed_at is not null and rewarded_at is null
        and (${
          match.email
            ? match.inviteCode !== undefined
              ? sql`(email = ${match.email.trim().toLowerCase()} and upper(invite_code) = upper(${match.inviteCode}))`
              : sql`email = ${match.email.trim().toLowerCase()}`
            : sql`false`
        }
          or ${match.discordId ? sql`discord_id = ${match.discordId}` : sql`false`})
      order by created_at limit 1 for update
    `);
    if (!rows[0]) return [];
    const { tiers } = await preregistrationStats(tx, settings);
    const reached = tiers.filter((t) => t.reached);
    for (const t of reached) {
      if (t.reward === 'pack') {
        await tx.execute(
          sql`update users set packs_available = packs_available + 1 where id = ${userId}`,
        );
      } else {
        await tx.execute(sql`
          insert into user_cosmetics (user_id, cosmetic_ref, kind, obtained_at)
          values (${userId}, ${`prereg:${t.reward}`}, ${t.reward}, ${now.toISOString()}::timestamptz)
          on conflict do nothing
        `);
      }
    }
    await tx.execute(sql`
      update preregistrations set user_id = ${userId}, rewarded_at = ${now.toISOString()}::timestamptz
      where id = ${rows[0].id}
    `);
    return reached.map((t) => t.reward);
  });
}

/**
 * Invitations par vague (dashboard) : les N plus anciens confirmés pas encore invités reçoivent
 * un code à usage unique par email.
 */
export async function inviteWave(
  db: Db,
  mailer: Mailer,
  adminId: number,
  count: number,
  publicUrl: string,
  now: Date,
) {
  const { rows } = await db.execute<{ id: number; email: string; username: string }>(sql`
    select id, email, username from preregistrations
    where confirmed_at is not null and invited_at is null and user_id is null
    order by confirmed_at limit ${count}
  `);
  let sent = 0;
  for (const p of rows) {
    const code = `PIX-${randomBytes(4)
      .toString('hex')
      .toUpperCase()
      .replace(/(.{4})(.{4})/, '$1-$2')}`;
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into invite_codes (code, max_uses, note, created_by, created_at)
        values (${code}, 1, ${`Pré-inscription : ${p.username}`}, ${adminId}, ${now.toISOString()}::timestamptz)
      `);
      await tx.execute(sql`
        update preregistrations set invite_code = ${code}, invited_at = ${now.toISOString()}::timestamptz
        where id = ${p.id}
      `);
    });
    const ok = await mailer.send({
      to: p.email,
      subject: 'Pixpedia : ton invitation est arrivée',
      text: [
        `Salut ${p.username},`,
        '',
        'Ta place est prête ! Crée ton compte avec ce lien (ton pseudo est réservé) :',
        `${publicUrl.replace(/\/$/, '')}/inscription?invitation=${code}`,
        '',
        'Utilise le même email ou le même Discord pour recevoir tes récompenses de pré-inscription.',
        '',
        'L’équipe Pixpedia',
      ].join('\n'),
    });
    if (ok) sent++;
  }
  return { invited: rows.length, sent };
}
