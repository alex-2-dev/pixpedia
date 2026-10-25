import { PIX_MESSAGES_FR, type PixKey } from './messages.fr';

/** Catalogues par langue (le français seul pour l'instant). */
const CATALOGS: Record<string, Partial<Record<PixKey, string>>> = { fr: PIX_MESSAGES_FR };

/** Réplique de Pix : `{var}` remplacées ; repli sur le français, puis sur la clé. */
export function t(key: PixKey, vars: Record<string, string | number> = {}, lang = 'fr'): string {
  const text = CATALOGS[lang]?.[key] ?? PIX_MESSAGES_FR[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}

export const PIX_TIPS: PixKey[] = [
  'pix.tip.1',
  'pix.tip.2',
  'pix.tip.3',
  'pix.tip.4',
  'pix.tip.5',
  'pix.tip.6',
];
