import { fileURLToPath } from 'node:url';
import { Client, GatewayIntentBits } from 'discord.js';
import { loadLayout } from './layout';
import { applySetup, previewSetup } from './setup-apply';

/**
 * `pnpm discord:setup [--dry-run] [--prune] [--avatar]` : même travail que /setup-serveur,
 * depuis le terminal (DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, PUBLIC_URL). `--avatar` : l'avatar
 * du bot devient Pix (décision du 25/10 ; Discord limite ce changement à 2 par heure).
 */
const dry = process.argv.includes('--dry-run');
const prune = process.argv.includes('--prune');
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(process.env.DISCORD_BOT_TOKEN);
await new Promise<void>((r) => client.once('ready', () => r()));
const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID ?? '');
const layout = loadLayout();
const r = dry
  ? await previewSetup(guild, layout, client.user!.id, prune)
  : await applySetup(guild, layout, client.user!.id, {
      prune,
      publicUrl: process.env.PUBLIC_URL ?? 'https://alex2-server.fr/pixpedia',
    });
for (const c of r.changes.filter((x) => x.action !== 'keep')) {
  console.log(
    `${c.action.padEnd(7)} ${c.kind.padEnd(10)} ${c.name}${c.detail ? ` (${c.detail})` : ''}`,
  );
}
console.log(`\n${dry ? 'Aperçu' : 'Appliqué'} : ${r.summary}`);
if (process.argv.includes('--avatar') && !dry) {
  await client.user!.setAvatar(
    fileURLToPath(new URL('../../web/public/brand/pix-mascotte-avatar-512.png', import.meta.url)),
  );
  console.log('Avatar du bot : Pix.');
}
await client.destroy();
