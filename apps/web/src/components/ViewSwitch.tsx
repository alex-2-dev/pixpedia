import { Px } from '../card/pixel';

/** Interrupteur Complet / Compact (classeur, cartes possédées d'un set). */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: 'compact' | 'full';
  onChange: (view: 'compact' | 'full') => void;
}) {
  return (
    <div className="segmented view-switch" role="group" aria-label="Affichage des éditions">
      {(
        [
          ['full', 'Complet', 'viewFull'],
          ['compact', 'Compact', 'viewCompact'],
        ] as const
      ).map(([v, label, icon]) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          data-testid={`view-${v}`}
          onClick={() => onChange(v)}
        >
          <Px name={icon} color="currentColor" scale={2} />
          {label}
        </button>
      ))}
    </div>
  );
}
