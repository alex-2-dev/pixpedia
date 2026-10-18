/**
 * Empreinte d'appareil (lot 8, anti-abus du parrainage, §22.3) : quelques caractéristiques
 * stables du navigateur, hachées ici en SHA-256 ; seule l'empreinte part au serveur. Elle ne
 * sert qu'à repérer un parrain et un filleul sur le même appareil.
 */
export async function deviceFingerprint(): Promise<string | undefined> {
  try {
    const parts = [
      navigator.userAgent,
      navigator.language,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      `${screen.width}x${screen.height}x${screen.colorDepth}`,
      String(navigator.hardwareConcurrency ?? ''),
      String(navigator.maxTouchPoints ?? ''),
    ].join('|');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts));
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
  } catch {
    return undefined;
  }
}
