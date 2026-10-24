import { memo } from 'react';
import { FAMILY_LABELS, RARITIES, type DuelCard } from '@pixpedia/shared';

/**
 * Carte en duel, compacte et lisible sur mobile : coût, nom, famille, les 4 stats et la barre de
 * PV (PV du moment sur PV de la carte). Couleur de la rareté en bordure ; la jaquette en fond
 * quand elle existe.
 */
export const DuelTile = memo(function DuelTile({
  card,
  name,
  cover,
  hp,
  size = 'hand',
  selected,
  disabled,
  blocked,
  onSelect,
  testId,
}: {
  card: DuelCard;
  name: string;
  cover?: string | null;
  hp?: number;
  size?: 'hand' | 'field' | 'list';
  selected?: boolean;
  disabled?: boolean;
  /** Raison pour laquelle la carte ne peut plus être choisie (grisée, raison au survol). */
  blocked?: string | null;
  onSelect?: () => void;
  testId?: string;
}) {
  const color = RARITIES[card.rarity].color ?? '#FFD23F';
  const current = hp ?? card.hp;
  const body = (
    <>
      {cover && (
        <span
          className="dt-cover"
          style={{ backgroundImage: `url(${cover})` }}
          aria-hidden="true"
        />
      )}
      <span className="dt-top">
        <span className="dt-cost" title={`Coût ${card.cost}`}>
          {card.cost}
        </span>
        <span className="dt-family px-label">{FAMILY_LABELS[card.family]}</span>
      </span>
      <span className="dt-name">{name}</span>
      <span className="dt-stats px-label">
        <span title="Attaque">ATK {card.atk}</span>
        <span title="Défense">DEF {card.def}</span>
        <span title="Vitesse">VIT {card.spd}</span>
      </span>
      <span className="dt-hp" title={`PV ${current} / ${card.hp}`}>
        <span
          className="dt-hp-bar"
          style={{ width: `${Math.max(0, (current / card.hp) * 100)}%` }}
        />
        <span className="dt-hp-text px-label">
          PV {current}
          {current < card.hp ? `/${card.hp}` : ''}
        </span>
      </span>
    </>
  );
  const style = { '--rarity': color } as React.CSSProperties;
  return onSelect ? (
    <button
      type="button"
      className={`duel-tile dt-${size}${selected ? ' is-selected' : ''}${blocked ? ' is-blocked' : ''}`}
      style={style}
      disabled={disabled}
      aria-disabled={blocked ? true : undefined}
      title={blocked ?? undefined}
      aria-pressed={selected}
      aria-label={`${name}, coût ${card.cost}, ATK ${card.atk}, DEF ${card.def}, PV ${current}, VIT ${card.spd}${blocked ? ` (${blocked})` : ''}`}
      onClick={blocked ? undefined : onSelect}
      data-testid={testId}
    >
      {body}
    </button>
  ) : (
    <div className={`duel-tile dt-${size}`} style={style} data-testid={testId}>
      {body}
    </div>
  );
});
