import { Injectable, Logger } from '@nestjs/common';
import { nextDueDateOf } from '../shared/statements/open-installments';
import { In, Repository } from 'typeorm';
import { AiAssistPort } from '../contracts/ai/ai-assist.contract';
import { PaymentLikelihoodRegistry } from '../contracts/ai/payment-likelihood.contract';
import { EntitlementsPort, featureNotInPlan } from '../saas/contracts/entitlements.contract';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../i18n/localized.exception';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { InvoicesService } from '../invoices/invoices.service';
import { InvoiceRendererService } from '../invoices/services/invoice-renderer.service';
import { MessageTone } from '../invoices/dto/compose-invoice-message.dto';
import { MailService } from '../mail/mail.service';
import { applyBranchScope, assertDocumentInScope, loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { convert, roundAmount, toCents } from '../common/money';
import { CollectionAction, CollectionReason, rankCollection, TONE_FOR_ACTION } from './collection-priority';
import { CollectionActivity } from './entities/collection-activity.entity';
import { CollectionsWorklistQueryDto, LogCollectionActivityDto } from './dto/collections.dto';
import { REMINDER_SYSTEM, REMINDER_TONES } from './reminder-prompt';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

export interface CollectionsWorklistItem {
  invoiceId: string;
  number: string;
  customerId: string;
  customerName: string;
  email: string | null;
  /** Where a reminder for this invoice may go: the customer's address, then its contacts'. */
  addresses: string[];
  phone: string | null;
  issueDate: string;
  dueDate: string;
  daysOverdue: number;
  currencyCode: string;
  balance: number;
  /** In the base currency, at the invoice's own rate: what the ranking weighs. */
  balanceBase: number;
  pBy7: number | null;
  pBy30: number;
  expectedDate: string | null;
  likelihoodSource: 'projection' | 'age';
  doubtful: boolean;
  priority: number;
  action: CollectionAction;
  suggestedTone: MessageTone | null;
  reasons: CollectionReason[];
  lastContact: { kind: string; occurredAt: Date; outcome: string | null } | null;
  openPromise: { date: string; amount: number | null } | null;
  brokenPromises: number;
  draftReminderId: string | null;
}

export interface CollectionsWorklist {
  asOfDate: string;
  baseCurrency: string;
  /** When the projection the likelihoods come from was computed; null: ranked by age alone. */
  projectionAt: Date | null;
  totals: { invoices: number; balanceBase: number; overdueBase: number; byAction: Record<string, number> };
  total: number;
  items: CollectionsWorklistItem[];
}

/** A promise is broken the day after its date passes with the invoice still open. */
const PROMISE_GRACE_DAYS = 1;

/**
 * Collections: who to chase, what was done, and the reminder itself.
 *
 * The worklist ranks every open invoice the person may see (their branches) by `rankCollection`,
 * from the balance, how overdue it is, how likely it is to arrive on its own (the cash-flow
 * projection, through `PaymentLikelihoodRegistry`), and what collections has already done — a
 * promise broken, a promise in date, a reminder sent yesterday.
 *
 * A reminder is always seen by a person before it leaves. It can be drafted (by the person, or by
 * the assistant through the copilot or a workflow), and is sent from here: by e-mail, from the
 * company's identity, in the invoice's language, with the invoice attached. The assistant writes
 * the note only; the figures in it are checked against the invoice and the template states them
 * itself.
 */
@Injectable()
export class CollectionsService {
  private readonly logger = new Logger(CollectionsService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    @InjectTenantRepository(CollectionActivity) private readonly activities: Repository<CollectionActivity>,
    private readonly invoices: InvoicesService,
    private readonly renderer: InvoiceRendererService,
    private readonly mail: MailService,
    private readonly likelihood: PaymentLikelihoodRegistry,
    private readonly ai: AiAssistPort,
    private readonly entitlements: EntitlementsPort,
  ) {}

  // ── the worklist ─────────────────────────────────────────────────────────

  async worklist(organizationId: string, actorUserId: string | null, query: CollectionsWorklistQueryDto = {}): Promise<CollectionsWorklist> {
    const manager = this.db.manager;
    const [asOfDate, baseCurrency] = await Promise.all([
      organizationToday(manager, organizationId),
      organizationBaseCurrency(manager, organizationId),
    ]);

    const qb = this.db
      .getRepository(Invoice)
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.customer', 'customer')
      .leftJoinAndSelect('customer.contacts', 'contact')
      .where('invoice.organizationId = :organizationId', { organizationId })
      .andWhere('invoice.status IN (:...statuses)', { statuses: [InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID] })
      .andWhere('invoice.balance > 0');
    if (query.customerId) qb.andWhere('invoice.customerId = :customerId', { customerId: query.customerId });
    if (actorUserId || query.branchId) {
      applyBranchScope(qb, 'invoice', await loadBranchScope(manager, organizationId, actorUserId), query.branchId ?? null);
    }
    const open = await qb.getMany();

    const ids = open.map((invoice) => invoice.id);
    const [snapshot, history] = await Promise.all([
      this.likelihood.forInvoices(organizationId, ids),
      this.historyFor(organizationId, ids, asOfDate),
    ]);

    const balances = open.map((invoice) => this.baseAmount(invoice, baseCurrency)).sort((a, b) => a - b);
    // "Large" is relative to this book: the top tenth of balances.
    const largeBalance = balances.length >= 10 ? balances[Math.floor(balances.length * 0.9)] : Number.POSITIVE_INFINITY;

    const items = open.map((invoice): CollectionsWorklistItem => {
      const balanceBase = this.baseAmount(invoice, baseCurrency);
      // From the earliest installment still owed (ARQ-11): a 50/50 invoice whose first half is a
      // month late is a month overdue, not current until the second half falls due.
      const dueDate = nextDueDateOf(invoice);
      const daysOverdue = daysBetween(dueDate, asOfDate);
      const odds = snapshot.byInvoice.get(invoice.id) ?? null;
      const past = history.get(invoice.id) ?? emptyHistory();
      const ranking = rankCollection(
        {
          balanceBase,
          daysOverdue,
          pBy7: odds?.pBy7 ?? null,
          pBy30: odds?.pBy30 ?? null,
          doubtful: odds?.doubtful ?? false,
          brokenPromises: past.brokenPromises,
          openPromiseDate: past.openPromise?.date ?? null,
          daysSinceContact: past.lastContact ? daysBetween(toIsoDate(past.lastContact.occurredAt), asOfDate) : null,
        },
        largeBalance,
      );
      return {
        invoiceId: invoice.id,
        number: invoice.fiscalNumber ?? invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customer?.companyName ?? invoice.customerName,
        email: invoice.customer?.email ?? null,
        addresses: customerAddresses(invoice),
        phone: invoice.customer?.phone || null,
        issueDate: toIsoDate(invoice.issueDate),
        dueDate,
        daysOverdue,
        currencyCode: invoice.currencyCode ?? baseCurrency,
        balance: roundAmount(Number(invoice.balance)),
        balanceBase,
        pBy7: odds?.pBy7 ?? null,
        pBy30: ranking.pBy30,
        expectedDate: odds?.expectedDate ?? null,
        likelihoodSource: ranking.likelihoodSource,
        doubtful: odds?.doubtful ?? false,
        priority: ranking.priority,
        action: ranking.action,
        suggestedTone: TONE_FOR_ACTION[ranking.action] ?? null,
        reasons: ranking.reasons,
        lastContact: past.lastContact,
        openPromise: past.openPromise,
        brokenPromises: past.brokenPromises,
        draftReminderId: past.draftReminderId,
      };
    });

    const byAction: Record<string, number> = {};
    for (const item of items) byAction[item.action] = (byAction[item.action] ?? 0) + 1;
    const filtered = items
      .filter((item) => !query.action || item.action === query.action)
      .filter((item) => query.minDaysOverdue === undefined || item.daysOverdue >= query.minDaysOverdue)
      .sort((a, b) => b.priority - a.priority || b.daysOverdue - a.daysOverdue || b.balanceBase - a.balanceBase);

    const offset = Math.max(query.offset ?? 0, 0);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    return {
      asOfDate,
      baseCurrency,
      projectionAt: snapshot.computedAt,
      totals: {
        invoices: items.length,
        balanceBase: roundAmount(items.reduce((sum, item) => sum + item.balanceBase, 0)),
        overdueBase: roundAmount(items.filter((item) => item.daysOverdue > 0).reduce((sum, item) => sum + item.balanceBase, 0)),
        byAction,
      },
      total: filtered.length,
      items: filtered.slice(offset, offset + limit),
    };
  }

  // ── activities ───────────────────────────────────────────────────────────

  /** What was done on one invoice, newest first, with who did it. */
  async activitiesForInvoice(organizationId: string, actorUserId: string | null, invoiceId: string) {
    await this.openInvoice(organizationId, actorUserId, invoiceId, { allowSettled: true });
    return this.withAuthors(
      await this.activities.find({
        where: { organizationId, invoiceId },
        order: { occurredAt: 'DESC' },
        take: 200,
      }),
    );
  }

  /**
   * Everything done with a customer, across their invoices, newest first — on the invoices of the
   * person's branches. Without the scope, someone limited to one branch read here the calls,
   * promises and reminders on invoices the worklist and the invoice timeline hide from them.
   */
  async activitiesForCustomer(organizationId: string, actorUserId: string | null, customerId: string) {
    const scope = await loadBranchScope(this.db.manager, organizationId, actorUserId);
    const query = this.activities
      .createQueryBuilder('activity')
      .where('activity.organizationId = :organizationId', { organizationId })
      .andWhere('activity.customerId = :customerId', { customerId })
      .orderBy('activity.occurredAt', 'DESC')
      .take(200);
    if (scope.allowed) {
      query
        .innerJoin(Invoice, 'invoice', 'invoice.id = activity.invoiceId AND invoice.organizationId = activity.organizationId')
        .andWhere('invoice.branchId IN (:...allowedBranches)', { allowedBranches: scope.allowed });
    }
    return this.withAuthors(await query.getMany());
  }

  /** Record a call, a promise or a note. A call that ends in a promise records the promise too. */
  async log(organizationId: string, userId: string, dto: LogCollectionActivityDto): Promise<CollectionActivity[]> {
    const invoice = await this.openInvoice(organizationId, userId, dto.invoiceId);
    if (dto.kind === 'PROMISE' && !dto.promisedDate) throw new BadRequestError('collections.promise_needs_date');
    if (dto.promisedDate) {
      const today = await organizationToday(this.db.manager, organizationId);
      if (dto.promisedDate < today) throw new BadRequestError('collections.promise_in_the_past');
    }
    if (dto.promisedAmount !== undefined && toCents(dto.promisedAmount) > toCents(invoice.balance)) {
      throw new BadRequestError('collections.promise_exceeds_balance', { balance: String(invoice.balance) });
    }
    const common = { organizationId, customerId: invoice.customerId, invoiceId: invoice.id, userId, status: 'DONE' as const };
    const rows: Array<Partial<CollectionActivity>> = [
      {
        ...common,
        kind: dto.kind,
        channel: dto.channel ?? (dto.kind === 'CALL' ? 'phone' : null),
        outcome: dto.kind === 'CALL' ? (dto.outcome ?? (dto.promisedDate ? 'promised' : null)) : null,
        promisedDate: dto.kind === 'PROMISE' ? (dto.promisedDate ?? null) : null,
        promisedAmount: dto.kind === 'PROMISE' ? (dto.promisedAmount ?? null) : null,
        message: dto.message?.trim() || null,
      },
    ];
    if (dto.kind === 'CALL' && dto.promisedDate) {
      rows.push({ ...common, kind: 'PROMISE', channel: 'phone', promisedDate: dto.promisedDate, promisedAmount: dto.promisedAmount ?? null });
    }
    return this.activities.save(rows.map((row) => this.activities.create(row)));
  }

  // ── reminders ────────────────────────────────────────────────────────────

  /**
   * A reminder note in the invoice's language and the tone asked for. The figures are the
   * invoice's, given to the model as facts; an answer stating any other is refused by `compose`.
   */
  async composeReminder(organizationId: string, user: { id: string | null; firstName?: string | null }, invoiceId: string, tone: MessageTone) {
    // Checked here, not only on the route: the copilot and the workflow step reach this too, and the
    // workflow step wrote assistant notes for a company whose plan has no AI collections.
    if (!(await this.entitlements.checkFeature(organizationId, 'ai_collections'))) {
      throw featureNotInPlan('ai_collections');
    }
    if (!this.ai.available()) throw new ServiceUnavailableError('collections.ai_not_available');
    const invoice = await this.openInvoice(organizationId, user.id, invoiceId);
    const { context } = await this.invoices.renderContext(invoice.id, organizationId);
    const summary = this.renderer.emailSummary(context);
    const today = await organizationToday(this.db.manager, organizationId);
    const daysOverdue = daysBetween(nextDueDateOf(invoice), today);
    const promise = (await this.historyFor(organizationId, [invoice.id], today)).get(invoice.id)?.openPromise ?? null;
    const { value } = await this.ai.compose({
      feature: 'compose',
      promptId: 'collections.reminder',
      organizationId,
      userId: user.id,
      system: REMINDER_SYSTEM,
      instructions: [
        REMINDER_TONES[tone],
        daysOverdue > 0
          ? 'The invoice is past its due date: say so plainly and ask when payment can be expected.'
          : 'The invoice is not yet due: this is a courteous heads-up, not a demand.',
        promise ? 'The customer promised to pay by the promised date: refer to that promise.' : '',
      ]
        .filter(Boolean)
        .join(' '),
      facts: {
        invoiceNumber: invoice.fiscalNumber ?? invoice.invoiceNumber,
        customer: invoice.customer?.contactPerson?.trim() || invoice.customer?.companyName || null,
        company: context.organization.legalName,
        balance: summary.balance,
        total: summary.total,
        dueDate: summary.dueDate,
        daysOverdue: daysOverdue > 0 ? daysOverdue : null,
        promisedDate: promise?.date ?? null,
        sender: user.firstName ?? null,
      },
      language: summary.language ?? 'es',
    });
    return { message: value.body.slice(0, 2000), tone };
  }

  /** Keep a reminder for someone to review and send. One open draft per invoice: a new one replaces it. */
  async saveDraft(
    organizationId: string,
    userId: string | null,
    invoiceId: string,
    draft: { tone?: MessageTone | null; message?: string | null; to?: string | null },
  ): Promise<CollectionActivity> {
    const invoice = await this.openInvoice(organizationId, userId, invoiceId);
    const recipient = draft.to?.trim() ? this.recipientFor(invoice, draft.to) : customerAddresses(invoice)[0] ?? null;
    return this.db.transaction(async (manager) => {
      await manager.update(
        CollectionActivity,
        { organizationId, invoiceId: invoice.id, kind: 'REMINDER', status: 'DRAFT' },
        { status: 'CANCELLED' },
      );
      return manager.save(
        manager.create(CollectionActivity, {
          organizationId,
          customerId: invoice.customerId,
          invoiceId: invoice.id,
          kind: 'REMINDER',
          status: 'DRAFT',
          channel: 'email',
          userId,
          tone: draft.tone ?? null,
          message: draft.message?.trim().slice(0, 2000) || null,
          recipient,
        }),
      );
    });
  }

  async cancelDraft(organizationId: string, actorUserId: string, draftId: string): Promise<void> {
    const draft = await this.activities.findOne({ where: { id: draftId, organizationId, kind: 'REMINDER', status: 'DRAFT' } });
    if (!draft) throw new NotFoundError('collections.draft_not_found');
    if (draft.invoiceId) await this.openInvoice(organizationId, actorUserId, draft.invoiceId, { allowSettled: true });
    await this.activities.update({ id: draft.id, organizationId }, { status: 'CANCELLED' });
  }

  /**
   * Send the reminder: from the company's identity, to an address on the customer's record, in the
   * invoice's language, with the invoice attached — and record that it was sent.
   */
  async sendReminder(
    organizationId: string,
    sender: { id: string | null; email?: string | null },
    invoiceId: string,
    options: { to?: string | null; message?: string | null; tone?: MessageTone | null; draftId?: string | null; attachInvoice?: boolean },
  ): Promise<{ queued: true; to: string; activityId: string }> {
    const invoice = await this.openInvoice(organizationId, sender.id, invoiceId);
    let draft: CollectionActivity | null = null;
    if (options.draftId) {
      draft = await this.activities.findOne({
        where: { id: options.draftId, organizationId, invoiceId: invoice.id, kind: 'REMINDER', status: 'DRAFT' },
      });
      if (!draft) throw new NotFoundError('collections.draft_not_found');
    }
    // A draft's address is checked again: the contact it named may have been removed since.
    const to = this.recipientFor(invoice, options.to?.trim() || draft?.recipient || null);
    if (!to) throw new BadRequestError('invoices.customer_has_no_email');
    const message = (options.message ?? draft?.message ?? '').trim().slice(0, 2000) || null;

    await this.deliverReminder(organizationId, invoice, {
      to,
      message,
      replyTo: sender.email ?? null,
      attachInvoice: options.attachInvoice !== false,
    });

    const sent = draft
      ? Object.assign(draft, { status: 'DONE' as const, occurredAt: new Date(), recipient: to, message, userId: sender.id ?? draft.userId, tone: options.tone ?? draft.tone })
      : this.activities.create({
          organizationId,
          customerId: invoice.customerId,
          invoiceId: invoice.id,
          kind: 'REMINDER',
          status: 'DONE',
          channel: 'email',
          userId: sender.id,
          recipient: to,
          message,
          tone: options.tone ?? null,
        });
    const saved = await this.activities.save(sent);
    return { queued: true, to, activityId: saved.id };
  }

  /**
   * Queue the reminder e-mail: from the company's identity, in the invoice's language, the figures
   * stated by the template itself, the note (when there is one) below them, the invoice attached.
   * Shared by the reminder a person sends and the one the schedule sends.
   */
  async deliverReminder(
    organizationId: string,
    invoice: Invoice,
    options: { to: string; message: string | null; replyTo?: string | null; attachInvoice?: boolean; jobId?: string },
  ): Promise<void> {
    const { context } = await this.invoices.renderContext(invoice.id, organizationId);
    const summary = this.renderer.emailSummary(context);
    const today = await organizationToday(this.db.manager, organizationId);
    let pdf: Buffer | null = null;
    if (options.attachInvoice !== false) {
      try {
        pdf = await this.renderer.renderPdf(context);
      } catch (error) {
        // The reminder states the figures itself; a renderer outage must not stop it.
        this.logger.warn(`Recordatorio de ${invoice.id} sin PDF adjunto: ${(error as Error).message}`);
      }
    }
    const identity = await this.invoices.senderIdentity(organizationId);
    await this.mail.sendPaymentReminder({
      identity: { senderName: identity.senderName, replyTo: identity.replyTo ?? options.replyTo ?? null, copyTo: identity.copyTo },
      to: options.to,
      language: summary.language,
      invoiceNumber: invoice.fiscalNumber ?? invoice.invoiceNumber,
      customerName: invoice.customer?.contactPerson?.trim() || invoice.customer?.companyName || '',
      companyName: context.organization.legalName,
      balance: summary.balance,
      dueDate: summary.dueDate,
      overdue: daysBetween(nextDueDateOf(invoice), today) > 0,
      message: options.message,
      pdf,
      jobId: options.jobId,
    });
  }

  /**
   * Where a reminder may go: an address on the customer's record — its own e-mail or one of its
   * contacts'. Null when the customer has none.
   *
   * `to` used to be any well-formed address, so whoever could send reminders could send an invoice,
   * its balance and its PDF to anyone (TES-21). A new address is added to the customer first, which
   * takes the customer permission and leaves the customer's own audit trail.
   */
  recipientFor(invoice: Invoice, requested: string | null | undefined): string | null {
    const addresses = customerAddresses(invoice);
    const wanted = requested?.trim().toLowerCase();
    if (!wanted) return addresses[0] ?? null;
    const match = addresses.find((address) => address.toLowerCase() === wanted);
    if (!match) throw new BadRequestError('collections.recipient_not_on_customer');
    return match;
  }

  // ── internals ────────────────────────────────────────────────────────────

  /** An invoice of this company, within the person's branches, still owed (unless told otherwise). */
  async openInvoice(
    organizationId: string,
    actorUserId: string | null,
    invoiceId: string,
    options: { allowSettled?: boolean } = {},
  ): Promise<Invoice> {
    const invoice = await this.invoiceWithContacts(organizationId, invoiceId);
    if (!invoice) throw new NotFoundError('collections.invoice_not_found');
    if (actorUserId) {
      assertDocumentInScope(await loadBranchScope(this.db.manager, organizationId, actorUserId), invoice.branchId);
    }
    if (!isOwed(invoice) && !options.allowSettled) throw new BadRequestError('collections.invoice_not_open');
    return invoice;
  }

  /**
   * The invoice, if the company still has it and it is still owed; null otherwise. For the
   * person-free reminder run, to which an invoice paid or voided since it was picked is a skip and
   * not an error — while a failed read is an error, and is not mistaken for either.
   */
  async findOpenInvoice(organizationId: string, invoiceId: string): Promise<Invoice | null> {
    const invoice = await this.invoiceWithContacts(organizationId, invoiceId);
    return invoice && isOwed(invoice) ? invoice : null;
  }

  private invoiceWithContacts(organizationId: string, invoiceId: string): Promise<Invoice | null> {
    return this.db.getRepository(Invoice).findOne({
      where: { id: invoiceId, organizationId },
      // The contacts are the addresses a reminder may go to (`recipientFor`).
      relations: ['customer', 'customer.contacts'],
    });
  }

  private baseAmount(invoice: Invoice, baseCurrency: string): number {
    const currency = (invoice.currencyCode ?? baseCurrency).toUpperCase();
    return roundAmount(currency === baseCurrency ? Number(invoice.balance) : convert(invoice.balance, Number(invoice.exchangeRate) || 1));
  }

  /**
   * Per invoice: last contact, open promise, broken promises, the open draft, how the last call
   * ended, and the last step of the reminder schedule sent. What the worklist ranks by and what the
   * schedule waits on are read from this one place, so the two cannot disagree about whether a
   * promise is still in date.
   */
  async historyFor(organizationId: string, invoiceIds: string[], today: string): Promise<Map<string, InvoiceHistory>> {
    const result = new Map<string, InvoiceHistory>();
    for (let start = 0; start < invoiceIds.length; start += 500) {
      const rows = await this.activities.find({
        where: { organizationId, invoiceId: In(invoiceIds.slice(start, start + 500)), status: In(['DONE', 'DRAFT']) },
        order: { occurredAt: 'ASC' },
      });
      for (const row of rows) {
        if (!row.invoiceId) continue;
        const entry = result.get(row.invoiceId) ?? emptyHistory();
        if (row.status === 'DRAFT') {
          entry.draftReminderId = row.id;
        } else if (row.kind !== 'NOTE') {
          entry.lastContact = { kind: row.kind, occurredAt: row.occurredAt, outcome: row.outcome };
          if (row.kind === 'CALL') entry.lastCallOutcome = row.outcome;
          if (row.scheduleStep === null) entry.lastPersonContactAt = row.occurredAt;
          if (row.scheduleStep !== null && (entry.lastScheduleStep === null || row.scheduleStep > entry.lastScheduleStep)) {
            entry.lastScheduleStep = row.scheduleStep;
          }
          if (row.kind === 'PROMISE' && row.promisedDate) {
            if (daysBetween(row.promisedDate, today) > PROMISE_GRACE_DAYS) {
              entry.brokenPromises += 1;
              if (entry.openPromise?.date === row.promisedDate) entry.openPromise = null;
            } else {
              // The latest promise in date is the one that counts; an earlier one it replaced is
              // not "broken" because a new date was agreed.
              entry.openPromise = { date: row.promisedDate, amount: row.promisedAmount };
            }
          }
        }
        result.set(row.invoiceId, entry);
      }
    }
    return result;
  }

  private async withAuthors(rows: CollectionActivity[]) {
    const ids = [...new Set(rows.map((row) => row.userId).filter((id): id is string => !!id))];
    const names = new Map<string, string>();
    if (ids.length) {
      // Only ids this company's own activities name; a member's home organization may be another.
      const users: Array<{ id: string; firstName: string | null; lastName: string | null }> = await this.db.query(
        `SELECT u."id", u."firstName", u."lastName" FROM "users" u WHERE u."id" = ANY($1::uuid[])`,
        [ids],
      );
      for (const user of users) names.set(user.id, [user.firstName, user.lastName].filter(Boolean).join(' '));
    }
    return rows.map((row) => ({ ...row, userName: row.userId ? (names.get(row.userId) ?? null) : null }));
  }
}

export interface InvoiceHistory {
  lastContact: { kind: string; occurredAt: Date; outcome: string | null } | null;
  openPromise: { date: string; amount: number | null } | null;
  brokenPromises: number;
  draftReminderId: string | null;
  /** How the most recent call ended; `disputed` means the customer contests the invoice. */
  lastCallOutcome: string | null;
  /** The latest step of the reminder schedule sent for the invoice; null when none has been. */
  lastScheduleStep: number | null;
  /**
   * When a person last called, reminded or took a promise. The schedule's own reminders are left
   * out: steps a day apart are the company's choice, a person's call the day before is not.
   */
  lastPersonContactAt: Date | null;
}

/** The customer's own address first, then its contacts' — the primary contact before the rest. */
export function customerAddresses(invoice: Invoice): string[] {
  const customer = invoice.customer;
  if (!customer) return [];
  const contacts = [...(customer.contacts ?? [])].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const address of [customer.email, ...contacts.map((contact) => contact.email)]) {
    const value = address?.trim();
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
  }
  return out;
}

export function emptyHistory(): InvoiceHistory {
  return {
    lastContact: null,
    openPromise: null,
    brokenPromises: 0,
    draftReminderId: null,
    lastCallOutcome: null,
    lastScheduleStep: null,
    lastPersonContactAt: null,
  };
}

export function toIsoDate(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both ISO dates); positive when `to` is later. */
export function daysBetween(from: string | Date, to: string): number {
  const a = Date.parse(`${toIsoDate(from)}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Still owed: open, and with a balance left. */
function isOwed(invoice: Invoice): boolean {
  return [InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID].includes(invoice.status) && toCents(invoice.balance) > 0;
}
