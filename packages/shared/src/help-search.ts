/**
 * « Demande à Pix » (décision du 25/10), version 1 sans IA : recherche plein texte dans les
 * fiches d'aide (`docs/aide/*.md`, table `help_articles`), sans accents ni casse, avec des
 * synonymes du jeu et une tolérance aux fautes de frappe (distance d'édition par mot).
 */

export interface HelpArticle {
  slug: string;
  title: string;
  /** Questions types (aussi proposées en contexte, la première d'abord). */
  questions: string[];
  /** Mots-clés en plus (synonymes propres à la fiche). */
  keywords: string[];
  /** Pages où la fiche est utile (`/combat/deck` : préfixe de chemin). */
  pages: string[];
  body: string;
}

export interface HelpHit {
  slug: string;
  title: string;
  body: string;
  score: number;
}

/** Synonymes du jeu : le mot de gauche est remplacé par ceux de droite. */
export const HELP_SYNONYMS: Record<string, string[]> = {
  hof: ['hall', 'fame'],
  halloffame: ['hall', 'fame'],
  dupli: ['doublon'],
  duplicata: ['doublon'],
  double: ['doublon'],
  doubles: ['doublon'],
  doublons: ['doublon'],
  eclat: ['eclats'],
  shard: ['eclats'],
  shards: ['eclats'],
  bf: ['boss', 'final'],
  pvp: ['duel'],
  combat: ['duel'],
  fight: ['duel'],
  echanger: ['echange'],
  trade: ['echange'],
  troc: ['echange'],
  recycler: ['recyclage'],
  recycle: ['recyclage'],
  fabriquer: ['forge'],
  craft: ['forge'],
  jeton: ['jetons'],
  token: ['jetons'],
  tokens: ['jetons'],
  pass: ['passe'],
  battlepass: ['passe'],
  deck: ['deck'],
  bug: ['bug'],
  beug: ['bug'],
  discord: ['discord'],
  rare: ['rarete'],
  raretes: ['rarete'],
  holo: ['holo', 'edition'],
  fullart: ['full', 'art', 'edition'],
  lie: ['liee'],
  liees: ['liee'],
  lies: ['liee'],
};

/** Mots vides ignorés (français courant). */
const STOP = new Set(
  'a au aux avec c ce ces cest comment d dans de des du elle en est et j je l la le les leur ma mais me mes mon ne pas pour pourquoi qu que quel quelle qui quoi sa se ses si son sur t ta te tes ton tu un une va vais veux y on ou il ils peut faire fait quand est-ce'.split(
    ' ',
  ),
);

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Mots utiles d'un texte, synonymes appliqués. */
export function tokens(text: string): string[] {
  const out: string[] = [];
  const words = normalize(text).split(' ');
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    // « hall of fame » écrit en entier ou collé.
    if (w === 'hall' && words[i + 1] === 'of' && words[i + 2] === 'fame') {
      out.push('hall', 'fame');
      i += 2;
      continue;
    }
    if (!w || STOP.has(w) || w === 'of') continue;
    // Pluriel : « duplis » → « dupli ».
    const one = w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w;
    out.push(...(HELP_SYNONYMS[w] ?? HELP_SYNONYMS[one] ?? [w]));
  }
  return out;
}

/** Distance d'édition (Damerau-Levenshtein restreinte : une inversion compte 1), bornée à `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = v;
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

/** Un mot de la question correspond-il à un mot de la fiche (exact, préfixe ou faute) ? */
function wordScore(q: string, w: string): number {
  if (q === w) return 1;
  if (q.length >= 4 && (w.startsWith(q) || q.startsWith(w)) && w.length >= 4) return 0.8;
  const tol = q.length >= 8 ? 2 : q.length >= 4 ? 1 : 0;
  return tol && editDistance(q, w, tol) <= tol ? 0.7 : 0;
}

interface Indexed {
  a: HelpArticle;
  /** Mots par champ, du plus fort (titre, questions, mots-clés) au plus faible (texte). */
  fields: { words: Set<string>; weight: number }[];
}

export function indexArticles(list: readonly HelpArticle[]): Indexed[] {
  return list.map((a) => ({
    a,
    fields: [
      { words: new Set(tokens(a.title)), weight: 3 },
      { words: new Set(a.questions.flatMap(tokens)), weight: 2.5 },
      { words: new Set(a.keywords.flatMap(tokens)), weight: 2.5 },
      { words: new Set(tokens(a.body)), weight: 1 },
    ],
  }));
}

/** Score minimal pour qu'une fiche soit proposée. */
export const HELP_MIN_SCORE = 2;

/**
 * Fiches qui répondent à la question, les meilleures d'abord (3 au plus). Chaque mot de la
 * question rapporte le meilleur score de ses correspondances, pondéré par le champ ; les
 * fiches de la page en cours passent un peu devant.
 */
export function searchHelp(
  index: readonly Indexed[],
  query: string,
  page?: string,
  limit = 3,
): HelpHit[] {
  const q = [...new Set(tokens(query))];
  if (!q.length) return [];
  const hits: HelpHit[] = [];
  for (const { a, fields } of index) {
    let score = 0;
    let matched = 0;
    for (const qw of q) {
      let best = 0;
      for (const f of fields) {
        for (const w of f.words) best = Math.max(best, wordScore(qw, w) * f.weight);
      }
      if (best > 0) matched++;
      score += best;
    }
    if (!matched) continue;
    // Mots de la question absents : un peu de pénalité (une question longue reste juste).
    score *= 0.6 + (0.4 * matched) / q.length;
    if (page && a.pages.some((p) => page.startsWith(p))) score *= 1.15;
    if (score >= HELP_MIN_SCORE) {
      hits.push({
        slug: a.slug,
        title: a.title,
        body: a.body,
        score: Math.round(score * 100) / 100,
      });
    }
  }
  return hits.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** Questions proposées en contexte : celles des fiches de la page (3 au plus). */
export function contextQuestions(list: readonly HelpArticle[], page: string, limit = 3): string[] {
  const own = list
    .filter((a) => a.pages.some((p) => (p === '/' ? page === '/' : page.startsWith(p))))
    .sort(
      (x, y) =>
        Math.max(...y.pages.map((p) => (page.startsWith(p) ? p.length : 0))) -
        Math.max(...x.pages.map((p) => (page.startsWith(p) ? p.length : 0))),
    );
  const qs = own.flatMap((a) => a.questions.slice(0, 2));
  return [...new Set(qs)].slice(0, limit);
}

/**
 * Lecture d'une fiche Markdown : en-tête `---` (titre, questions, mots-clés, pages, une
 * valeur par ligne commençant par « - »), puis la réponse.
 */
export function parseHelpMarkdown(slug: string, md: string): HelpArticle {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(md.replace(/\r\n/g, '\n'));
  if (!m) throw new Error(`${slug} : en-tête --- manquant`);
  const head: Record<string, string[] | string> = {};
  let key = '';
  for (const line of m[1]!.split('\n')) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1]!;
      head[key] = kv[2] ? kv[2].trim() : [];
    } else if (/^\s*-\s+/.test(line) && key) {
      const arr = Array.isArray(head[key]) ? (head[key] as string[]) : [];
      arr.push(line.replace(/^\s*-\s+/, '').trim());
      head[key] = arr;
    }
  }
  const list = (k: string) => (Array.isArray(head[k]) ? (head[k] as string[]) : []);
  const title = typeof head.titre === 'string' ? head.titre : '';
  if (!title) throw new Error(`${slug} : titre manquant`);
  return {
    slug,
    title,
    questions: list('questions'),
    keywords: list('mots'),
    pages: list('pages'),
    body: m[2]!.trim(),
  };
}

/**
 * Version 2 (prévue, pas codée) : une IA qui répond seulement à partir des fiches, derrière
 * `PIX_AI_ENABLED` (coupé par défaut : aucun appel, aucun coût). À brancher avec limite de
 * débit, modération (public de 15 ans et plus) et journal.
 */
export interface PixAnswerProvider {
  answer(input: {
    question: string;
    page: string;
    articles: readonly HelpArticle[];
  }): Promise<{ text: string; sources: string[] } | null>;
}
