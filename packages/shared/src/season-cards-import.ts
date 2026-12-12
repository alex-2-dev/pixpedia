import { RARITY_KEYS, type Rarity } from './constants';

/**
 * Import en masse des cartes d'un set de saison (12/12/2026). Format CSV, une ligne par carte,
 * séparateur `;` (Excel en français) ou `,`, première ligne d'en-tête :
 *
 *   igdb_id;rarete;faction;nom
 *   1020;boss;playstation;Grand Theft Auto V
 *   7346;Hall of Fame;nintendo;The Legend of Zelda: Breath of the Wild
 *
 * - `igdb_id` (obligatoire) : identifiant IGDB du jeu, stable d'une série à l'autre.
 * - `rarete` (obligatoire) : clé (`starter`… `hof`) ou libellé (« Boss final », « Hall of Fame »).
 * - `faction` (facultatif) : slug d'une faction de la saison, vide = multiplateforme.
 * - `nom` (facultatif) : seulement pour s'y retrouver ; un nom différent du catalogue est signalé.
 * Les lignes vides et celles qui commencent par `#` sont ignorées.
 */
export interface SeasonCardLine {
  line: number;
  gameId: number;
  rarity: Rarity;
  faction: string | null;
  name: string | null;
}

export interface SeasonCardsParse {
  rows: SeasonCardLine[];
  errors: { line: number; message: string }[];
}

const LABELS: Record<string, Rarity> = {
  starter: 'starter',
  bonus: 'bonus',
  combo: 'combo',
  boss: 'boss',
  final: 'final',
  'boss final': 'final',
  'boss-final': 'final',
  hof: 'hof',
  'hall of fame': 'hof',
};

/** Clé de rareté depuis une clé ou un libellé, sans casse ni accents ; `null` si inconnue. */
export function parseRarity(value: string): Rarity | null {
  const v = value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
  const r = LABELS[v];
  return r && (RARITY_KEYS as readonly string[]).includes(r) ? r : null;
}

/** Découpe une ligne CSV (guillemets doubles gérés, `""` = guillemet). */
function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function parseSeasonCardsCsv(text: string): SeasonCardsParse {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const errors: SeasonCardsParse['errors'] = [];
  const rows: SeasonCardLine[] = [];
  const headerAt = lines.findIndex((l) => l.trim() && !l.trim().startsWith('#'));
  if (headerAt < 0) return { rows, errors: [{ line: 1, message: 'Fichier vide.' }] };
  const headerLine = lines[headerAt]!;
  const sep = headerLine.includes(';') ? ';' : ',';
  const header = splitLine(headerLine, sep).map((h) =>
    h.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
  );
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iId = col(['igdb_id', 'igdb', 'game_id', 'id']);
  const iRarity = col(['rarete', 'rarity']);
  const iFaction = col(['faction']);
  const iName = col(['nom', 'name']);
  if (iId < 0 || iRarity < 0) {
    return {
      rows,
      errors: [{ line: headerAt + 1, message: 'En-tête attendu : igdb_id;rarete;faction;nom' }],
    };
  }
  const seen = new Map<number, number>();
  for (let i = headerAt + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const line = i + 1;
    const cells = splitLine(raw, sep);
    const idText = cells[iId] ?? '';
    const gameId = Number(idText);
    if (!/^\d+$/.test(idText) || gameId <= 0) {
      errors.push({ line, message: `igdb_id invalide : « ${idText} ».` });
      continue;
    }
    const rarity = parseRarity(cells[iRarity] ?? '');
    if (!rarity) {
      errors.push({ line, message: `Rareté inconnue : « ${cells[iRarity] ?? ''} ».` });
      continue;
    }
    if (seen.has(gameId)) {
      errors.push({ line, message: `Jeu ${gameId} déjà ligne ${seen.get(gameId)}.` });
      continue;
    }
    seen.set(gameId, line);
    const faction = iFaction >= 0 ? (cells[iFaction] ?? '').toLowerCase() : '';
    const name = iName >= 0 ? (cells[iName] ?? '') : '';
    rows.push({ line, gameId, rarity, faction: faction || null, name: name || null });
  }
  return { rows, errors };
}
