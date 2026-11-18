import { describe, expect, it } from 'vitest';
import {
  binomAcceptance,
  binomPmf,
  binomTails,
  binomTwoSided,
  chiSquare,
  chiSquareP,
  holm,
  logGamma,
  wilson,
} from './audit-stats';

describe('stats (audit des taux de drop)', () => {
  it('logGamma : factorielles', () => {
    expect(Math.exp(logGamma(6))).toBeCloseTo(120, 9);
    expect(logGamma(101)).toBeCloseTo(363.73937555556347, 8);
  });

  it('loi binomiale : somme à 1, valeurs connues', () => {
    let s = 0;
    for (let k = 0; k <= 30; k++) s += binomPmf(k, 30, 0.2);
    expect(s).toBeCloseTo(1, 12);
    expect(binomPmf(0, 12770, 0.001)).toBeCloseTo(Math.exp(12770 * Math.log(0.999)), 12);
  });

  it('test binomial bilatéral exact', () => {
    // 3 Hall of Fame sur 12 770 cartes à 0,1 % : très improbable.
    expect(binomTwoSided(3, 12770, 0.001)).toBeCloseTo(0.002826, 5);
    // Valeur moyenne : p-valeur = 1.
    expect(binomTwoSided(5, 10, 0.5)).toBeCloseTo(1, 9);
    // Cas connu : 9 succès sur 10 à 0,5 → 0,021484375.
    expect(binomTwoSided(9, 10, 0.5)).toBeCloseTo(0.021484375, 9);
    const t = binomTails(1, 10, 0.5);
    expect(t.low).toBeCloseTo(11 / 1024, 12);
  });

  it('intervalle de Wilson et bornes d’acceptation', () => {
    const w = wilson(50, 100);
    expect(w.low).toBeCloseTo(0.4038, 3);
    expect(w.high).toBeCloseTo(0.5962, 3);
    const a = binomAcceptance(1000, 0.1);
    expect(a.low).toBeGreaterThanOrEqual(80);
    expect(a.high).toBeLessThanOrEqual(120);
  });

  it('χ² : p-valeurs connues et regroupement des petites classes', () => {
    expect(chiSquareP(3.841458820694124, 1)).toBeCloseTo(0.05, 9);
    expect(chiSquareP(11.070497693516351, 5)).toBeCloseTo(0.05, 9);
    expect(chiSquareP(0, 3)).toBe(1);
    const fit = chiSquare([55, 28, 12, 4, 1, 0], [55, 28, 12, 4, 0.9, 0.1]);
    // Les 3 dernières classes (5,0 attendus au total) sont regroupées.
    expect(fit.df).toBe(3);
    expect(fit.p).toBeGreaterThan(0.99);
    const off = chiSquare([800, 200], [500, 500]);
    expect(off.p).toBeLessThan(1e-10);
  });

  it('correction de Holm : ajustée au nombre de tests, ordre conservé', () => {
    expect(holm([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06]);
    expect(holm([0.0006, ...Array.from({ length: 179 }, () => 0.5)])[0]).toBeCloseTo(0.108, 9);
  });
});
