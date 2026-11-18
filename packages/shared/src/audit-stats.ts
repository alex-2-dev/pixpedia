/**
 * Statistiques de l'audit des taux de drop (`pnpm audit:drops`) : loi binomiale exacte,
 * intervalle de Wilson, test du χ². Fonctions pures, sans dépendance.
 */

/** ln Γ(x), approximation de Lanczos (précision ~1e-15 pour x > 0). */
export function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const y = x - 1;
  let a = c[0]!;
  const t = y + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i]! / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

/** P(X = k) pour X ~ B(n, p). */
export function binomPmf(k: number, n: number, p: number): number {
  if (k < 0 || k > n) return 0;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  const logC = logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  return Math.exp(logC + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/**
 * p-valeur bilatérale exacte du test binomial : somme des P(X = i) inférieures ou égales à
 * P(X = k) (méthode de Clopper et Pearson « par vraisemblance »).
 */
export function binomTwoSided(k: number, n: number, p: number): number {
  if (n === 0) return 1;
  const pk = binomPmf(k, n, p);
  const tol = pk * (1 + 1e-7);
  let total = 0;
  for (let i = 0; i <= n; i++) {
    const pi = binomPmf(i, n, p);
    if (pi <= tol) total += pi;
  }
  return Math.min(1, total);
}

/** P(X <= k) et P(X >= k) pour X ~ B(n, p) : sens de l'écart. */
export function binomTails(k: number, n: number, p: number): { low: number; high: number } {
  let low = 0;
  for (let i = 0; i <= k; i++) low += binomPmf(i, n, p);
  let high = 0;
  for (let i = k; i <= n; i++) high += binomPmf(i, n, p);
  return { low: Math.min(1, low), high: Math.min(1, high) };
}

/** Intervalle de confiance de Wilson d'une proportion k / n (95 % par défaut). */
export function wilson(k: number, n: number, z = 1.959964): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 1 };
  const p = k / n;
  const z2 = z * z;
  const center = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** Bornes d'acceptation de B(n, p) : plus petit et plus grand k avec une queue >= alpha / 2. */
export function binomAcceptance(n: number, p: number, alpha = 0.05): { low: number; high: number } {
  let acc = 0;
  let low = 0;
  for (let k = 0; k <= n; k++) {
    acc += binomPmf(k, n, p);
    if (acc > alpha / 2) {
      low = k;
      break;
    }
  }
  acc = 0;
  let high = n;
  for (let k = n; k >= 0; k--) {
    acc += binomPmf(k, n, p);
    if (acc > alpha / 2) {
      high = k;
      break;
    }
  }
  return { low, high };
}

/** Fonction gamma incomplète régularisée supérieure Q(a, x) (Numerical Recipes, §6.2). */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  const gln = logGamma(a);
  if (x < a + 1) {
    // Série pour P(a, x).
    let sum = 1 / a;
    let del = sum;
    let ap = a;
    for (let n = 0; n < 1000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
    }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  // Fraction continue pour Q(a, x) (méthode de Lentz).
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}

/** p-valeur d'un χ² à `df` degrés de liberté. */
export function chiSquareP(stat: number, df: number): number {
  if (df <= 0) return 1;
  return gammaQ(df / 2, stat / 2);
}

/**
 * Test du χ² d'adéquation. Les classes dont l'effectif attendu est sous `minExpected` sont
 * regroupées avec la suivante (ordre des raretés : on regroupe les plus rares ensemble).
 */
export function chiSquare(
  observed: readonly number[],
  expected: readonly number[],
  minExpected = 5,
): { stat: number; df: number; p: number } {
  const obs: number[] = [];
  const exp: number[] = [];
  let o = 0;
  let e = 0;
  for (let i = 0; i < observed.length; i++) {
    o += observed[i]!;
    e += expected[i]!;
    if (e >= minExpected) {
      obs.push(o);
      exp.push(e);
      o = 0;
      e = 0;
    }
  }
  if (e > 0 || o > 0) {
    if (exp.length) {
      obs[obs.length - 1]! += o;
      exp[exp.length - 1]! += e;
    } else {
      obs.push(o);
      exp.push(e);
    }
  }
  if (exp.length < 2) return { stat: 0, df: 0, p: 1 };
  let stat = 0;
  for (let i = 0; i < exp.length; i++) stat += (obs[i]! - exp[i]!) ** 2 / exp[i]!;
  const df = exp.length - 1;
  return { stat, df, p: chiSquareP(stat, df) };
}

/**
 * Correction de Holm-Bonferroni : p-valeurs ajustées au nombre de tests (même ordre que
 * l'entrée). Une p-valeur ajustée sous 0,05 reste significative une fois tous les tests comptés.
 */
export function holm(ps: readonly number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const out = new Array<number>(m);
  let running = 0;
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    out[i] = running;
  });
  return out;
}
