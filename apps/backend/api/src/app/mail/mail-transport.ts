import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import { devOutboxEnabled } from './dev-outbox';

/** A message ready to leave: rendered, translated and addressed. */
export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  /** Absent: the platform's own name and address. */
  from?: string;
  replyTo?: string;
  bcc?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

/** The connection to the SMTP server. Only `MailProcessor` sends through it. */
@Injectable()
export class MailTransport implements OnModuleDestroy {
  private readonly transporter: Transporter;

  constructor(config: ConfigService) {
    const user = config.get<string>('MAIL_USER');
    this.transporter = createTransport(
      // Development with no SMTP server: serialise every message and keep it in a local mailbox
      // instead of failing to connect (see `dev-outbox.ts`).
      devOutboxEnabled(config)
        ? { jsonTransport: true }
        : {
            host: config.get<string>('MAIL_HOST'),
            // Read as a number. Nodemailer treats a string port as a hostname-ish value and the
            // connection fails with a message that names neither the port nor the cause.
            port: config.get<number>('MAIL_PORT', 587),
            // Implicit TLS on 465; STARTTLS on 587. This was hardcoded `false`, so a provider that
            // only offers 465 (a common default) could not be configured at all.
            secure: config.get<boolean>('MAIL_SECURE', false),
            auth: user ? { user, pass: config.get<string>('MAIL_PASSWORD') } : undefined,
          },
      {
        from: `"${config.get<string>('MAIL_FROM_NAME', 'Virtex')}" <${config.get<string>('MAIL_FROM_ADDRESS')}>`,
        // An attachment is bytes the caller already holds. Nodemailer would also read one from a path
        // or a URL, so a job written by anyone who reaches the queue could mail out a file of the server.
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    );
  }

  /** Hands the message to the server and returns nodemailer's answer. */
  send(message: OutgoingMail): Promise<unknown> {
    return this.transporter.sendMail(message);
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }
}
