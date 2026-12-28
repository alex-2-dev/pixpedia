import { announcementMessage } from './announce';
import { conversationRoot, isMemberMessage } from './feedback';
import { describe, expect, it, vi } from 'vitest';
import { GameApiError, type Accounts, type GameApi } from './api';
import { rateLimited } from './bot';
import {
  autocomplete,
  errorReply,
  handleButton,
  handlers,
  type BotReply,
  type Ctx,
} from './commands';
import { feedbackReceipt, feedbackSubmission, keptAttachments } from './feedback';
import { DropFeedLimiter, handleEvent, parseDropFeed, type EventTarget } from './events';
import { createHttpServer } from './http';
import { signPayload } from './signature';

const accounts: Accounts = {
  discordId: '42',
  username: 'alice_dc',
  dmSeasonReminder: false,
  primaryChangesLeft: 1,
  primaryUserId: 1,
  activeUserId: 2,
  accounts: [
    { userId: 1, username: 'Alice', isPrimary: true, banned: false },
    { userId: 2, username: 'Alicia', isPrimary: false, banned: false },
  ],
};

/** API du jeu simulée : `linked` = le Discord 42 est lié. */
function fakeApi(over: Partial<GameApi> = {}): GameApi {
  const notLinked = () => Promise.reject(new GameApiError(404, 'discord_not_linked'));
  return {
    accounts: (id) => (id === '42' ? Promise.resolve(accounts) : notLinked()),
    setActive: async (_id, userId) => ({ ...accounts, activeUserId: userId }),
    setPrimary: async (_id, userId) => ({
      ...accounts,
      accounts: accounts.accounts.map((a) => ({ ...a, isPrimary: a.userId === userId })),
    }),
    rules: async () => ({ version: 0, fr: ['Règle'], en: ['Rule'] }),
    profile: async (userId) => ({
      username: userId === 1 ? 'Alice' : 'Alicia',
      public: userId === 1,
    }),
    cardSearch: async () => ({
      cards: [
        {
          cardId: 7,
          name: 'Zelda',
          rarity: 'hof',
          year: 1986,
          platform: 'NES',
          owned: [{ copyId: 99, finish: 'holo', quantity: 2, season: false }],
        },
      ],
    }),
    packs: async () => ({
      username: 'Alicia',
      classic: { available: 3, max: 10, nextAt: '2026-10-20T09:00:00Z' },
      season: null,
    }),
    season: async () => ({
      code: 'S1',
      name: 'PRESS START',
      set: { owned: 12, total: 328, completedAt: null },
      pass: { tier: 4, tiers: 40 },
      rank: null,
      participants: 50,
    }),
    leaderboard: async () => ({ season: 'S1', top: [{ rank: 1, username: 'Bob' }], me: null }),
    openPredictions: async () => ({ matches: [] }),
    roles: async () => ({ userId: 1, roles: ['verified'] }),
    discordOfUser: async () => ({ discordId: '42', isPrimary: true }),
    reminders: async () => ({ reminders: [] }),
    stockReminders: async () => ({ reminders: [] }),
    cardPng: async () => Buffer.from('png'),
    profilePng: async () => Buffer.from('png'),
    submitFeedback: async () => ({ id: 1, replayed: false }),
    submitFeedbackMessage: async () => ({ id: 1, feedbackId: 1 }),
    ...over,
  };
}
const ctx = (api = fakeApi()): Ctx => ({ api, publicUrl: 'https://jeu.test/pixpedia' });
const input = (discordId = '42', options: Record<string, string> = {}) => ({
  discordId,
  username: 'alice',
  options,
});

describe('commandes du bot', () => {
  it('/lier et /delier renvoient vers le jeu, en privé', async () => {
    const r = await handlers.lier!(ctx(), input());
    // Rappel de sécurité en pied de page de chaque réponse de /lier (25/10).
    expect(r.embed?.footer).toContain('ne te demandera jamais ton mot de passe');
    expect(r).toMatchObject({
      ephemeral: true,
      buttons: [{ url: 'https://jeu.test/pixpedia/moi/comptes-lies' }],
    });
    expect((await handlers.delier!(ctx(), input())).ephemeral).toBe(true);
  });

  it('compte non lié : message et lien, pour chaque commande personnelle', async () => {
    for (const name of ['comptes', 'switch', 'principal', 'packs', 'saison', 'profil']) {
      const r = await handlers[name]!(ctx(), input('7'));
      expect(r.content, name).toContain('n’est lié à aucun compte');
      expect(r.ephemeral).toBe(true);
    }
  });

  it('/comptes, /switch, /principal (avec confirmation)', async () => {
    const list = await handlers.comptes!(ctx(), input());
    expect(list.embed?.description).toContain('★ **Alice**');
    expect(list.embed?.description).toContain('**Alicia** — actif pour le bot');
    expect((await handlers.switch!(ctx(), input('42', { compte: '1' }))).content).toContain(
      '**Alice**',
    );
    const ask = await handlers.principal!(ctx(), input('42', { compte: '2' }));
    expect(ask.buttons).toEqual([
      { label: 'Confirmer', customId: 'principal:2' },
      { label: 'Annuler', customId: 'cancel', danger: true },
    ]);
    expect((await handleButton(ctx(), '42', 'principal:2')).content).toContain('**Alicia** ★');
  });

  it('/profil : image, public seulement si le profil l’est', async () => {
    const mine = await handlers.profil!(ctx(), input());
    expect(mine.file?.name).toBe('profil.png');
    expect(mine.ephemeral).toBe(true); // Alicia (compte actif) a un profil privé
    const other = await handlers.profil!(ctx(), {
      ...input('9'),
      target: { discordId: '42', username: 'alice' },
    });
    expect(other).toMatchObject({ ephemeral: false, embed: { title: 'Alice' } });
  });

  it('/carte : image de l’exemplaire et éditions du compte actif', async () => {
    const r = await handlers.carte!(ctx(), input('42', { nom: 'zelda' }));
    expect(r.embed?.fields?.[0]).toEqual({ name: 'Éditions de Alicia', value: 'Holo ×2' });
    expect(r.file?.name).toBe('carte.png');
  });

  it('/packs, /saison, /classement, /prono', async () => {
    expect((await handlers.packs!(ctx(), input())).embed?.fields?.[0]?.value).toContain('3/10');
    expect((await handlers.saison!(ctx(), input())).embed?.title).toBe('S1 · PRESS START');
    const top = await handlers.classement!(ctx(), input());
    expect(top).toMatchObject({ ephemeral: false });
    expect(top.embed?.description).toContain('**1.** Bob');
    expect((await handlers.prono!(ctx(), input())).content).toContain('Aucun match');
  });

  it('API hors ligne : message lisible', async () => {
    const down = fakeApi({ accounts: () => Promise.reject(new GameApiError(503, 'api_offline')) });
    const err = await handlers.comptes!(ctx(down), input()).catch((e) => errorReply(ctx(down), e));
    expect(err?.content).toContain('Le jeu ne répond pas');
  });

  it('autocomplétion des comptes et des cartes', async () => {
    expect(await autocomplete(ctx(), '42', 'switch', 'ali')).toEqual([
      { name: '★ Alice', value: '1' },
      { name: 'Alicia', value: '2' },
    ]);
    expect(await autocomplete(ctx(), '42', 'carte', 'ze')).toEqual([
      { name: 'Zelda (Hall of Fame)', value: '7' },
    ]);
  });

  it('limite par utilisateur', () => {
    for (let i = 0; i < 6; i++) expect(rateLimited('u1', 1000 + i)).toBe(false);
    expect(rateLimited('u1', 1010)).toBe(true);
    expect(rateLimited('u1', 30_000)).toBe(false);
  });
});

function target(api = fakeApi()) {
  const posts: { channel: string; reply: BotReply }[] = [];
  const t: EventTarget & { posts: typeof posts } = {
    api,
    publicUrl: 'https://jeu.test/pixpedia',
    posts,
    post: async (channel, reply) => void posts.push({ channel, reply }),
    syncRoles: vi.fn(async () => true),
    announce: vi.fn(async () => undefined),
    log: vi.fn(async () => undefined),
  };
  return t;
}

describe('automatismes', () => {
  it('don reçu (12/12) : MP au receveur, de l’équipe avec le motif ; ignoré sans MP', async () => {
    const t = target();
    const feed = new DropFeedLimiter(5);
    const dm = vi.fn(async () => true);
    expect(
      await handleEvent(
        t,
        {
          id: 1,
          event: 'gift_received',
          createdAt: '',
          data: { userId: 1, from: 'alice', team: false, cards: 2 },
        },
        feed,
      ),
    ).toBe('ignoré');
    t.dm = dm;
    expect(
      await handleEvent(
        t,
        {
          id: 2,
          event: 'gift_received',
          createdAt: '',
          data: { userId: 1, from: 'alice', team: false, cards: 2 },
        },
        feed,
      ),
    ).toBe('MP envoyé');
    expect(dm).toHaveBeenLastCalledWith('42', '🎁 alice t’a offert 2 cartes !', {
      label: 'Voir mes dons',
      path: '/echanges',
    });
    await handleEvent(
      t,
      {
        id: 3,
        event: 'gift_received',
        createdAt: '',
        data: { userId: 1, from: null, team: true, reason: 'Panne du 12/12', cards: 1 },
      },
      feed,
    );
    expect(dm).toHaveBeenLastCalledWith(
      '42',
      '🎁 L’équipe Pixpedia t’offre une carte : Panne du 12/12.',
      expect.anything(),
    );
  });

  it('Hall of Fame : #drops et #hall-of-fame, avec l’image ; fil limité par minute', async () => {
    const t = target();
    const feed = new DropFeedLimiter(1);
    const e = {
      id: 1,
      event: 'card_drop_hof',
      createdAt: '',
      data: { userId: 1, cardId: 7, copyId: 99 },
    };
    expect(await handleEvent(t, e, feed)).toBe('annoncé');
    expect(t.posts.map((p) => p.channel)).toEqual(['drops', 'hall-of-fame']);
    expect(t.posts[0]!.reply.content).toContain('<@42> (Alice)');
    expect(t.posts[0]!.reply.file?.name).toBe('hall-of-fame.png');
    expect(await handleEvent(t, e, feed)).toBe('limite du fil des drops');
  });
  it('carte forgée (01/11) : annoncée comme un tirage, forge mystère dans #hall-of-fame', async () => {
    const t = target();
    const feed = new DropFeedLimiter(10);
    const ev = (id: number, data: Record<string, unknown>) =>
      handleEvent(t, { id, event: 'card_forged', createdAt: '', data }, feed);
    expect(await ev(1, { userId: 1, cardId: 7, copyId: 99, rarity: 'hof', mystery: true })).toBe(
      'annoncé',
    );
    expect(t.posts.map((p) => p.channel)).toEqual(['drops', 'hall-of-fame']);
    expect(t.posts[0]!.reply.content).toContain('forge mystère');
    expect(t.posts[0]!.reply.content).toContain('**Hall of Fame**');
    expect(t.posts[0]!.reply.file?.name).toBe('forge.png');
    await ev(2, { userId: 1, cardId: 8, rarity: 'final', mystery: false });
    expect(t.posts.at(-1)).toMatchObject({ channel: 'drops' });
    expect(t.posts.at(-1)!.reply.content).toContain('vient de forger un **Boss final**');
  });
  it('Boss final, Full art, set terminé, compte à rebours ; fil réglable par DROP_FEED', async () => {
    const t = target();
    const feed = new DropFeedLimiter(10);
    const ev = (id: number, event: string, data: Record<string, unknown>) =>
      handleEvent(t, { id, event, createdAt: '', data }, feed);
    await ev(1, 'card_drop', {
      userId: 1,
      cardId: 7,
      copyId: 99,
      rarity: 'final',
      finish: 'normal',
    });
    await ev(2, 'card_drop', { userId: 1, cardId: 8, rarity: 'combo', finish: 'fullart' });
    await ev(3, 'set_completed', {
      userId: 1,
      setId: 3,
      name: 'Nintendo 64',
      type: 'platform',
      key: 'n64',
    });
    await ev(4, 'season_countdown', {
      code: 'S1',
      name: 'PRESS START',
      daysLeft: 21,
      playEndsAt: '2026-11-20T23:00:00Z',
    });
    expect(t.posts.map((p) => p.channel)).toEqual(['drops', 'drops', 'drops', 'saison']);
    expect(t.posts[0]!.reply.content).toContain('**Boss final**');
    expect(t.posts[0]!.reply.file?.name).toBe('drop.png');
    expect(t.posts[1]!.reply.content).toContain('Full art');
    expect(t.posts[2]!.reply.buttons?.[0]).toMatchObject({
      url: 'https://jeu.test/pixpedia/sets/platform/n64',
    });
    expect(t.posts[3]!.reply.embed?.title).toContain('J−21');

    expect([...parseDropFeed(undefined)]).toEqual(['hof', 'final', 'fullart', 'set']);
    const only = target();
    only.dropKinds = parseDropFeed('hof, final, inconnu');
    expect(
      await handleEvent(
        only,
        {
          id: 5,
          event: 'card_drop',
          createdAt: '',
          data: { userId: 1, cardId: 8, rarity: 'combo', finish: 'fullart' },
        },
        feed,
      ),
    ).toBe('fil des drops : type coupé');
    expect(only.posts).toEqual([]);
  });
  it('annonce d’un événement : dans son salon', async () => {
    const t = target();
    await handleEvent(
      t,
      {
        id: 6,
        event: 'announcement',
        createdAt: '',
        data: { title: 'WORLDS', body: 'Ça commence', channel: 'événements' },
      },
      new DropFeedLimiter(5),
    );
    expect(t.posts[0]!.channel).toBe('événements');
    expect(t.announce).not.toHaveBeenCalled();
  });
  it('profil privé : annonce sans nom', async () => {
    const t = target();
    await handleEvent(
      t,
      { id: 1, event: 'card_drop_hof', createdAt: '', data: { userId: 2, cardId: 7 } },
      new DropFeedLimiter(5),
    );
    expect(t.posts[0]!.reply.content).toContain('Un joueur');
  });
  it('saison, match, rôles, sanction, annonce', async () => {
    const t = target();
    const feed = new DropFeedLimiter(5);
    await handleEvent(
      t,
      { id: 2, event: 'season_started', createdAt: '', data: { code: 'S1', name: 'PRESS START' } },
      feed,
    );
    await handleEvent(
      t,
      {
        id: 3,
        event: 'match_soon',
        createdAt: '',
        data: {
          event: 'WORLDS',
          eventName: 'Worlds',
          phase: 'Finale',
          teamA: 'A',
          teamB: 'B',
          startsAt: '2026-10-20T10:00:00Z',
        },
      },
      feed,
    );
    expect(t.posts.map((p) => p.channel)).toEqual(['saison', 'événements']);
    await handleEvent(
      t,
      { id: 4, event: 'rank_changed', createdAt: '', data: { userId: 1 } },
      feed,
    );
    await handleEvent(
      t,
      {
        id: 5,
        event: 'sanction_applied',
        createdAt: '',
        data: { userIds: [1], discordId: '42', lifted: false },
      },
      feed,
    );
    expect(t.syncRoles).toHaveBeenCalledTimes(2);
    expect(t.log).toHaveBeenCalledWith(expect.stringContaining('sanction appliquée'));
    await handleEvent(
      t,
      { id: 6, event: 'announcement', createdAt: '', data: { title: 'T', body: 'B', by: 'Admin' } },
      feed,
    );
    expect(t.announce).toHaveBeenCalledWith({
      title: 'T',
      body: 'B',
      by: 'Admin',
      channel: 'annonces',
    });
  });
});

describe('serveur HTTP du bot', () => {
  it('webhooks signés seulement ; contrôle avec le jeton', async () => {
    const t = target();
    const control = {
      latencyMs: () => 40,
      guildName: () => 'Pixpedia',
      setup: vi.fn(async () => ({ changes: [], summary: '0 à créer' })),
      isMember: vi.fn(async (id: string) => id === '42'),
      syncRoles: vi.fn(async () => true),
      syncAllRoles: vi.fn(async () => 12),
      feedbackBackfill: vi.fn(async () => ({ feedback: 2, messages: 5, channels: ['#bugs'] })),
    };
    const server = createHttpServer({ webhookSecret: 'secret', controlToken: 'jeton' }, t, control);
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const body = JSON.stringify({
        id: 1,
        event: 'season_started',
        createdAt: '',
        data: { code: 'S1', name: 'X' },
      });
      const now = Math.floor(Date.now() / 1000);
      const bad = await fetch(`${base}/webhooks`, {
        method: 'POST',
        body,
        headers: { 'x-pixpedia-signature': 'sha256=faux', 'x-pixpedia-timestamp': String(now) },
      });
      expect(bad.status).toBe(401);
      const good = await fetch(`${base}/webhooks`, {
        method: 'POST',
        body,
        headers: {
          'x-pixpedia-signature': signPayload('secret', now, body),
          'x-pixpedia-timestamp': String(now),
        },
      });
      expect(await good.json()).toEqual({ ok: true, result: 'annoncé' });
      // Renvoi du même événement (réponse trop lente côté jeu) : pas de deuxième annonce.
      const posted = t.posts.length;
      const again = await fetch(`${base}/webhooks`, {
        method: 'POST',
        body,
        headers: {
          'x-pixpedia-signature': signPayload('secret', now, body),
          'x-pixpedia-timestamp': String(now),
        },
      });
      expect(await again.json()).toEqual({ ok: true, result: 'annoncé' });
      expect(t.posts.length).toBe(posted);
      expect((await fetch(`${base}/control/health`)).status).toBe(401);
      const auth = { authorization: 'Bearer jeton' };
      expect(await (await fetch(`${base}/control/health`, { headers: auth })).json()).toMatchObject(
        { online: true, latencyMs: 40, guild: 'Pixpedia' },
      );
      const setup = await fetch(`${base}/control/setup`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ mode: 'preview' }),
      });
      expect(await setup.json()).toEqual({ changes: [], summary: '0 à créer' });
      expect(control.setup).toHaveBeenCalledWith('preview', false);
      const sync = await fetch(`${base}/control/roles-sync`, {
        method: 'POST',
        headers: auth,
        body: '{}',
      });
      expect(await sync.json()).toEqual({ synced: 12 });
      expect((await fetch(`${base}/control/member/42`)).status).toBe(401);
      const member = async (id: string) =>
        (await fetch(`${base}/control/member/${id}`, { headers: auth })).json();
      expect(await member('42')).toEqual({ member: true });
      expect(await member('43')).toEqual({ member: false });
    } finally {
      server.close();
    }
  });
});

describe('retours du forum #bugs (D6)', () => {
  it('pièces jointes : images de 5 Mo au plus, 4 au plus', () => {
    const img = (n: number, size = 1000, contentType: string | null = 'image/png') => ({
      name: `${n}.png`,
      contentType,
      size,
      url: `https://cdn/${n}`,
    });
    const r = keptAttachments([
      img(1),
      img(2, 6 * 1024 * 1024),
      img(3, 10, 'application/pdf'),
      img(4),
      img(5),
      img(6),
      img(7),
    ]);
    expect(r.kept.map((a) => a.name)).toEqual(['1.png', '4.png', '5.png', '6.png']);
    expect(r.skipped).toBe(3);
  });
  it('corps envoyé, réponse dans le fil', () => {
    const s = feedbackSubmission({
      threadId: '9',
      title: 'Bug',
      content: 'texte',
      tagNames: ['iPhone'],
      authorId: '42',
      authorName: 'alice',
      files: [{ name: 'a.png', mime: 'image/png', data: Buffer.from('x') }],
    });
    expect(s).toMatchObject({ threadId: '9', tags: ['iPhone'], attachments: [{ data: 'eA==' }] });
    expect(feedbackReceipt({ id: 12 }, 1)).toContain('n° 12');
    expect(feedbackReceipt({ error: 'feedback_daily_limit' }, 0)).toContain('50 retours');
  });
  it('statut changé : tags et message transmis au bot', async () => {
    const t = target();
    const calls: unknown[] = [];
    t.feedbackStatus = async (...args) => void calls.push(args);
    expect(
      await handleEvent(
        t,
        {
          id: 1,
          event: 'feedback_status',
          createdAt: '',
          data: { threadId: '9', tags: ['iPhone', 'corrigé'], message: '✅ Corrigé !' },
        },
        new DropFeedLimiter(5),
      ),
    ).toBe('statut du retour');
    expect(calls).toEqual([['9', ['iPhone', 'corrigé'], '✅ Corrigé !', undefined]]);
  });
});

describe('annonces du dashboard (25/10)', () => {
  const a = {
    title: 'Bienvenue sur le serveur Pixpedia !',
    body: 'Salut !',
    by: 'G2thedead',
    channel: 'annonces',
    imageUrl: '/brand/pixpedia-logo-fond-sombre.png',
    button: { label: 'Lier mon compte', url: '/moi/comptes-lies' },
    mention: true,
  };
  it('test : même rendu, dans #staff-annonces-test, bandeau et mention simulée, aucun ping', () => {
    const real = announcementMessage(a, 'https://jeu.test/pixpedia/');
    const test = announcementMessage({ ...a, test: true }, 'https://jeu.test/pixpedia/');
    expect(real.channel).toBe('annonces');
    expect(test.channel).toBe('staff-annonces-test');
    expect(test.content).toBe('**🧪 TEST — non publié** · @Annonces (mention simulée)');
    expect(test.pingRole).toBe(false);
    expect(real.pingRole).toBe(true);
    expect({ ...test.embed, color: 0, footer: '' }).toEqual({
      ...real.embed,
      color: 0,
      footer: '',
    });
    expect(test.button).toEqual({
      label: 'Lier mon compte',
      url: 'https://jeu.test/pixpedia/moi/comptes-lies',
    });
    expect(test.embed.author.name).toBe('Pix');
    expect(test.embed.image).toBe('https://jeu.test/pixpedia/brand/pixpedia-logo-fond-sombre.png');
  });
  it('événement : un test va toujours dans #staff-annonces-test, jamais dans #annonces', async () => {
    const t = target();
    await handleEvent(
      t,
      {
        id: 9,
        event: 'announcement',
        createdAt: '',
        data: { ...a, channel: 'staff-annonces-test', test: true },
      },
      new DropFeedLimiter(5),
    );
    expect(t.announce).toHaveBeenCalledWith(
      expect.objectContaining({ test: true, channel: 'staff-annonces-test' }),
    );
  });
  it('@everyone : simulé dans le test, vrai ping seulement à la publication', () => {
    const test = announcementMessage({ ...a, everyone: true, test: true }, 'https://jeu.test/');
    const real = announcementMessage({ ...a, everyone: true }, 'https://jeu.test/');
    expect(test.content).toBe('**🧪 TEST — non publié** · @everyone @Annonces (mention simulée)');
    expect(test.pingEveryone).toBe(false);
    expect(real.pingEveryone).toBe(true);
  });
});

describe('mention dans #drops (26/10)', () => {
  const drop = {
    id: 1,
    event: 'card_drop' as const,
    createdAt: '',
    data: { userId: 2, cardId: 7, rarity: 'final', finish: 'normal' },
  };
  const run = async (pub: boolean, mention?: boolean) => {
    const t = target(
      fakeApi({
        profile: async () => ({ username: 'Zyo95', public: pub }),
        discordOfUser: async () => ({ discordId: '362', isPrimary: true, mention }),
      }),
    );
    await handleEvent(t, drop, new DropFeedLimiter(5));
    return t.posts[0]!.reply.content;
  };
  it('profil privé + option cochée : mention Discord, sans pseudo du jeu', async () => {
    expect(await run(false, true)).toBe('🔥 <@362> vient de tirer **Boss final** !');
  });
  it('profil privé sans option : anonyme ; public sans mention : pseudo seulement', async () => {
    expect(await run(false, false)).toBe('🔥 Un joueur vient de tirer **Boss final** !');
    expect(await run(true, false)).toBe('🔥 **Zyo95** vient de tirer **Boss final** !');
    expect(await run(true, true)).toBe('🔥 <@362> (Zyo95) vient de tirer **Boss final** !');
  });
});

describe('conversations des retours (31/10)', () => {
  const forum = (parentName: string) => ({ id: '100', parentName, parentIsForum: true });
  it('fil de #bugs ou #suggestions : réponses rattachées, message de départ exclu', () => {
    expect(
      conversationRoot({ id: '101', thread: forum('bugs'), channelName: null, replyTo: null }),
    ).toBe('100');
    expect(
      conversationRoot({
        id: '102',
        thread: forum('suggestions'),
        channelName: null,
        replyTo: null,
      }),
    ).toBe('100');
    expect(
      conversationRoot({ id: '100', thread: forum('bugs'), channelName: null, replyTo: null }),
    ).toBeNull();
    expect(
      conversationRoot({ id: '103', thread: forum('fan-art'), channelName: null, replyTo: null }),
    ).toBeNull();
  });
  it('salons bêta : réponse à un message, ou fil ouvert depuis ce message', () => {
    expect(
      conversationRoot({ id: '5', thread: null, channelName: 'bêta-retours', replyTo: '4' }),
    ).toBe('4');
    expect(
      conversationRoot({ id: '5', thread: null, channelName: 'bêta-retours', replyTo: null }),
    ).toBeNull();
    expect(
      conversationRoot({ id: '5', thread: null, channelName: 'général', replyTo: '4' }),
    ).toBeNull();
    expect(
      conversationRoot({
        id: '7',
        thread: { id: '4', parentName: 'bêta-bugs', parentIsForum: false },
        channelName: null,
        replyTo: null,
      }),
    ).toBe('4');
  });
});

describe('isMemberMessage (retour #18)', () => {
  it('garde les messages et réponses des membres, avec du contenu', () => {
    expect(isMemberMessage({ type: 0, content: 'Bug du passe', attachmentCount: 0 })).toBe(true);
    expect(isMemberMessage({ type: 19, content: '', attachmentCount: 1 })).toBe(true);
  });
  it('ignore les messages système de Discord et les messages vides', () => {
    // 18 = fil créé, 21 = message de départ d'un fil, 6 = épinglage.
    for (const type of [18, 21, 6]) {
      expect(isMemberMessage({ type, content: 'forge et boutique pack', attachmentCount: 0 })).toBe(
        false,
      );
    }
    expect(isMemberMessage({ type: 0, content: '  ', attachmentCount: 0 })).toBe(false);
  });
});
