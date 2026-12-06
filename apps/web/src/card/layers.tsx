import { CW_THEME, CwBanner, CwSealOverlay } from './season-console-wars';
import type { CSSProperties, ReactNode } from 'react';
import type { CardLayers, EditionRing as RingKind } from '@pixpedia/shared';
import { Illustration } from './editions';
import { Px, Wordmark } from './pixel';
import { RARITY_STYLE, type CardData } from './types';

/*
 * Calques d'édition des cartes Boss, Boss final et Hall of Fame (maquette
 * pixpedia-rarete-editions.html) : la rareté passe devant, l'édition s'ajoute par-dessus.
 * - EditionRing : 2ᵉ cadre extérieur (néon, or, acier), derrière le cadre de rareté ;
 * - EditionLayers : effets dans l'illustration, teinte du bas, Full art, badges et bandeaux.
 *   Rendu à l'intérieur du recto de rareté, sous ses ornements (bannière, couronne, lauriers).
 * Valeurs reprises telles quelles de la maquette.
 */

const abs = (s: CSSProperties): CSSProperties => ({ position: 'absolute', ...s });
const SILK: CSSProperties = { fontFamily: 'Silkscreen, monospace' };

type BossPlus = 'boss' | 'final' | 'hof';

/** Géométrie de chaque design de rareté : zone d'illustration, bas de carte, intérieur. */
const GEOM: Record<
  BossPlus,
  {
    art: CSSProperties;
    tint: CSSProperties;
    inner: { inset: number; borderRadius: number };
    liner: { inset: number; borderRadius: number };
    lockTop: number;
    bandTop: number;
    /** Full art : décalage de la rangée badge et coût (sous la bannière du Boss). */
    fullTop: number;
    nameColor: string;
    metaColor: string;
  }
> = {
  boss: {
    art: { left: 15, right: 15, top: 15, height: 146 },
    tint: { left: 7, right: 7, top: 165, bottom: 7, borderRadius: '0 0 3px 3px' },
    inner: { inset: 7, borderRadius: 3 },
    liner: { inset: 10, borderRadius: 2 },
    lockTop: 139,
    bandTop: 20,
    fullTop: 24,
    nameColor: '#E6D4FF',
    metaColor: '#C9A8FF',
  },
  final: {
    art: { left: 14, right: 14, top: 14, height: 146 },
    tint: { left: 6, right: 6, top: 164, bottom: 6, borderRadius: '0 0 6px 6px' },
    inner: { inset: 6, borderRadius: 6 },
    liner: { inset: 9, borderRadius: 4 },
    lockTop: 138,
    bandTop: 20,
    fullTop: 8,
    nameColor: '#FFE7CF',
    metaColor: '#FFB07A',
  },
  hof: {
    art: { inset: 5, borderRadius: 10 },
    tint: { left: 5, right: 5, top: 200, bottom: 5, borderRadius: '0 0 10px 10px' },
    inner: { inset: 5, borderRadius: 10 },
    liner: { inset: 8, borderRadius: 8 },
    lockTop: 160,
    bandTop: 70,
    fullTop: 8,
    nameColor: '#FFFFFF',
    metaColor: '#FFE9A8',
  },
};

const LED_COLORS = ['#FF4FB0', '#A05CFF', '#2EE6FF'];
/** Guirlande de LED de l'Arène : 15 en haut, 15 en bas, 21 de chaque côté. */
const LEDS: CSSProperties[] = [
  ...Array.from({ length: 15 }, (_, i) => ({ left: 10 + 16 * i, top: 2 })),
  ...Array.from({ length: 15 }, (_, i) => ({ left: 10 + 16 * i, bottom: 2 })),
  ...Array.from({ length: 21 }, (_, i) => ({ top: 14 + 16 * i, left: 2 })),
  ...Array.from({ length: 21 }, (_, i) => ({ top: 14 + 16 * i, right: 2 })),
];
const RIVETS: [number, number][] = [
  [6, 6],
  [242, 6],
  [6, 340],
  [242, 340],
  [6, 172],
  [242, 172],
];
const NEON_SHADOW = '0 0 0 2px #FF4FB0,0 0 22px rgba(255,79,176,.7),0 0 40px rgba(46,230,255,.4)';
const GOLD_BG = 'linear-gradient(135deg,#FFE7A0,#D9A93B 35%,#FFF1C2 50%,#B8862A 70%,#FFE7A0)';
const STEEL_BG = 'linear-gradient(160deg,#8C8F99,#3A3D45 30%,#C9CCD4 50%,#2E3038 70%,#7A7D86)';

/** 2ᵉ cadre extérieur, derrière le recto de rareté (néon, or, acier). */
export function EditionRing({ kind }: { kind: RingKind }) {
  if (kind === 'season') return null;
  return (
    <div style={abs({ inset: -9, zIndex: 0, pointerEvents: 'none' })} data-ring={kind}>
      {kind === 'neon' && (
        <>
          <div
            className="ar-neon"
            style={abs({
              inset: 0,
              borderRadius: 18,
              background: 'linear-gradient(160deg,#2A0A3A,#12041E)',
              boxShadow: NEON_SHADOW,
            })}
          />
          {LEDS.map((pos, i) => (
            <div
              key={i}
              className="ar-led"
              style={abs({
                ...pos,
                width: 4,
                height: 4,
                background: LED_COLORS[i % 3],
                animationDelay: `${(i * 0.08).toFixed(2)}s`,
              })}
            />
          ))}
        </>
      )}
      {kind === 'gold' && (
        <>
          <div
            className="c-gold"
            style={abs({
              inset: 0,
              borderRadius: 17,
              background: GOLD_BG,
              backgroundSize: '200% 200%',
              boxShadow: '0 0 24px rgba(232,192,96,.55)',
            })}
          />
          {(
            [
              [{ top: 2, left: 2 }, 'none'],
              [{ top: 2, right: 2 }, 'scaleX(-1)'],
              [{ bottom: 2, left: 2 }, 'scaleY(-1)'],
              [{ bottom: 2, right: 2 }, 'scale(-1,-1)'],
            ] as [CSSProperties, string][]
          ).map(([pos, tr], i) => (
            <div key={i} style={abs({ ...pos, transform: tr })}>
              <Px name="vipCorner" color="#FFE7A0" scale={3} />
            </div>
          ))}
          <div
            style={abs({
              left: '50%',
              top: -10,
              transform: 'translateX(-50%)',
              zIndex: 3,
              filter: 'drop-shadow(0 0 6px rgba(255,216,107,.8))',
            })}
          >
            <Px name="crown" color="#FFD86B" scale={5} />
          </div>
        </>
      )}
      {kind === 'steel' && (
        <>
          <div
            style={abs({
              inset: 0,
              borderRadius: 16,
              background: STEEL_BG,
              boxShadow: '0 0 0 2px #120507,0 0 24px rgba(226,66,63,.5)',
            })}
          />
          <div
            style={abs({ inset: 0, borderRadius: 16, border: '3px solid #E2423F', opacity: 0.85 })}
          />
          {RIVETS.map(([left, top]) => (
            <div
              key={`${left}-${top}`}
              style={abs({
                left,
                top,
                width: 8,
                height: 8,
                background: '#C9CCD4',
                boxShadow: 'inset -2px -2px 0 #4A4D55,0 1px 0 rgba(0,0,0,.6)',
              })}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** 2ᵉ cadre autour du dos de rareté (même couleur qu'au recto). */
export function BackRing({ kind }: { kind: RingKind }) {
  if (kind === 'season') return null;
  const style: CSSProperties =
    kind === 'neon'
      ? { borderRadius: 18, boxShadow: NEON_SHADOW }
      : kind === 'gold'
        ? { borderRadius: 17, background: GOLD_BG, backgroundSize: '200% 200%' }
        : {
            borderRadius: 16,
            background: STEEL_BG,
            border: '3px solid #E2423F',
            boxSizing: 'border-box',
          };
  return (
    <div
      className={kind === 'neon' ? 'ar-neon' : kind === 'gold' ? 'c-gold' : undefined}
      data-ring={kind}
      style={abs({ inset: -9, zIndex: -1, ...style })}
    />
  );
}

const EMBLEM: Record<string, [string, string]> = {
  holo: ['HOLO', '#BFF8FF'],
  fullart: ['FULL ART', '#EADFC8'],
  arena: ['ARÈNE', '#FF4FB0'],
  vip: ['VIP', '#E8C060'],
  combat: ['DUEL', '#E2423F'],
};

/** Petit emblème de l'édition dans le coin du dos de rareté, et reflet holo. */
export function BackEmblem({
  layers,
  seasonCode,
  seasonTheme,
}: {
  layers: CardLayers;
  seasonCode?: string;
  /** Thème de la saison : vert PRESS START, or CONSOLE WARS. */
  seasonTheme?: string;
}) {
  const e = layers.backEmblem;
  const seasonColor = seasonTheme === CW_THEME ? '#FFCC33' : '#39FF6A';
  const [text, color] =
    e === 'season' ? [seasonCode ?? 'S', seasonColor] : e ? EMBLEM[e]! : ['', ''];
  return (
    <>
      {layers.backReflection && (
        <div style={abs({ inset: 4, borderRadius: 11, overflow: 'hidden', pointerEvents: 'none' })}>
          <HoloFoil />
        </div>
      )}
      {e && (
        <div
          data-testid="back-emblem"
          style={abs({
            right: 14,
            bottom: 14,
            zIndex: 5,
            background: 'rgba(18,14,26,.9)',
            border: `1px solid ${color}`,
            borderRadius: 3,
            padding: '2px 6px',
            ...SILK,
            fontSize: 7,
            color,
          })}
        >
          {text}
        </div>
      )}
    </>
  );
}

function HoloFoil() {
  return (
    <>
      <div
        className="c-foil"
        style={abs({
          inset: 0,
          mixBlendMode: 'color-dodge',
          opacity: 0.55,
          background:
            'linear-gradient(var(--card-sheen-angle),rgba(46,230,255,0) 15%,rgba(46,230,255,.65) 32%,rgba(255,79,176,.6) 48%,rgba(255,210,63,.6) 64%,rgba(255,210,63,0) 82%)',
          backgroundSize: '250% 250%',
        })}
      />
      <div
        style={abs({
          inset: 0,
          background:
            'repeating-linear-gradient(var(--card-sheen-angle),rgba(255,255,255,.07) 0 1px,transparent 1px 5px)',
        })}
      />
    </>
  );
}

function Tag({
  top,
  border,
  color,
  bg = 'rgba(18,14,26,.88)',
  children,
}: {
  top: number;
  border: string;
  color: string;
  bg?: string;
  children: ReactNode;
}) {
  return (
    <div
      style={abs({
        right: 12,
        top,
        zIndex: 7,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: 3,
        padding: '2px 6px',
        ...SILK,
        fontSize: 7,
        letterSpacing: 1,
        color,
      })}
    >
      {children}
    </div>
  );
}

/** Bandeau accroché sous la carte (Saison, Combat). */
function BottomBanner({ bottom, children }: { bottom: number; children: ReactNode }) {
  return (
    <div
      style={abs({
        left: 0,
        right: 0,
        bottom,
        display: 'flex',
        justifyContent: 'center',
        zIndex: 8,
      })}
    >
      {children}
    </div>
  );
}

/** Illustration pleine carte dans le cadre de rareté (Full art, Boss et plus). */
function FullArtInterior({ d, rarity }: { d: CardData; rarity: BossPlus }) {
  const g = GEOM[rarity];
  const R = RARITY_STYLE[rarity];
  const meta = [d.year, d.platform?.toUpperCase()].filter(Boolean).join(' · ');
  return (
    <div data-overlay="fullart" style={abs({ ...g.inner, overflow: 'hidden', zIndex: 5 })}>
      <div style={abs({ inset: 0, background: '#0B0818' })}>
        <div className="fa-pan" style={abs({ inset: '-6%' })}>
          <Illustration d={d} />
        </div>
        <div
          style={abs({
            inset: 0,
            background:
              'radial-gradient(ellipse 90% 70% at 50% 35%,transparent 45%,rgba(0,0,0,.55))',
          })}
        />
        <div
          style={abs({
            left: 0,
            right: 0,
            bottom: 0,
            height: '58%',
            background:
              'linear-gradient(180deg,rgba(10,7,18,0),rgba(10,7,18,.82) 38%,rgba(10,7,18,.95))',
          })}
        />
      </div>
      {rarity !== 'hof' && (
        <div style={abs({ left: 8, top: g.fullTop, whiteSpace: 'nowrap' })}>
          <div className="f-badge">
            <Px name={rarity} color={R.color} scale={10 / 8} />
            <span style={{ color: R.color }}>{R.label.toUpperCase()}</span>
          </div>
        </div>
      )}
      <div style={abs({ right: 8, top: g.fullTop })}>
        <div className="f-cost" style={{ borderColor: R.color, color: R.color }}>
          {d.cost}
        </div>
      </div>
      <div
        style={abs({
          left: 10,
          right: 10,
          bottom: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        })}
      >
        <div
          style={{
            fontFamily: 'Cinzel, serif',
            fontWeight: 700,
            fontSize: 18,
            letterSpacing: 1,
            color: g.nameColor,
            textShadow: '0 2px 8px rgba(0,0,0,.8)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {d.name.toUpperCase()}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ ...SILK, fontSize: 8, color: g.metaColor }}>{meta}</span>
          <span
            style={{
              ...SILK,
              fontSize: 7,
              color: '#120E1A',
              background: R.color,
              padding: '2px 6px',
              borderRadius: 2,
            }}
          >
            FULL ART
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 4 }}>
          {(['atk', 'def', 'pv', 'vit'] as const).map((k) => (
            <div
              key={k}
              style={{
                background: 'rgba(10,7,18,.6)',
                border: `1px solid ${R.color}88`,
                borderRadius: 3,
                padding: '4px 0',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}
            >
              <span style={{ ...SILK, fontSize: 7, color: g.metaColor }}>{k.toUpperCase()}</span>
              <span style={{ ...SILK, fontSize: 12, color: g.nameColor }}>{d.stats[k]}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ ...SILK, fontSize: 7, color: g.metaColor }}>
            {d.number} · {d.series}
          </span>
          <Wordmark />
        </div>
      </div>
      {rarity === 'hof' && (
        <div
          style={abs({
            left: 0,
            right: 0,
            top: 35,
            display: 'flex',
            justifyContent: 'center',
            zIndex: 7,
          })}
        >
          <div
            style={{
              background: 'rgba(18,14,26,.85)',
              border: '1px solid #FFD23F',
              borderRadius: 4,
              padding: '4px 10px',
              ...SILK,
              fontSize: 9,
              color: '#FFD23F',
            }}
          >
            HALL OF FAME
          </div>
        </div>
      )}
    </div>
  );
}

const TINT: Partial<Record<string, [string, number]>> = {
  arena: ['#7A2BFF', 0.28],
  vip: ['#D9A93B', 0.3],
  combat: ['#E2423F', 0.22],
};

/**
 * Effets de l'édition posés dans le recto de rareté (Boss et plus) : rien n'est retiré. Rendu
 * sous les ornements de rareté, qui restent au-dessus de tout.
 */
export function EditionLayers({ d, layers }: { d: CardData; layers: CardLayers }) {
  const rarity = d.rarity as BossPlus;
  const g = GEOM[rarity];
  const has = (o: string) => layers.overlays.includes(o as never);
  const tint = layers.overlays.map((o) => TINT[o]).find(Boolean);
  return (
    <>
      {has('fullart') && <FullArtInterior d={d} rarity={rarity} />}
      {has('holo') && (
        <div
          data-overlay="holo"
          style={abs({ ...g.inner, overflow: 'hidden', pointerEvents: 'none', zIndex: 5 })}
        >
          <HoloFoil />
        </div>
      )}
      {(has('arena') || has('vip') || has('combat')) && (
        <div
          data-overlay={layers.overlays.find((o) => o !== 'holo' && o !== 'fullart')}
          style={abs({ ...g.art, overflow: 'hidden', pointerEvents: 'none', zIndex: 5 })}
        >
          {has('arena') && (
            <>
              <div
                className="ar-beam"
                style={abs({
                  left: '-30%',
                  top: '-10%',
                  width: '60%',
                  height: '140%',
                  background: 'linear-gradient(180deg,rgba(255,79,176,.45),rgba(255,79,176,0) 80%)',
                  clipPath: 'polygon(45% 0,55% 0,100% 100%,0 100%)',
                  transformOrigin: '50% 0',
                  mixBlendMode: 'screen',
                })}
              />
              <div
                className="ar-beam2"
                style={abs({
                  right: '-30%',
                  top: '-10%',
                  width: '60%',
                  height: '140%',
                  background: 'linear-gradient(180deg,rgba(46,230,255,.45),rgba(46,230,255,0) 80%)',
                  clipPath: 'polygon(45% 0,55% 0,100% 100%,0 100%)',
                  transformOrigin: '50% 0',
                  mixBlendMode: 'screen',
                })}
              />
              <div
                style={abs({
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 22,
                  background: '#0A0412',
                  clipPath:
                    'polygon(0% 30%,4% 100%,8% 64%,12% 100%,16% 58%,20% 100%,24% 52%,28% 100%,32% 46%,36% 100%,40% 40%,44% 100%,48% 34%,52% 100%,56% 68%,60% 100%,64% 62%,68% 100%,72% 56%,76% 100%,80% 50%,84% 100%,88% 44%,92% 100%,96% 38%,100% 100%,100% 100%,0 100%)',
                })}
              />
              <div
                style={abs({
                  left: 0,
                  right: 0,
                  top: g.bandTop,
                  display: 'flex',
                  justifyContent: 'center',
                })}
              >
                <div
                  style={{
                    background: 'rgba(18,4,30,.92)',
                    border: '1px solid #FF4FB0',
                    boxShadow: '0 0 10px rgba(255,79,176,.6)',
                    padding: '3px 10px',
                    ...SILK,
                    fontSize: 8,
                    color: '#FFB3DD',
                    letterSpacing: 1,
                    whiteSpace: 'nowrap',
                  }}
                >
                  ★ ÉDITION ARÈNE · {(d.eventName ?? 'Événement').toUpperCase()} ★
                </div>
              </div>
            </>
          )}
          {has('vip') && (
            <>
              <div
                className="c-foil"
                style={abs({
                  inset: 0,
                  mixBlendMode: 'overlay',
                  opacity: 0.45,
                  background:
                    'linear-gradient(var(--card-sheen-angle),rgba(255,231,160,0) 25%,rgba(255,231,160,.9) 45%,rgba(184,134,42,.6) 60%,rgba(255,231,160,0) 75%)',
                  backgroundSize: '250% 250%',
                })}
              />
              <div
                style={abs({
                  inset: 0,
                  background:
                    'radial-gradient(circle at 1px 1px,rgba(255,216,107,.18) 1px,transparent 1.5px)',
                  backgroundSize: '8px 8px',
                })}
              />
            </>
          )}
          {has('combat') && (
            <>
              <div style={abs({ inset: 0, boxShadow: 'inset 0 0 30px rgba(226,66,63,.55)' })} />
              {(
                [
                  ['12%', '20%', 40, -32],
                  ['60%', '15%', 28, 28],
                  ['30%', '62%', 34, -18],
                  ['70%', '55%', 22, 40],
                  ['45%', '35%', 18, -50],
                ] as [string, string, number, number][]
              ).map(([left, top, width, deg]) => (
                <div
                  key={`${left}${top}`}
                  style={abs({
                    left,
                    top,
                    width,
                    height: 2,
                    background: 'rgba(255,255,255,.55)',
                    boxShadow: '0 1px 0 rgba(0,0,0,.6)',
                    transform: `rotate(${deg}deg)`,
                  })}
                />
              ))}
              <div
                style={abs({
                  right: 8,
                  top: 8,
                  opacity: 0.9,
                  filter: 'drop-shadow(0 0 6px rgba(226,66,63,.8))',
                })}
              >
                <Px name="swords" color="#F3D7C8" scale={3} />
              </div>
            </>
          )}
        </div>
      )}
      {tint && (
        <div
          style={abs({
            ...g.tint,
            background: tint[0],
            mixBlendMode: 'color',
            opacity: tint[1],
            pointerEvents: 'none',
            zIndex: 4,
          })}
        />
      )}
      {has('vip') && (
        <div
          style={abs({
            ...g.liner,
            border: '1.5px solid #E8C060',
            pointerEvents: 'none',
            zIndex: 6,
          })}
        />
      )}

      {/* Badges et bandeaux */}
      {layers.badges.includes('holo') && (
        <Tag top={118} border="#BFF8FF" color="#BFF8FF">
          HOLO
        </Tag>
      )}
      {layers.badges.includes('arena') && (
        <Tag top={g.lockTop} border="#2EE6FF" color="#2EE6FF" bg="rgba(18,4,30,.92)">
          <Px name="lock" color="#2EE6FF" scale={2} />
          LIÉE AU COMPTE
        </Tag>
      )}
      {layers.badges.includes('vip') && (
        <Tag top={g.lockTop} border="#E8C060" color="#FFD86B" bg="#140F07">
          <Px name="crown" color="#FFD86B" scale={2} />
          VARIANTE VIP · LIÉE
        </Tag>
      )}
      {layers.badges.includes('season') && d.season && d.season.theme === CW_THEME && (
        <>
          <div style={abs({ right: 10, top: 96, zIndex: 7 })}>
            <CwSealOverlay season={d.season} />
          </div>
          <BottomBanner bottom={-13}>
            <CwBanner number={d.season.number} />
          </BottomBanner>
        </>
      )}
      {layers.badges.includes('season') && d.season && d.season.theme !== CW_THEME && (
        <>
          <div
            style={abs({
              right: 12,
              top: 96,
              zIndex: 7,
              transform: 'scale(.8)',
              transformOrigin: 'right top',
            })}
          >
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 6,
                background: '#030803',
                border: '2px solid #39FF6A',
                boxSizing: 'border-box',
                boxShadow: '0 0 0 2px #030803,0 0 12px #39FF6A88,0 3px 8px rgba(0,0,0,.6)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                transform: 'rotate(-8deg)',
              }}
            >
              <span
                style={{
                  ...SILK,
                  fontSize: 15,
                  color: '#39FF6A',
                  letterSpacing: 2,
                  textShadow: '0 0 6px #39FF6A,0 0 14px #39FF6A88',
                }}
              >
                {d.season.code}
              </span>
              <span style={{ ...SILK, fontSize: 5, color: '#FFB000', marginTop: 3 }}>
                PRESS START
              </span>
            </div>
          </div>
          <BottomBanner bottom={-13}>
            <div
              data-testid="season-banner"
              style={{
                background: '#030803',
                border: '1px solid #39FF6A',
                borderRadius: 3,
                padding: '2px 8px',
                ...SILK,
                fontSize: 7,
                color: '#39FF6A',
                textShadow: '0 0 5px #39FF6A',
                whiteSpace: 'nowrap',
              }}
            >
              ÉDITION SAISON {d.season.number} · LIÉE
            </div>
          </BottomBanner>
        </>
      )}
      {layers.badges.includes('combat') && <CombatBanner />}
    </>
  );
}

/** Bandeau « Édition Combat · Gagnée en duel », sous la carte (toutes raretés). */
export function CombatBanner() {
  return (
    <BottomBanner bottom={-15}>
      <div
        data-testid="combat-banner"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: '#1A0B0E',
          border: '1px solid #E2423F',
          borderRadius: 3,
          padding: '3px 8px',
        }}
      >
        <Px name="swords" color="#E2423F" scale={1} />
        <span style={{ ...SILK, fontSize: 7, color: '#F3D7C8', whiteSpace: 'nowrap' }}>
          ÉDITION COMBAT · GAGNÉE EN DUEL
        </span>
      </div>
    </BottomBanner>
  );
}
