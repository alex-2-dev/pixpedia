import { useEffect, useState } from 'react';
import { sortDir } from '@pixpedia/shared';

/**
 * Recherche, tri et filtres communs à toutes les listes (Codex, sets, catalogue) : même
 * interface partout. L'état vit dans useListState (URL + profil).
 */

/** Recherche envoyée 250 ms après la dernière frappe. */
export function SearchField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const [draft, setDraft] = useState(value);
  const [last, setLast] = useState(value);
  // Valeur changée de l'extérieur (Réinitialiser, bouton retour) : on la reprend.
  if (value !== last) {
    setLast(value);
    setDraft(value);
  }
  useEffect(() => {
    if (draft.trim() === value) return;
    const t = setTimeout(() => onChange(draft.trim()), 250);
    return () => clearTimeout(t);
  }, [draft, value, onChange]);
  return (
    <input
      type="search"
      placeholder={label}
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  );
}

/** Tri et sens : le sens par défaut est celui du tri (ex. nom A → Z, rareté la plus rare d'abord). */
export function SortField<S extends string>({
  options,
  sort,
  dir,
  onChange,
}: {
  options: readonly (readonly [S, string])[];
  sort: S;
  dir: 'asc' | 'desc' | undefined;
  onChange: (patch: { sort?: S; dir?: 'asc' | 'desc' }) => void;
}) {
  const effective = sortDir(sort, dir);
  return (
    <span className="sort-field">
      <select
        aria-label="Tri"
        value={sort}
        onChange={(e) => onChange({ sort: e.target.value as S, dir: undefined })}
      >
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn-icon"
        aria-label={effective === 'asc' ? 'Ordre croissant' : 'Ordre décroissant'}
        title="Inverser l’ordre"
        onClick={() => onChange({ dir: effective === 'asc' ? 'desc' : 'asc' })}
      >
        {effective === 'asc' ? '↑' : '↓'}
      </button>
    </span>
  );
}

/** Choix multiple en pastilles (aria-pressed). */
export function ChipFilter<V extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: readonly { value: V; label: string; color?: string }[];
  selected: readonly V[] | undefined;
  onChange: (values: V[]) => void;
}) {
  const current = selected ?? [];
  return (
    <div className="chip-filter" role="group" aria-label={label}>
      {options.map((o) => {
        const on = current.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            className="chip"
            aria-pressed={on}
            style={o.color ? { ['--chip' as string]: o.color } : undefined}
            onClick={() =>
              onChange(on ? current.filter((v) => v !== o.value) : [...current, o.value])
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function ResetButton({ disabled, onReset }: { disabled: boolean; onReset: () => void }) {
  return (
    <button type="button" className="btn-link" disabled={disabled} onClick={onReset}>
      Réinitialiser
    </button>
  );
}
