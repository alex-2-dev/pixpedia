import { BlockList, isIPv4 } from 'node:net';
import type { FastifyRequest } from 'fastify';

/**
 * IP du joueur, pour la limitation de débit. Derrière Cloudflare, toutes les requêtes
 * arrivent depuis les IP de Cloudflare : la vraie adresse est dans `CF-Connecting-IP`.
 * L'en-tête n'est fiable que parce que Nginx n'accepte que les IP de Cloudflare sur /pixpedia/.
 */
export function clientIp(req: Pick<FastifyRequest, 'headers' | 'ip'>): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  return req.ip;
}

/** Réseaux internes : le Nginx du conteneur web (et la boucle locale en dev et en test). */
const PRIVATE = new BlockList();
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');

/**
 * Adresse du client pour les décisions de sécurité (liste d'adresses du dashboard, journal) :
 * l'en-tête de Cloudflare n'est cru que si la connexion vient d'un proxy interne (notre Nginx).
 * Une requête directe ne peut donc pas se faire passer pour une autre adresse.
 */
export function trustedClientIp(req: Pick<FastifyRequest, 'headers' | 'socket'>): string {
  const peer = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const fromProxy = peer && PRIVATE.check(peer, isIPv4(peer) ? 'ipv4' : 'ipv6');
  if (fromProxy) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim();
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real.trim()) return real.trim();
  }
  return peer;
}
