import { useState, type CSSProperties, type ReactNode } from 'react';
import { Px } from './pixel';
import type { SeasonSeal } from './types';
import type { CardDesign } from '@pixpedia/shared';
import {
  CW_THEME,
  CwBack,
  CwEdition,
  CwEventCard,
  CwPackArt,
  CwPanel,
  CwTitle,
} from './season-console-wars';

/*
 * Saison PRESS START (maquette pixpedia-cartes-animations.html, section 3) : Édition Saison
 * (cadre vert et ambre, scanlines, sceau, bandeau « Liée »), dos BIOS et pack de saison.
 * Styles repris tels quels ; seuls le code, le numéro de la saison et le nombre de cartes changent.
 * Une saison au thème CONSOLE WARS (`theme: 'console-wars'`) prend ses visuels dans
 * `season-console-wars.tsx` ; les cartes de S0 gardent PRESS START pour toujours.
 */

const GREEN = '#39FF6A';
const AMBER = '#FFB000';
const SILK: CSSProperties = { fontFamily: 'Silkscreen, monospace' };
const glow = (c: string) => `0 0 6px ${c},0 0 14px ${c}88`;
const FRAME = `linear-gradient(160deg,${GREEN},#0E5A22 40%,${AMBER} 75%,${GREEN})`;
const SCANLINES = 'repeating-linear-gradient(0deg,rgba(0,0,0,.35) 0 1px,transparent 1px 3px)';

/** Mention de la saison : « SAISON 0 · BÊTA » pour la S0, « SAISON 1 » ensuite. */
export const seasonMention = (s: Pick<SeasonSeal, 'number'>) =>
  s.number === 0 ? 'SAISON 0 · BÊTA' : `SAISON ${s.number}`;

/** Fond d'écran CRT vert phosphore : vignettage, scanlines, léger scintillement. */
export function Crt({
  children,
  style,
  theme,
}: {
  children: ReactNode;
  style?: CSSProperties;
  theme?: string;
}) {
  if (theme === CW_THEME) return <CwPanel style={style}>{children}</CwPanel>;
  return (
    <div
      className="ps-flick"
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 6,
        background: 'radial-gradient(ellipse 70% 60% at 50% 45%,#0B2410,#030803 75%)',
        ...style,
      }}
    >
      {children}
      <div
        style={{ position: 'absolute', inset: 0, background: SCANLINES, pointerEvents: 'none' }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse 80% 70% at 50% 50%,transparent 55%,rgba(0,0,0,.75))',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

/** Nom de la saison (« PRESS START » par défaut) avec le curseur qui clignote. */
export function PressStart({
  size,
  text = 'PRESS START',
  theme,
}: {
  size: number;
  text?: string;
  theme?: string;
}) {
  if (theme === CW_THEME) return <CwTitle size={size} text={text} />;
  return (
    <span className="ps-cursor">
      <span
        style={{ ...SILK, fontSize: size, color: AMBER, letterSpacing: 2, textShadow: glow(AMBER) }}
      >
        {text}
      </span>
      <span
        className="ps-blink"
        style={{
          display: 'inline-block',
          width: 7,
          height: 11,
          background: GREEN,
          verticalAlign: -1,
          marginLeft: 2,
        }}
      />
    </span>
  );
}

function Pad({ scale }: { scale: number }) {
  return (
    <div style={{ filter: `drop-shadow(0 0 8px ${GREEN})` }}>
      <Px name="pad" color={GREEN} scale={scale} />
    </div>
  );
}

function SeasonWordmark({ fs }: { fs: number }) {
  return (
    <span style={{ ...SILK, fontSize: fs, letterSpacing: 1, lineHeight: 1, whiteSpace: 'nowrap' }}>
      <span style={{ color: GREEN }}>PIX</span>
      <span style={{ color: '#E8F5E8', fontFamily: 'Cinzel,serif', fontWeight: 700 }}>PEDIA</span>
    </span>
  );
}

/**
 * Édition Saison : le recto de la carte (rareté du set de saison) dans un cadre vert et ambre,
 * scanlines légères, sceau « S0 · PRESS START » et bandeau « Édition Saison 0 · Liée ».
 */
export function SeasonEdition({ season, children }: { season: SeasonSeal; children: ReactNode }) {
  if (season.theme === CW_THEME) return <CwEdition season={season}>{children}</CwEdition>;
  return (
    <div style={{ position: 'absolute', inset: 0 }} data-edition="season">
      <div
        style={{
          position: 'absolute',
          inset: -5,
          borderRadius: 13,
          background: FRAME,
          boxShadow: '0 0 22px rgba(57,255,106,.4)',
        }}
      />
      <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 10,
          background: SCANLINES,
          opacity: 0.25,
          pointerEvents: 'none',
          zIndex: 10,
        }}
      />
      <div style={{ position: 'absolute', left: 10, top: 104, zIndex: 11 }}>
        <div
          style={{
            width: 54,
            height: 54,
            borderRadius: 6,
            background: '#030803',
            border: `2px solid ${GREEN}`,
            boxSizing: 'border-box',
            boxShadow: `0 0 0 2px #030803,0 0 12px ${GREEN}88,0 3px 8px rgba(0,0,0,.6)`,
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
              color: GREEN,
              letterSpacing: 2,
              textShadow: glow(GREEN),
            }}
          >
            {season.code}
          </span>
          <span style={{ ...SILK, fontSize: 5, color: AMBER, marginTop: 3 }}>PRESS START</span>
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: -12,
          display: 'flex',
          justifyContent: 'center',
          zIndex: 11,
        }}
      >
        <div
          data-testid="season-banner"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            background: '#030803',
            border: `1px solid ${GREEN}`,
            borderRadius: 3,
            padding: '3px 8px',
            boxShadow: '0 0 8px rgba(57,255,106,.4)',
          }}
        >
          <span
            style={{
              ...SILK,
              fontSize: 7,
              color: GREEN,
              letterSpacing: 1,
              textShadow: glow(GREEN),
            }}
          >
            ÉDITION SAISON {season.number}
          </span>
          <span style={{ width: 1, height: 8, background: GREEN }} />
          <Px name="lock" color={AMBER} scale={2} />
          <span style={{ ...SILK, fontSize: 7, color: AMBER }}>LIÉE</span>
        </div>
      </div>
    </div>
  );
}

/** Dos de l'Édition Saison : écran de démarrage BIOS. */
export function SeasonBiosBack({ season }: { season: SeasonSeal }) {
  if (season.theme === CW_THEME) return <CwBack season={season} />;
  const line: CSSProperties = {
    ...SILK,
    fontSize: 8,
    color: GREEN,
    textShadow: `0 0 5px ${GREEN}`,
    lineHeight: 1.7,
  };
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        borderRadius: 14,
        background: FRAME,
        padding: 4,
        boxSizing: 'border-box',
        boxShadow: '3px 3px 0 rgba(0,0,0,.5),0 22px 34px rgba(0,0,0,.55)',
      }}
    >
      <Crt style={{ height: 328, borderRadius: 11 }}>
        <div style={{ position: 'absolute', inset: 0, padding: '16px 14px' }}>
          <div style={line}>PIXPEDIA BIOS v1.0</div>
          <div style={line}>MÉMOIRE ........ OK</div>
          <div style={line}>CARTES ......... {season.cards}</div>
          <div style={line}>SAISON ......... {season.number}</div>
        </div>
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 120,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <Pad scale={6} />
          <SeasonWordmark fs={18} />
          <PressStart size={11} />
        </div>
      </Crt>
    </div>
  );
}

/** Nom de la saison sur deux lignes pour l'écran du pack (« PRESS / START », « CONSOLE / WARS »). */
function packLines(name = 'PRESS START'): [string, string] {
  const words = name.toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [words[0] ?? '', ''];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

/** Pack de saison fermé (210 × 330 dans la maquette) : écran CRT, manette, nom de la saison. */
export function SeasonPackArt({ season, width = 210 }: { season: SeasonSeal; width?: number }) {
  if (season.theme === CW_THEME) return <CwPackArt season={season} width={width} />;
  const big: CSSProperties = {
    ...SILK,
    fontSize: 26,
    color: GREEN,
    letterSpacing: 2,
    textShadow: glow(GREEN),
  };
  return (
    <div style={{ width, height: (width * 330) / 210, position: 'relative' }}>
      <div
        data-testid="season-pack"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 210,
          height: 330,
          transform: `scale(${width / 210})`,
          transformOrigin: 'top left',
          borderRadius: 12,
          background: 'linear-gradient(160deg,#2A2E2A,#121512 60%,#070907)',
          border: `2px solid ${GREEN}`,
          boxSizing: 'border-box',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          boxShadow: '4px 4px 0 #1B7A33,0 0 28px rgba(57,255,106,.3),0 26px 40px rgba(0,0,0,.6)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 14,
            background: `repeating-linear-gradient(90deg,${GREEN} 0 7px,rgba(0,0,0,.5) 7px 14px)`,
            opacity: 0.6,
          }}
        />
        <div style={{ marginTop: 8 }}>
          <Crt
            style={{
              height: 210,
              border: '3px solid #050605',
              boxShadow: 'inset 0 0 18px rgba(57,255,106,.25)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
              }}
            >
              <Pad scale={6} />
              <div>
                <span style={big}>{packLines(season.name)[0]}</span>
              </div>
              <div style={{ marginTop: -8 }}>
                <span style={big}>{packLines(season.name)[1]}</span>
                <span
                  className="ps-blink"
                  style={{
                    display: 'inline-block',
                    width: 7,
                    height: 11,
                    background: GREEN,
                    verticalAlign: -1,
                    marginLeft: 2,
                  }}
                />
              </div>
              <div style={{ ...SILK, fontSize: 8, color: AMBER, letterSpacing: 2 }}>
                {seasonMention(season)}
              </div>
            </div>
          </Crt>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <SeasonWordmark fs={14} />
          <span style={{ ...SILK, fontSize: 7, color: '#9FB89F' }}>5 CARTES</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ ...SILK, fontSize: 7, color: '#9FB89F' }}>PACK DE SAISON</span>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              background: 'rgba(3,8,3,.85)',
              border: `1px solid ${AMBER}`,
              borderRadius: 3,
              padding: '2px 6px',
            }}
          >
            <Px name="lock" color={AMBER} scale={2} />
            <span style={{ ...SILK, fontSize: 7, color: AMBER }}>LIÉES</span>
          </div>
        </div>
        <div
          className="c-sheen"
          style={
            {
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              '--sh': 'rgba(180,255,200,.18)',
              '--shd': '5s',
            } as CSSProperties
          }
        />
      </div>
    </div>
  );
}

/** Textes de la carte de saison : la bêta (S0) et les saisons suivantes (S1 et après). */
function seasonCardText(n: number) {
  return n === 0
    ? {
        header: 'SAISON 0 · BÊTA FERMÉE',
        lines: [
          '> BETA_ACCESS ........ GRANTED',
          '> BUGS_TROUVÉS ....... ∞',
          '> STATUT ............. PIONNIER',
        ],
        title: ['TESTEUR DE LA', 'PREMIÈRE HEURE'],
        tag: 'TESTEUR',
        note: ['DONNÉE AUX TESTEURS DE LA BÊTA', 'NE SERA PLUS JAMAIS DISTRIBUÉE'],
        back: 'BÊTA',
      }
    : {
        header: n === 1 ? `SAISON ${n} · LANCEMENT` : `SAISON ${n}`,
        lines: [
          '> PLAYER_1 ............ READY',
          `> SAISON ............. ${String(n).padStart(2, '0')}`,
          '> INSERT COIN ......... FREE',
        ],
        title: ['PIONNIER', 'PRESS START'],
        tag: 'PARTICIPANT',
        note: ['DONNÉE AUX JOUEURS', `QUI ONT PARTICIPÉ À LA SAISON ${n}`],
        back: n === 1 ? 'LANCEMENT' : `SAISON ${n}`,
      };
}

/**
 * Carte de saison (spec §26.3 bis, maquette section 3) : donnée aux participants, numérotée dans
 * l'ordre de participation, liée et jamais fabricable. Terminal CRT au recto, écran de saison
 * au dos. `holo` : version Holo numérotée du top 100 (« #3 / 100 »).
 */
export function SeasonEventCard(props: Parameters<typeof PressStartEventCard>[0]) {
  return props.season.theme === CW_THEME ? (
    <CwEventCard {...props} />
  ) : (
    <PressStartEventCard {...props} />
  );
}

function PressStartEventCard({
  season,
  participant,
  holo,
  width = 240,
  design,
}: {
  season: Pick<SeasonSeal, 'code' | 'number' | 'theme'>;
  participant: number;
  holo?: number | null;
  width?: number;
  /** Carte dessinée dans le planificateur (titre, terminal, accent) ; sinon le texte d'origine. */
  design?: CardDesign | null;
}) {
  const [back, setBack] = useState(false);
  const base = seasonCardText(season.number);
  const t = design
    ? {
        ...base,
        title: [design.line1, design.line2],
        lines: [`> ${design.terminal}`, ...base.lines.slice(1)],
      }
    : base;
  const accent = design?.accent ?? GREEN;
  const line: CSSProperties = {
    ...SILK,
    fontSize: 6.5,
    color: GREEN,
    textShadow: `0 0 4px ${GREEN}`,
    lineHeight: 1.8,
    whiteSpace: 'nowrap',
  };
  const scale = width / 240;
  return (
    <button
      type="button"
      className="season-event-card"
      data-testid="season-event-card"
      aria-label={`Carte de saison ${season.code}, n° ${participant}${back ? ', dos' : ''}`}
      onClick={() => setBack((b) => !b)}
      style={{ width, height: width * 1.4 }}
    >
      <div
        style={{
          width: 240,
          height: 336,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          position: 'relative',
        }}
      >
        {!back ? (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              filter:
                'drop-shadow(3px 3px 0 rgba(0,0,0,.5)) drop-shadow(0 0 20px rgba(57,255,106,.4)) drop-shadow(0 20px 26px rgba(0,0,0,.5))',
            }}
          >
            <div
              className={holo ? 'c-holo' : undefined}
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: 12,
                background: holo ? 'var(--holo)' : FRAME,
              }}
            />
            <div
              style={{
                position: 'absolute',
                inset: 5,
                borderRadius: 8,
                background: 'linear-gradient(180deg,#0A140B,#050805)',
                padding: 8,
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                textAlign: 'left',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  margin: '-8px -8px 0',
                  padding: '5px 8px',
                  borderRadius: '8px 8px 0 0',
                  background: '#030803',
                  borderBottom: `1px solid ${GREEN}`,
                }}
              >
                <span
                  style={{
                    ...SILK,
                    fontSize: 8,
                    color: GREEN,
                    letterSpacing: 1,
                    textShadow: glow(GREEN),
                  }}
                >
                  PRESS START
                </span>
                <span style={{ ...SILK, fontSize: 7, color: AMBER }}>{t.header}</span>
              </div>
              <Crt style={{ height: 150 }}>
                <div style={{ position: 'absolute', left: 10, top: 8 }}>
                  {t.lines.map((l) => (
                    <div key={l} style={line}>
                      {l}
                    </div>
                  ))}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 12,
                    display: 'flex',
                    justifyContent: 'center',
                    filter: `drop-shadow(0 0 8px ${GREEN})`,
                  }}
                >
                  <Px name={season.number === 0 ? 'bug' : 'pad'} color={GREEN} scale={6} />
                </div>
                <span
                  className="ps-blink"
                  style={{
                    position: 'absolute',
                    right: 8,
                    bottom: 6,
                    ...SILK,
                    fontSize: 9,
                    color: GREEN,
                  }}
                >
                  █
                </span>
              </Crt>
              <div style={{ textAlign: 'center', lineHeight: 1.05 }}>
                <div
                  style={{
                    fontFamily: 'Cinzel, serif',
                    fontWeight: 700,
                    fontSize: 15,
                    letterSpacing: 2,
                    color: '#E8F5E8',
                  }}
                >
                  {t.title[0]}
                </div>
                <div
                  style={{
                    fontFamily: 'Cinzel, serif',
                    fontWeight: 700,
                    fontSize: 15,
                    letterSpacing: 2,
                    color: accent,
                    textShadow: `0 0 8px ${accent}88`,
                  }}
                >
                  {t.title[1]}
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <span
                  style={{
                    ...SILK,
                    fontSize: 8,
                    color: AMBER,
                    letterSpacing: 1,
                    textShadow: glow(AMBER),
                  }}
                >
                  {holo ? `TOP 100 · #${holo} / 100` : t.tag}
                </span>
              </div>
              <div
                style={{
                  ...SILK,
                  fontSize: 6.5,
                  color: '#9FB89F',
                  textAlign: 'center',
                  lineHeight: 1.6,
                }}
              >
                {t.note[0]}
                <br />
                {t.note[1]}
              </div>
              <div style={{ flexGrow: 1 }} />
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    background: '#030803',
                    border: `1px solid ${AMBER}`,
                    borderRadius: 3,
                    padding: '2px 6px',
                  }}
                >
                  <Px name="lock" color={AMBER} scale={2} />
                  <span style={{ ...SILK, fontSize: 7, color: AMBER }}>LIÉE · NON FABRICABLE</span>
                </div>
                <span
                  style={{ ...SILK, fontSize: 9, color: '#E8F5E8' }}
                  data-testid="season-card-number"
                >
                  #{String(participant).padStart(4, '0')}
                </span>
              </div>
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span style={{ ...SILK, fontSize: 7, color: '#9FB89F' }}>#{season.code}-EV</span>
                <SeasonWordmark fs={7} />
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: 14,
              background: FRAME,
              boxShadow: '3px 3px 0 rgba(0,0,0,.5),0 22px 34px rgba(0,0,0,.55)',
            }}
          >
            <div style={{ position: 'absolute', inset: 4 }}>
              <Crt style={{ height: 328, borderRadius: 11 }}>
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 12,
                  }}
                >
                  <span
                    style={{
                      ...SILK,
                      fontSize: 64,
                      color: GREEN,
                      letterSpacing: 2,
                      textShadow: glow(GREEN),
                    }}
                  >
                    {season.code}
                  </span>
                  <SeasonWordmark fs={16} />
                  <div style={{ border: `1px solid ${AMBER}`, padding: '3px 8px' }}>
                    <span
                      style={{
                        ...SILK,
                        fontSize: 8,
                        color: AMBER,
                        letterSpacing: 1,
                        textShadow: glow(AMBER),
                      }}
                    >
                      {t.back}
                    </span>
                  </div>
                </div>
              </Crt>
            </div>
          </div>
        )}
      </div>
    </button>
  );
}
