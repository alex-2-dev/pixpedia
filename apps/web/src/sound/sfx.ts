import type { Rarity } from '@pixpedia/shared';

/**
 * Sons du jeu (lot 6), synthétisés en 8 bits avec Web Audio : aucun fichier à charger. Joués
 * seulement après un geste du joueur (règle des navigateurs) et si l'option « Sons » est
 * active. **Anti-fuite** : un son qui dépend de la rareté ne part qu'après la révélation
 * serveur de la carte, jamais pendant la déchirure ou face cachée.
 */
export type Sfx =
  | 'tear'
  | 'flip'
  | 'reveal-starter'
  | 'reveal-bonus'
  | 'reveal-combo'
  | 'drop-boss'
  | 'drop-final'
  | 'drop-hof'
  | 'finish'
  | 'recap'
  | 'click'
  | 'success'
  | 'anvil';

let ctx: AudioContext | null = null;
let enabled = true;
let volume = 0.5;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}
export function setSoundVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Une note carrée (ou triangle) avec enveloppe courte, façon console 8 bits. */
function note(
  a: AudioContext,
  out: AudioNode,
  freq: number,
  at: number,
  dur: number,
  type: OscillatorType = 'square',
  gain = 0.18,
) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** Bruit filtré (déchirure du pack). */
function noise(a: AudioContext, out: AudioNode, at: number, dur: number) {
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.setValueAtTime(800, at);
  f.frequency.exponentialRampToValueAtTime(4000, at + dur);
  const g = a.createGain();
  g.gain.value = 0.35;
  src.connect(f).connect(g).connect(out);
  src.start(at);
}

const C5 = 523.25;
const semis = (n: number) => C5 * 2 ** (n / 12);
/** Arpège montant (degrés en demi-tons depuis do5). */
function arp(
  a: AudioContext,
  out: AudioNode,
  t: number,
  steps: number[],
  len: number,
  type?: OscillatorType,
) {
  steps.forEach((s, i) => note(a, out, semis(s), t + i * len, len * 1.6, type));
}

export function play(sfx: Sfx) {
  if (!enabled || volume <= 0) return;
  const a = audio();
  if (!a) return;
  const out = a.createGain();
  out.gain.value = volume;
  out.connect(a.destination);
  const t = a.currentTime + 0.01;
  switch (sfx) {
    case 'tear':
      noise(a, out, t, 0.35);
      break;
    case 'flip':
      note(a, out, 880, t, 0.05, 'triangle', 0.12);
      note(a, out, 1320, t + 0.04, 0.06, 'triangle', 0.1);
      break;
    case 'click':
      note(a, out, 660, t, 0.04, 'square', 0.08);
      break;
    case 'reveal-starter':
      note(a, out, semis(0), t, 0.12, 'triangle');
      break;
    case 'reveal-bonus':
      arp(a, out, t, [0, 7], 0.07, 'triangle');
      break;
    case 'reveal-combo':
      arp(a, out, t, [0, 4, 7, 12], 0.06);
      break;
    case 'drop-boss':
      arp(a, out, t, [-12, -5, 0, 3, 7], 0.08);
      break;
    case 'drop-final':
      arp(a, out, t, [-12, -8, -5, 0, 4, 7, 12], 0.07);
      note(a, out, semis(12), t + 0.55, 0.5, 'square', 0.14);
      break;
    case 'drop-hof':
      // Fanfare : arpège, puis accord tenu.
      arp(a, out, t, [0, 4, 7, 12, 16, 19, 24], 0.07);
      for (const s of [12, 16, 19]) note(a, out, semis(s), t + 0.55, 0.9, 'square', 0.1);
      note(a, out, semis(0), t + 0.55, 0.9, 'triangle', 0.16);
      break;
    case 'finish':
      arp(a, out, t, [19, 24, 28, 31], 0.04, 'triangle');
      break;
    case 'recap':
      arp(a, out, t, [0, 5, 9, 12], 0.09, 'triangle');
      break;
    case 'success':
      arp(a, out, t, [7, 12, 16], 0.08);
      break;
    case 'anvil':
      // Coup de marteau sur l'enclume (forge) : choc bref et tintement métallique.
      noise(a, out, t, 0.06);
      note(a, out, 1760, t, 0.12, 'square', 0.08);
      note(a, out, 2637, t + 0.01, 0.22, 'triangle', 0.07);
      break;
  }
}

/** Son de la carte révélée selon sa rareté (sans drop plein écran : Starter à Combo). */
export function revealSound(rarity: Rarity): Sfx {
  if (rarity === 'hof') return 'drop-hof';
  if (rarity === 'final') return 'drop-final';
  if (rarity === 'boss') return 'drop-boss';
  return `reveal-${rarity}`;
}
