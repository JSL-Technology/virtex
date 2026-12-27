import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { DEFAULT_LANGUAGE, LanguageCode, matchLanguage, type Place } from '@virtex/shared/types';
import { User } from '../users/entities/user.entity/user.entity';
import { currentLanguage } from '../i18n/request-locale';
import { FrontendUrlService } from './frontend-url.service';
import { MAIL_JOB_OPTIONS, MAIL_QUEUE, MailJob } from './mail.queue';

/**
 * Transactional email, enqueued rather than sent inline.
 *
 * Every method here used to `await mailerService.sendMail(...)` directly, with no try/catch
 * anywhere in the class. That put an SMTP round trip on the request thread, gave a transient
 * failure no second chance, and — in `UsersService.inviteUser`, which sent inside its database
 * transaction — let an unreachable mail server roll back the user it had just created.
 *
 * The public surface is unchanged; what changed is that the promise now resolves when the job is
 * durably queued, and `MailProcessor` does the delivery with retries and backoff.
 *
 * ## Language
 *
 * Every subject was a Spanish literal written here, and every template declared `<html lang="es">`
 * — while the LINK inside the body was built from `user.preferredLanguage`, so an English-speaking
 * customer received a Spanish email pointing at an English page. `sendPasswordResetEmail` did both
 * of those things four lines apart.
 *
 * Now the subject travels as a key and the language travels with the job, resolved from the
 * RECIPIENT and not from whoever triggered the send: an administrator inviting a colleague sends
 * the invitation in the colleague's language.
 *
 * A recipient with no stored preference falls back to the language of the request that caused the
 * email — which, for a signup or a password reset, is the language the person was actually
 * reading a moment ago, and is a far better guess than a global default.
 */
/** How a company appears on the documents it e-mails. */
export interface MailIdentity {
  senderName: string;
  replyTo: string | null;
  copyTo: string | null;
}

/** What a letter needs to know of the person it goes to. */
export type Addressee = Pick<User, 'email' | 'firstName' | 'preferredLanguage'>;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly mailQueue: Queue<MailJob>,
    private readonly configService: ConfigService,
    // Every link into the web client goes through this. Built inline at each call site, they
    // were all pointing at routes that do not exist — see FrontendUrlService for the list.
    private readonly links: FrontendUrlService,
  ) {}

  /**
   * Hand one email to the queue.
   *
   * Throws when the job cannot be queued at all — that is a Redis outage, not a mail problem, and
   * the callers that must know (signup verification, password reset) still find out. What no
   * longer reaches them is an SMTP failure, which is the queue's business.
   */
  private async enqueue(job: MailJob, options: { jobId?: string } = {}): Promise<void> {
    // A caller that must not send the same e-mail twice names the job: BullMQ adds nothing for an
    // id it already holds, so a retried hand-off does not become a second e-mail.
    await this.mailQueue.add(job.template, job, options.jobId ? { ...MAIL_JOB_OPTIONS, jobId: options.jobId } : MAIL_JOB_OPTIONS);
  }

  /**
   * The language one email is written in.
   *
   * The recipient's stored preference when they have one; otherwise the language of the request
   * that triggered the send, which is what the person was reading a moment ago. Falls back to the
   * default only outside a request — a scheduled job, a webhook.
   */
  private languageFor(recipient?: { preferredLanguage?: string | null } | null): LanguageCode {
    return matchLanguage(recipient?.preferredLanguage) ?? currentLanguage() ?? DEFAULT_LANGUAGE;
  }

  /** The address every message leaves from: the platform's authenticated sending domain. */
  get platformAddress(): string | null {
    return this.configService.get<string>('MAIL_FROM_ADDRESS') ?? null;
  }

  /** The product name, from configuration, so it is one value rather than a literal per email. */
  private get appName(): string {
    return this.configService.get<string>('APP_NAME', 'Virtex');
  }

  /**
   * Common context every template needs.
   *
   * `logoUrl` and `appUrl` are here rather than in each template because the header lives in the
   * shared `shell` partial: leaving them to the caller is how the old templates ended up shipping
   * `<img src="">` and `<a href="">` — a broken image and a link to nowhere, in production.
   */
  private baseContext(): Record<string, unknown> {
    return {
      appName: this.appName,
      currentYear: new Date().getFullYear(),
      appUrl: this.links.home(),
      logoUrl: this.links.brandTile(),
    };
  }

  /**
   * A test message, sent to the person configuring the company's outgoing mail, exactly as a
   * customer would receive a document: same sender name, same Reply-To, same copy.
   */
  async sendMailIdentityTest(params: { to: string; name: string; language: string | null | undefined; identity: MailIdentity }): Promise<void> {
    await this.enqueue({
      to: params.to,
      subjectKey: 'mail.mail_test.subject',
      subjectParams: { company: params.identity.senderName },
      language: matchLanguage(params.language) ?? currentLanguage() ?? DEFAULT_LANGUAGE,
      template: 'mail-test',
      context: {
        ...this.baseContext(),
        name: params.name,
        senderName: params.identity.senderName,
        replyTo: params.identity.replyTo,
      },
      fromName: params.identity.senderName,
      replyTo: params.identity.replyTo,
      bcc: params.identity.copyTo,
    });
  }

  async sendPasswordResetEmail(user: User, token: string, expiration: string) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.password_reset.subject',
      language,
      template: 'password-reset',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        resetLink: this.links.passwordReset(token, language),
        // The duration travels as a count and a unit key, so the template pluralises through
        // CLDR. It used to be built here as `${value} minuto${value > 1 ? 's' : ''}` — Spanish
        // grammar written into TypeScript, and wrong for 1.5 in any language.
        expiration: this.parseDuration(expiration),
      },
    });
  }

  /**
   * `'15m'` → `{ count: 15, unitKey: 'time.minutes' }`, which the template pluralises through
   * CLDR in the reader's language.
   *
   * Always returns both fields. The mail templates run with Handlebars `strict: true`, which
   * throws on a missing property rather than rendering an empty string, so an unparseable value
   * must still produce something renderable — `time.limited_time` says "a limited time", which is
   * true, rather than inventing a number that is not.
   */
  private parseDuration(time: string): { count: number; unitKey: string } {
    const unitKey =
      typeof time === 'string' && time.length >= 2
        ? { m: 'time.minutes', h: 'time.hours', d: 'time.days' }[time.slice(-1).toLowerCase()]
        : undefined;
    const count = Number.parseInt(String(time).slice(0, -1), 10);

    if (!unitKey || Number.isNaN(count)) {
      this.logger.warn(`Unparseable link expiry "${time}"; the email will not name a duration.`);
      return { count: 0, unitKey: 'time.limited_time' };
    }
    return { count, unitKey };
  }

  /**
   * Tell the owner their account has been locked, and give them a way out (QA C-09).
   *
   * Sent when too many failed sign-ins lock the account, and again (throttled) when the owner
   * signs in with the right password while it is still locked. Goes to the address on the
   * account, so whoever triggered the lock — the owner mistyping, or somebody guessing — is not
   * the one who receives the link.
   */
  async sendAccountLockedEmail(user: User, token: string, minutes: number, validHours: number) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.account_locked.subject',
      subjectParams: { appName: this.appName },
      language,
      template: 'account-locked',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        minutes,
        validHours,
        unlockUrl: this.links.unlockAccount(token, language),
        resetPasswordUrl: this.links.forgotPassword(language),
      },
    });
  }

  /**
   * Tell somebody their account was entered from a place its previous use makes unlikely. To the
   * address on the account, which whoever got in with a stolen password does not control.
   */
  async sendSuspiciousSignInEmail(user: Addressee, signIn: { place: Place; previousPlace: Place; at: Date }) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.suspicious_sign_in.subject',
      subjectParams: { appName: this.appName },
      language,
      template: 'suspicious-sign-in',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        ...signIn,
        sessionsUrl: this.links.accountSecurity(),
        resetPasswordUrl: this.links.forgotPassword(language),
      },
    });
  }

  async sendUserInvitation(user: User, token: string) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.invitation.subject',
      subjectParams: { appName: this.appName },
      language,
      template: 'user-invitation',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        // Was `?token=` while the page reads only `#token=`, so the invitation arrived without one.
        url: this.links.setPasswordFromInvitation(token, language),
      },
    });
  }

  /**
   * Send a customer their invoice, with the PDF attached (QA A-09: "Enviar por correo" did
   * nothing). Written in the customer's document language, which is what the invoice itself is in.
   */
  async sendInvoiceEmail(params: {
    to: string;
    language: string | null | undefined;
    invoiceNumber: string;
    customerName: string;
    companyName: string;
    total: string;
    dueDate: string | null;
    message?: string | null;
    pdf: Buffer;
    /** The company's identity on the message: its name as sender, its address for replies. */
    identity?: MailIdentity;
  }): Promise<void> {
    const language = matchLanguage(params.language) ?? currentLanguage() ?? DEFAULT_LANGUAGE;
    await this.enqueue({
      to: params.to,
      subjectKey: 'mail.invoice.subject',
      subjectParams: { number: params.invoiceNumber, company: params.companyName },
      language,
      template: 'invoice',
      context: {
        ...this.baseContext(),
        invoiceNumber: params.invoiceNumber,
        customerName: params.customerName,
        companyName: params.companyName,
        total: params.total,
        dueDate: params.dueDate,
        message: params.message ?? null,
        // The footer then invites a reply instead of forbidding one (see `partials/shell.hbs`).
        replyTo: params.identity?.replyTo ?? null,
      },
      fromName: params.identity?.senderName ?? null,
      replyTo: params.identity?.replyTo ?? null,
      bcc: params.identity?.copyTo ?? null,
      attachments: [
        {
          filename: `${params.invoiceNumber}.pdf`,
          contentBase64: params.pdf.toString('base64'),
          contentType: 'application/pdf',
        },
      ],
    });
  }

  /**
   * Remind a customer of an invoice still owed, with the invoice PDF attached. Written in the
   * invoice's own language; the amounts arrive already formatted the way the document states them.
   * `message` is the note a person reviewed (and may have had the assistant draft); the template
   * states the figures itself, so a reminder with no note is still complete.
   */
  async sendPaymentReminder(params: {
    to: string;
    language: string | null | undefined;
    invoiceNumber: string;
    customerName: string;
    companyName: string;
    balance: string;
    dueDate: string | null;
    overdue: boolean;
    message?: string | null;
    pdf?: Buffer | null;
    identity?: MailIdentity;
    /** Names the queued job (no `:`, BullMQ's separator), so the same reminder is queued once. */
    jobId?: string;
  }): Promise<void> {
    const language = matchLanguage(params.language) ?? currentLanguage() ?? DEFAULT_LANGUAGE;
    await this.enqueue({
      to: params.to,
      // From the catalogue, like every subject: it and the body cannot end up in two languages.
      subjectKey: 'mail.payment_reminder.subject',
      subjectParams: { number: params.invoiceNumber, company: params.companyName },
      language,
      template: 'payment-reminder',
      context: {
        ...this.baseContext(),
        invoiceNumber: params.invoiceNumber,
        customerName: params.customerName,
        companyName: params.companyName,
        balance: params.balance,
        dueDate: params.dueDate,
        overdue: params.overdue,
        message: params.message ?? null,
        replyTo: params.identity?.replyTo ?? null,
      },
      fromName: params.identity?.senderName ?? null,
      replyTo: params.identity?.replyTo ?? null,
      bcc: params.identity?.copyTo ?? null,
      ...(params.pdf
        ? {
            attachments: [
              {
                filename: `${params.invoiceNumber}.pdf`,
                contentBase64: params.pdf.toString('base64'),
                contentType: 'application/pdf',
              },
            ],
          }
        : {}),
    }, { jobId: params.jobId });
  }

  /**
   * Tell somebody who already has an account that they now have access to another organization
   * they themselves created — a returning customer registering a further company.
   *
   * Never used for an invitation: an invitation for an existing account is a request the person
   * accepts (`sendOrganizationInvitationEmail`), not access granted on somebody else's say-so.
   */
  async sendAddedToOrganizationEmail(user: Addressee, organizationName: string) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.organization_added.subject',
      subjectParams: { organization: organizationName },
      language,
      template: 'organization-added',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        organizationName,
        url: this.links.login(undefined, language),
      },
    });
  }

  /**
   * Tell somebody who already has an account that a tenant has INVITED them — not added them.
   *
   * The difference is the point. Adding an existing identity to a tenant on the inviter's say-so
   * handed that tenant's administrators authority over a person who had agreed to nothing, so an
   * invitation for an existing account is now a pending request that only its addressee can
   * accept, from their own session. This email says so, and links to sign-in rather than to any
   * one-click "accept": accepting is an authenticated act.
   */
  async sendOrganizationInvitationEmail(user: User, organizationName: string) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.organization_invitation.subject',
      subjectParams: { organization: organizationName, appName: this.appName },
      language,
      template: 'organization-invitation',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        organizationName,
        url: this.links.login(undefined, language),
      },
    });
  }

  /**
   * Somebody tried to sign up with an address that already has an account.
   *
   * The account exists, so its owner's preference is knowable — but this method is reached from
   * the public signup form, which deliberately does not load the user (telling the caller whether
   * an address exists is the enumeration leak this email exists to avoid). The request language is
   * the right answer here: it is the language the person filling in the form was reading.
   */
  async sendDuplicateRegistrationEmail(email: string, name: string) {
    const language = this.languageFor(null);

    await this.enqueue({
      to: email,
      subjectKey: 'mail.duplicate_registration.subject',
      language,
      template: 'duplicate-registration',
      context: {
        ...this.baseContext(),
        name,
        loginUrl: this.links.login(undefined, language),
        resetPasswordUrl: this.links.forgotPassword(language),
      },
    });
  }

  /**
   * Tell somebody their payment went through but their account could not be created.
   *
   * Payment-first signup means the charge happens before the account exists, so this failure
   * leaves a real customer with a real charge and nothing to show for it. Silence was the
   * previous behaviour and it is the worst one: the screen told them to "sign in in a few
   * minutes" to an account that does not exist, with no reference to quote to support.
   */
  async sendRegistrationFailedEmail(email: string, name: string, reference: string) {
    const language = this.languageFor(null);

    await this.enqueue({
      to: email,
      subjectKey: 'mail.registration_failed.subject',
      language,
      template: 'registration-failed',
      context: {
        ...this.baseContext(),
        name,
        registerUrl: this.links.register(language),
        reference,
      },
    });
  }

  async sendVerificationCodeEmail(email: string, code: string, name: string) {
    await this.enqueue({
      to: email,
      subjectKey: 'mail.verification_code.subject',
      language: this.languageFor(null),
      template: 'verification-code',
      context: { ...this.baseContext(), name, code },
    });
  }

  // H-01 FIX: Sends a confirmation link to the *new* address before the change is applied.
  // The token is a 32-byte hex nonce — SHA-256 hash is stored in DB, raw value in link.
  async sendEmailChangeConfirmation(newEmail: string, rawToken: string, firstName: string) {
    await this.enqueue({
      to: newEmail,
      subjectKey: 'mail.email_change.subject',
      language: this.languageFor(null),
      template: 'email-change-confirm',
      context: {
        ...this.baseContext(),
        name: firstName,
        confirmUrl: this.links.confirmEmailChange(rawToken),
        expiresMinutes: 15,
      },
    });
  }

  /**
   * Warn the address that is losing the account.
   *
   * The confirmation above goes to the NEW address, which is the wrong side for the case that
   * actually needs a signal: a hijacked session changing the email silently redirects account
   * recovery, and the legitimate owner learns nothing. The old address is the one channel the
   * attacker no longer controls at that point.
   */
  async sendEmailChangedNotice(previousEmail: string, firstName: string, newEmail: string) {
    await this.enqueue({
      to: previousEmail,
      subjectKey: 'mail.email_changed_notice.subject',
      language: this.languageFor(null),
      template: 'email-changed-notice',
      context: { ...this.baseContext(), name: firstName, newEmail },
    });
  }

  /**
   * A billing or quota notice, to everybody in the tenant who can act on it.
   *
   * One job per recipient rather than one job with many addresses: a bounce for one person must
   * not stop the others being told, BullMQ retries per job — and each of them reads in their own
   * language, which a single multi-recipient job could not do.
   */
  async sendBillingNotice(
    recipients: readonly { email: string; firstName?: string; preferredLanguage?: string | null }[],
    notice: { titleKey: string; bodyKey: string; params?: Record<string, unknown> },
  ): Promise<void> {
    const billingUrl = this.links.billing();

    for (const recipient of recipients) {
      await this.enqueue({
        to: recipient.email,
        subjectKey: notice.titleKey,
        subjectParams: notice.params,
        language: this.languageFor(recipient),
        template: 'billing-notice',
        context: {
          ...this.baseContext(),
          name: recipient.firstName,
          titleKey: notice.titleKey,
          bodyKey: notice.bodyKey,
          params: notice.params ?? {},
          billingUrl,
        },
      });
    }
  }

  /**
   * The welcome, sent once an account actually exists.
   *
   * Fired from `WelcomeEmailListener`, which holds it until the registration transaction commits:
   * a greeting for an account that rolled back is worse than no greeting at all.
   *
   * The organization's name travels with it because a customer can own several tenants, and
   * "your account is ready" without saying WHICH account is a question, not an answer.
   */
  async sendWelcomeEmail(user: Addressee, organizationName: string) {
    const language = this.languageFor(user);

    await this.enqueue({
      to: user.email,
      subjectKey: 'mail.welcome.subject',
      subjectParams: { appName: this.appName },
      language,
      template: 'welcome',
      context: {
        ...this.baseContext(),
        name: user.firstName,
        organizationName,
        dashboardUrl: this.links.workspaceHome(),
      },
    });
  }

  /**
   * The code and magic link that confirm a new registrant's email address.
   *
   * `name` is nullable and the template greets without one when it is absent — the caller used to
   * pass the literal `'Usuario'`, so every registration email opened "Hola Usuario" regardless of
   * who was reading it or in what language. A placeholder that looks like a name is worse than no
   * name: it reads as a mail-merge that failed.
   */
  async sendRegistrationEmailVerification(
    email: string,
    code: string,
    name: string | null,
    magicLinkUrl: string,
    expiresMinutes: number,
    language?: string | null,
  ) {
    await this.enqueue({
      to: email,
      subjectKey: 'mail.registration_verify.subject',
      language: this.languageFor({ preferredLanguage: language ?? null }),
      template: 'registration-email-verify',
      context: { ...this.baseContext(), name, code, magicLinkUrl, expiresMinutes },
    });
  }
}
