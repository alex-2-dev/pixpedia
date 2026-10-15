import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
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
  if (!env.SMTP_HOST || !env.SMTP_FROM) {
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
      await transport.sendMail({ from: env.SMTP_FROM, ...mail });
      return true;
    },
  };
}
