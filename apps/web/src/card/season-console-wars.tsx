import { useState, type CSSProperties, type ReactNode } from 'react';
import type { CardDesign } from '@pixpedia/shared';
import { Px } from './pixel';
import type { SeasonSeal } from './types';

/*
 * Saison CONSOLE WARS (S1, maquette validée le 06/12) : écran de sélection des jeux de combat
 * des années 90. Pack « VS », Édition Saison en cadre or et acier avec blason, dos « SELECT
 * YOUR SIDE », carte de participation « SOLDAT DES CONSOLE WARS ». Même géométrie que les
 * visuels PRESS START (carte 240 × 336, pack 210 × 330) : seuls l'habillage et les textes changent.
 */

export const CW_THEME = 'console-wars';
const GOLD = '#FFCC33';
const STEEL = '#C7CCDF';
const NIGHT = '#0D0F1A';
const STONE = '#171A2B';
const EDGE = '#2A2F4A';
const HARD = '#05060C';
const PARCH = '#F0F2FA';
const ASH = '#A9B0CC';
const SILK: CSSProperties = { fontFamily: 'Silkscreen, monospace' };
const CINZEL: CSSProperties = { fontFamily: 'Cinzel, serif', fontWeight: 700 };
/** Les cinq camps, dans l'ordre du planificateur (Nintendo, PlayStation, Xbox, Sega, PC). */
const CAMPS = [
  ['NINT.', '#E60012'],
  ['PLAY.', '#0070D1'],
  ['XBOX', '#107C10'],
  ['SEGA', '#1B3F8B'],
  ['PC', '#8A8F99'],
] as const;
const FRAME = `linear-gradient(160deg,${GOLD},#6B5313 38%,${STEEL} 62%,${GOLD})`;
const PANEL = `linear-gradient(115deg,transparent 0 62%,rgba(255,204,51,.08) 62% 65%,transparent 65%),radial-gradient(ellipse 80% 70% at 60% 0%,#1C2142,${NIGHT} 65%,${HARD})`;

/** Liseré des cinq camps. */
export function CampStripe({ height = 5, style }: { height?: number; style?: CSSProperties }) {
  return (
    <div style={{ display: 'flex', height, ...style }}>
      {CAMPS.map(([n, c]) => (
        <div key={n} style={{ flex: 1, background: c }} />
      ))}
    </div>
  );
}

/** Panneau de la page Saison (remplace l'écran CRT de PRESS START). */
export function CwPanel({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 6,
        background: PANEL,
        border: `2px solid ${EDGE}`,
        boxShadow: `4px 4px 0 ${HARD}`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Nom de la saison en titre doré à ombre dure, légèrement penché. */
export function CwTitle({ size, text }: { size: number; text: string }) {
  return (
    <span
      style={{
        ...CINZEL,
        fontWeight: 900,
        fontSize: size * 1.35,
        color: GOLD,
        letterSpacing: 1,
        textShadow: `3px 3px 0 ${HARD}`,
        display: 'inline-block',
        transform: 'skewX(-6deg)',
      }}
    >
      {text}
    </span>
  );
}

/** Blason de la saison (pointe en bas). */
function Shield({ code, size = 1 }: { code: string; size?: number }) {
  return (
    <div
      style={{
        width: 54 * size,
        height: 62 * size,
        background: GOLD,
        clipPath: 'polygon(0 0,100% 0,100% 70%,50% 100%,0 70%)',
        padding: 2,
        boxSizing: 'border-box',
        filter: `drop-shadow(3px 3px 0 ${HARD})`,
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          background: NIGHT,
          clipPath: 'polygon(0 0,100% 0,100% 70%,50% 100%,0 70%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: 8 * size,
          boxSizing: 'border-box',
        }}
      >
        <span style={{ ...SILK, fontSize: 15 * size, color: GOLD, lineHeight: 1 }}>{code}</span>
        <CampStripe height={3 * size} style={{ width: 28 * size, marginTop: 5 * size }} />
      </div>
    </div>
  );
}

/** Bandeau sous la carte (« ÉDITION SAISON 1 · LIÉE »). */
export function CwBanner({ number }: { number: number }) {
  return (
    <div
      data-testid="season-banner"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        background: NIGHT,
        border: `1px solid ${GOLD}`,
        borderRadius: 3,
        padding: '3px 8px',
        boxShadow: `2px 2px 0 ${HARD}`,
      }}
    >
      <span style={{ ...SILK, fontSize: 7, color: GOLD, letterSpacing: 1, whiteSpace: 'nowrap' }}>
        ÉDITION SAISON {number}
      </span>
      <span style={{ width: 1, height: 8, background: GOLD }} />
      <Px name="lock" color={STEEL} scale={2} />
      <span style={{ ...SILK, fontSize: 7, color: STEEL }}>LIÉE</span>
    </div>
  );
}

/** Blason et bandeau posés sur une carte Boss et plus (calques, `layers.tsx`). */
export function CwSealOverlay({ season }: { season: SeasonSeal }) {
  return <Shield code={season.code} size={0.8} />;
}

/** Édition Saison : cadre or et acier, liseré des camps, blason et bandeau. */
export function CwEdition({ season, children }: { season: SeasonSeal; children: ReactNode }) {
  return (
    <div style={{ position: 'absolute', inset: 0 }} data-edition="season">
      <div
        style={{
          position: 'absolute',
          inset: -5,
          borderRadius: 13,
          background: FRAME,
          boxShadow: `4px 4px 0 ${HARD}`,
        }}
      />
      <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
      <CampStripe
        height={5}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: '0 0 10px 10px',
          overflow: 'hidden',
          zIndex: 10,
        }}
      />
      <div style={{ position: 'absolute', right: -8, top: 104, zIndex: 11 }}>
        <Shield code={season.code} />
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
        <CwBanner number={season.number} />
      </div>
    </div>
  );
}

/** Tuiles des cinq camps et case « VS » (dos et pack). */
function SideSelect({ tile = 58 }: { tile?: number }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
        gap: 8,
        width: '100%',
      }}
    >
      {CAMPS.map(([n, c]) => (
        <div
          key={n}
          style={{
            height: tile,
            borderRadius: 5,
            background: `linear-gradient(160deg,${c},${HARD} 120%)`,
            border: `2px solid ${EDGE}`,
            boxShadow: `2px 2px 0 ${HARD}`,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            paddingBottom: 5,
            boxSizing: 'border-box',
          }}
        >
          <span style={{ ...SILK, fontSize: 7, color: '#fff', textShadow: '1px 1px 0 #000' }}>
            {n}
          </span>
        </div>
      ))}
      <div
        style={{
          height: tile,
          borderRadius: 5,
          border: `2px dashed ${EDGE}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span style={{ ...CINZEL, fontWeight: 900, fontSize: 22, color: GOLD }}>VS</span>
      </div>
    </div>
  );
}

/** Dos de l'Édition Saison : écran « SELECT YOUR SIDE ». */
export function CwBack({ season }: { season: SeasonSeal }) {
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
      <div
        style={{
          position: 'relative',
          height: '100%',
          borderRadius: 11,
          background: PANEL,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '20px 16px 14px',
          boxSizing: 'border-box',
        }}
      >
        <span style={{ ...SILK, fontSize: 10, color: GOLD, letterSpacing: 1 }}>
          SELECT YOUR SIDE
        </span>
        <div style={{ marginTop: 18, width: '100%' }}>
          <SideSelect />
        </div>
        <div style={{ marginTop: 'auto', ...CINZEL, fontWeight: 900, fontSize: 16, color: PARCH }}>
          PIXPEDIA
        </div>
        <div style={{ ...SILK, fontSize: 7, color: ASH, marginTop: 4 }}>
          SAISON {season.number}
          {season.cards ? ` · ${season.cards} CARTES` : ''}
        </div>
        <CampStripe height={5} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }} />
      </div>
    </div>
  );
}

/** Nom de la saison sur deux lignes (« CONSOLE / WARS »). */
function lines(name = 'CONSOLE WARS'): [string, string] {
  const words = name.toUpperCase().split(/\s+/).filter(Boolean);
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

/** Pack de saison fermé (210 × 330) : « VS » géant, liseré des camps, reflet. */
export function CwPackArt({ season, width = 210 }: { season: SeasonSeal; width?: number }) {
  const [l1, l2] = lines(season.name);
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
          background: `linear-gradient(160deg,${EDGE},${NIGHT} 60%,${HARD})`,
          border: `2px solid ${GOLD}`,
          boxSizing: 'border-box',
          padding: '14px 12px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          boxShadow: `4px 4px 0 #8A6A00,0 26px 40px rgba(0,0,0,.6)`,
          overflow: 'hidden',
        }}
      >
        <span style={{ ...SILK, fontSize: 9, color: ASH, letterSpacing: 1 }}>
          PACK DE SAISON · {season.code}
        </span>
        <CampStripe height={6} style={{ width: '100%', marginTop: 10 }} />
        <div
          style={{
            marginTop: 40,
            ...CINZEL,
            fontWeight: 900,
            fontSize: 70,
            lineHeight: 1,
            color: GOLD,
            textShadow: `4px 4px 0 ${HARD}`,
            transform: 'skewX(-8deg)',
          }}
        >
          VS
        </div>
        <div
          style={{
            marginTop: 22,
            ...CINZEL,
            fontWeight: 900,
            fontSize: 21,
            lineHeight: 1.1,
            textAlign: 'center',
            color: PARCH,
          }}
        >
          {l1}
          <br />
          {l2}
        </div>
        <div
          style={{
            marginTop: 'auto',
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ ...SILK, fontSize: 7, color: ASH }}>5 CARTES</span>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              border: `1px solid ${GOLD}`,
              borderRadius: 3,
              padding: '2px 6px',
            }}
          >
            <Px name="lock" color={GOLD} scale={2} />
            <span style={{ ...SILK, fontSize: 7, color: GOLD }}>LIÉES</span>
          </div>
        </div>
        <div
          className="c-sheen"
          style={
            {
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              '--sh': 'rgba(255,220,120,.2)',
              '--shd': '5s',
            } as CSSProperties
          }
        />
      </div>
    </div>
  );
}

/**
 * Carte de saison CONSOLE WARS : plaque d'identité (matricule = numéro de participation),
 * terminal, « SOLDAT DES CONSOLE WARS ». Dos : « SELECT YOUR SIDE ».
 */
export function CwEventCard({
  season,
  participant,
  holo,
  width = 240,
  design,
}: {
  season: Pick<SeasonSeal, 'code' | 'number'>;
  participant: number;
  holo?: number | null;
  width?: number;
  design?: CardDesign | null;
}) {
  const [back, setBack] = useState(false);
  const title = design ? [design.line1, design.line2] : ['SOLDAT DES', 'CONSOLE WARS'];
  const accent = design?.accent ?? GOLD;
  const term = [
    `> ${design?.terminal ?? 'FACTION ............ ENGAGÉE'}`,
    `> SAISON ............. ${String(season.number).padStart(2, '0')}`,
    '> PLAYER_1 ........... READY',
  ];
  const num = `#${String(participant).padStart(4, '0')}`;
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
          transform: `scale(${width / 240})`,
          transformOrigin: 'top left',
          position: 'relative',
        }}
      >
        {!back ? (
          <div style={{ position: 'absolute', inset: 0, filter: `drop-shadow(4px 4px 0 ${HARD})` }}>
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
                background: `linear-gradient(170deg,${STONE},${HARD})`,
                padding: '12px 12px 10px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                textAlign: 'left',
                overflow: 'hidden',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ ...SILK, fontSize: 8, color: GOLD }}>CONSOLE WARS</span>
                <span style={{ ...SILK, fontSize: 7, color: ASH }}>
                  {season.number === 1 ? 'S1 · LANCEMENT' : `SAISON ${season.number}`}
                </span>
              </div>
              <div
                style={{
                  margin: '16px auto 0',
                  width: 128,
                  height: 80,
                  borderRadius: 14,
                  background: `linear-gradient(160deg,#E4E8F5,#8D93AD)`,
                  border: `2px solid ${HARD}`,
                  boxShadow: `3px 3px 0 ${HARD}`,
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  paddingLeft: 14,
                  boxSizing: 'border-box',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: 9,
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: NIGHT,
                  }}
                />
                <span style={{ ...SILK, fontSize: 7, color: STONE }}>MATRICULE</span>
                <span
                  style={{ ...SILK, fontSize: 16, color: NIGHT }}
                  data-testid="season-card-number"
                >
                  {num}
                </span>
              </div>
              <div
                style={{
                  ...SILK,
                  marginTop: 14,
                  fontSize: 6.5,
                  color: ASH,
                  lineHeight: 1.9,
                  whiteSpace: 'nowrap',
                }}
              >
                {term.map((l) => (
                  <div key={l}>{l}</div>
                ))}
              </div>
              <div style={{ marginTop: 'auto', ...CINZEL, fontSize: 13, color: ASH }}>
                {title[0]}
              </div>
              <div
                style={{
                  ...CINZEL,
                  fontWeight: 900,
                  fontSize: 20,
                  lineHeight: 1.05,
                  color: accent,
                  textShadow: `2px 2px 0 ${HARD}`,
                }}
              >
                {title[1]}
              </div>
              <div
                style={{
                  marginTop: 8,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    border: `1px solid ${GOLD}`,
                    borderRadius: 3,
                    padding: '2px 6px',
                  }}
                >
                  <Px name="lock" color={GOLD} scale={2} />
                  <span style={{ ...SILK, fontSize: 7, color: GOLD }}>
                    {holo ? `TOP 100 · #${holo}` : 'LIÉE · NON FABRICABLE'}
                  </span>
                </div>
                <span style={{ ...SILK, fontSize: 7, color: ASH }}>#{season.code}-EV</span>
              </div>
              <CampStripe
                height={5}
                style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
              />
            </div>
          </div>
        ) : (
          <CwBack season={{ code: season.code, number: season.number, cards: 0 }} />
        )}
      </div>
    </button>
  );
}
