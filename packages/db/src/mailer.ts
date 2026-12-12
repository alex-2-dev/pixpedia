import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

const escape = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Version HTML d'un email texte (logo du 25/10) : logo fond clair en PNG (`alt="Pixpedia"`,
 * adresse absolue sur `PUBLIC_URL`), paragraphes, liens cliquables. Le texte reste envoyé aussi.
 */
export function mailHtml(text: string, publicUrl: string | undefined): string {
  const base = (publicUrl ?? '').replace(/\/+$/, '');
  const logo = base
    ? `<p style="margin:0 0 24px"><img src="${escape(base)}/brand/pixpedia-logo-fond-clair.png" alt="Pixpedia" width="224" height="86" style="display:block;border:0;image-rendering:pixelated"></p>`
    : '';
  const body = text
    .trim()
    .split(/\n{2,}/)
    .map(
      (para) =>
        `<p style="margin:0 0 16px">${escape(para)
          .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0f7f73">$1</a>')
          .replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
  return `<!doctype html><html lang="fr"><body style="margin:0;padding:24px;background:#EADFC8;color:#120E1A;font-family:'Alegreya Sans',Arial,sans-serif;font-size:16px;line-height:1.5"><div style="max-width:560px;margin:0 auto">${logo}${body}</div></body></html>`;
}

export interface Mailer {
  /** `false` si aucun envoi n'est configuré (le message n'est pas parti). */
  send(mail: Mail): Promise<boolean>;
  readonly configured: boolean;
}

/**
 * Envoi d'emails par SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`).
 * Sans SMTP : en dev, le message est écrit dans les logs (pour cliquer le lien) ; en
 * production, rien n'est envoyé et un avertissement est logué.
 */
export function createMailer(
  env: NodeJS.ProcessEnv,
  log: (msg: string) => void = console.warn,
): Mailer {
  // Bêta séparée : jamais d'email (sa base est une copie de celle du jeu).
  if (!env.SMTP_HOST || !env.SMTP_FROM || env.PIXPEDIA_ENV === 'beta') {
    const dev = env.NODE_ENV !== 'production';
    return {
      configured: false,
      async send(mail) {
        if (dev) log(`[mail] (dev, non envoyé) à ${mail.to} : ${mail.subject}\n${mail.text}`);
        else log(`[mail] SMTP non configuré : « ${mail.subject} » non envoyé.`);
        return false;
      },
    };
  }
  const port = Number(env.SMTP_PORT ?? 465);
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
  });
  return {
    configured: true,
    async send(mail) {
      await transport.sendMail({
        from: env.SMTP_FROM,
        ...mail,
        html: mailHtml(mail.text, env.PUBLIC_URL),
      });
      return true;
    },
  };
}
