import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AccountingPostingPort } from '../journal-entries/accounting-posting.port';
import { CreateIntercompanyTransactionDto } from './dto/create-intercompany-transaction.dto';
import { Organization } from '../organizations/entities/organization.entity';
import { AccountDefaults } from '../chart-of-accounts/entities/account-defaults.entity';
import { findOrganizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { inSameCorporateGroup } from '../organizations/contracts/corporate-group.contract';
import {
  IntercompanyTransaction,
  IntercompanyTransactionStatus,
} from './entities/intercompany-transaction.entity';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../i18n/localized.exception';
import { convert, roundAmount } from '../common/money';
import { toIsoDate } from '../common/dates';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { described } from '../contracts/ledger-posting/ledger-text';
import { GroupScope } from '../shared/tenancy/group-scope';
import { actAsTenantWithin } from '../shared/tenancy/tenant-job';
import type { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

export const INTERCOMPANY_QUEUE = 'intercompany-jobs';

export interface DestinationEntryJobData {
  intercompanyTransactionId: string;
  /**
   * The company whose books the job will post to.
   *
   * Carried rather than looked up: under the row-level policies the processor has no tenant context
   * until it establishes one, and establishing one by first reading the transaction is circular —
   * that read is the one that would be denied.
   */
  organizationId: string;
}

/**
 * Movements between two companies of the same group.
 *
 * ## What this module was
 *
 * Unreachable. `IntercompanyModule` was imported by nothing, so its controller registered no routes
 * and none of the code below had ever run. Underneath that, four defects were waiting:
 *
 * 1. **No authorization of any kind.** The route carried `JwtAuthGuard` and no permission, and
 *    `toOrganizationId` came from the request body with nothing checked about it. Any authenticated
 *    user of any tenant could have a journal entry posted into another company's books by naming
 *    its uuid. Group membership is now a stored fact (`organization_subsidiaries`) and both
 *    companies must belong to the same group.
 * 2. **A silent 1:1 conversion.** `toAmount = amount * (rate?.rate || 1)` — with no rate on file,
 *    1,000,000 DOP arrived as 1,000,000 USD. The rate is resolved through the `ExchangeRates`
 *    contract now, which triangulates and throws rather than inventing a number.
 * 3. **Rates ignored the transaction date.** `order: { date: 'DESC' }` with no upper bound took
 *    today's rate for a back-dated movement.
 * 4. **A dead queue.** The destination entry was enqueued on `intercompany-jobs`, which had no
 *    `@Processor` and was not registered with `BullModule` at all, so it was never posted: every
 *    transaction left the group permanently unbalanced at PENDING.
 *
 * ## Why the destination half is still asynchronous
 *
 * It posts in a different tenant. One database transaction could span both, but a failure in the
 * receiving company — a closed period, a missing intercompany account — would then roll back a
 * movement the sending company has already made and reported. Splitting them makes the gap
 * explicit: the row carries `status` and `failureReason`, `findPending` lists what has not landed,
 * and `postDestinationEntry` is idempotent so a retry cannot double-post.
 */
@Injectable()
export class IntercompanyService {
  private readonly logger = new Logger(IntercompanyService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly posting: AccountingPostingPort,
    private readonly exchangeRates: ExchangeRates,
    @InjectQueue(INTERCOMPANY_QUEUE)
    private readonly intercompanyQueue: Queue<DestinationEntryJobData>,
    /**
     * The receiving company is read in its own row-level context, and only for a person who may
     * transact there too: its books are written by this movement (PLAT-02).
     */
    private readonly groupScope: GroupScope,
    /** Narratives in the tenant's books language; see `LedgerNarrativeService`. */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  async create(
    dto: CreateIntercompanyTransactionDto,
    fromOrganizationId: string,
    actor: AuthenticatedUser,
  ): Promise<IntercompanyTransaction> {
    const actorUserId = actor.id;
    const { toOrganizationId, date, amount, currency, description, fromAccountId, toAccountId } =
      dto;

    if (fromOrganizationId === toOrganizationId) {
      throw new BadRequestError(
        'intercompany.intercompany_transactions_must_between_different_organizations',
      );
    }

    const transaction = await this.db.transaction(async (manager) => {
      await this.requireSameGroup(manager, fromOrganizationId, toOrganizationId);

      const [fromOrg, toOrg] = await Promise.all([
        manager.findOneBy(Organization, { id: fromOrganizationId }),
        manager.findOneBy(Organization, { id: toOrganizationId }),
      ]);
      if (!fromOrg || !toOrg) {
        throw new NotFoundError('intercompany.one_organizations_not_found');
      }

      // The movement writes the receiving company's books: whoever records it must be able to
      // transact there as well, not only in the company they are acting in.
      await this.groupScope.authorize(actor, [{ organizationId: toOrganizationId, legalName: toOrg.legalName }], [PERMISSIONS.INTERCOMPANY_TRANSACT]);

      // Each company's rows in its own context. One after the other: reading the receiving company
      // switches this transaction's context for the duration, so nothing may run beside it.
      const fromSettings = await manager.findOneBy(AccountDefaults, { organizationId: fromOrganizationId });
      const [toSettings, toCurrency] = await actAsTenantWithin(manager, toOrganizationId, async () => [
        await manager.findOneBy(AccountDefaults, { organizationId: toOrganizationId }),
        await findOrganizationBaseCurrency(manager, toOrganizationId),
      ] as const);
      if (
        !fromSettings?.defaultIntercompanyReceivableAccountId ||
        !toSettings?.defaultIntercompanyPayableAccountId
      ) {
        throw new BadRequestError(
          'intercompany.default_intercompany_accounts_not_configured_one',
        );
      }

      // Both accounts are re-read under their own tenant. Taking a uuid from the body and posting
      // to it is precisely how the cross-tenant hole worked; the group check above establishes that
      // the two companies belong together, and this establishes that each account belongs to the
      // company it is claimed for.
      await this.requireAccount(manager, fromOrganizationId, fromAccountId);
      const sourceJournal = await this.requireGeneralJournal(manager, fromOrganizationId);
      await actAsTenantWithin(manager, toOrganizationId, async () => {
        await this.requireAccount(manager, toOrganizationId, toAccountId);
        await this.requireGeneralJournal(manager, toOrganizationId);
      });

      const sourceLedger = await manager.findOneBy(Ledger, {
        organizationId: fromOrganizationId,
        isDefault: true,
      });
      if (!sourceLedger) {
        throw new BadRequestError('intercompany.sending_organization_has_no_default_ledger');
      }

      // The destination amount is fixed here, at the transaction's date, and stored. Deriving it
      // later — which is what the previous code did, with a different formula from the one it used
      // inside the transaction — lets the two halves of one movement use two different rates.
      const currencyCode = currency.toUpperCase();
      const destinationCurrency = (toCurrency ?? currencyCode).toUpperCase();
      const rate = await this.exchangeRates.rateFor(
        currencyCode,
        destinationCurrency,
        date,
        manager,
      );
      const destinationAmount = convert(amount, rate);

      // Each half is narrated in the language of the company whose books it lands in: the source
      // entry in the paying company's, the destination entry in the receiving company's. Two
      // members of one group can be kept in two languages, and each set of books reads in its own.
      const sourceWords = await this.narrative.describeAll(manager, fromOrganizationId, {
        header: {
          key: 'ledger.intercompany.source_entry',
          params: { organization: toOrg.legalName, description },
        },
        receivable: {
          key: 'ledger.intercompany.receivable',
          params: { organization: toOrg.legalName },
        },
        fundsOut: { key: 'ledger.intercompany.funds_out' },
      });

      const sourceEntry = await this.posting.createWithManager(
        manager,
        {
          date: toIsoDate(date),
          ...described(sourceWords.header),
          currencyCode,
          journalId: sourceJournal.id,
          lines: [
            {
              accountId: fromSettings.defaultIntercompanyReceivableAccountId,
              debit: amount,
              credit: 0,
              ...described(sourceWords.receivable),
              valuations: [{ ledgerId: sourceLedger.id, debit: amount, credit: 0 }],
            },
            {
              accountId: fromAccountId,
              debit: 0,
              credit: amount,
              ...described(sourceWords.fundsOut),
              valuations: [{ ledgerId: sourceLedger.id, debit: 0, credit: amount }],
            },
          ],
        } satisfies CreateJournalEntryDto,
        fromOrganizationId,
        { actorUserId, systemReason: 'intercompany-source' },
      );

      return manager.save(
        manager.create(IntercompanyTransaction, {
          fromOrganizationId,
          toOrganizationId,
          amount: roundAmount(amount),
          currency: currencyCode,
          currencyCode,
          exchangeRate: rate,
          destinationAmount,
          description,
          transactionDate: new Date(`${toIsoDate(date)}T00:00:00.000Z`),
          fromAccountId,
          toAccountId,
          sourceJournalEntryId: sourceEntry.id,
          status: IntercompanyTransactionStatus.PENDING,
          createdByUserId: actorUserId,
        }),
      );
    });

    await this.intercompanyQueue.add(
      'create-destination-entry',
      // The destination company's books are the ones this job posts to, so that is the tenant
      // its connection must carry. `intercompany_transactions` has no organization_id — it belongs
      // to two companies by design — and its policy shows a movement to either party (AUDIT-008),
      // so the job, acting as the receiver, reads the row the sender wrote.
      { intercompanyTransactionId: transaction.id, organizationId: transaction.toOrganizationId },
      {
        jobId: `intercompany-${transaction.id}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: 1_000,
      },
    );

    this.logger.log(
      `Transacción intercompañía ${transaction.id} registrada; asiento de destino encolado.`,
    );
    return transaction;
  }

  /**
   * Post the receiving company's half. Called by the worker, and safe to call again.
   *
   * Idempotent on `destinationJournalEntryId`: a retry after a partial failure, or a duplicate job,
   * finds the entry already there and does nothing. Without that a backoff retry would post the
   * receiving entry twice, which is worse than not posting it at all.
   */
  async postDestinationEntry(intercompanyTransactionId: string): Promise<void> {
    await this.db.transaction(async (manager) => {
      const transaction = await manager.findOneBy(IntercompanyTransaction, {
        id: intercompanyTransactionId,
      });
      if (!transaction) {
        throw new NotFoundError('intercompany.intercompany_transaction_id_not_found', {
          id: intercompanyTransactionId,
        });
      }
      if (transaction.destinationJournalEntryId) {
        this.logger.debug(
          `La transacción ${transaction.id} ya tiene asiento de destino; se omite.`,
        );
        return;
      }

      const [toOrg, fromOrg, toSettings, toCurrency] = await Promise.all([
        manager.findOneBy(Organization, { id: transaction.toOrganizationId }),
        manager.findOneBy(Organization, { id: transaction.fromOrganizationId }),
        manager.findOneBy(AccountDefaults, {
          organizationId: transaction.toOrganizationId,
        }),
        findOrganizationBaseCurrency(manager, transaction.toOrganizationId),
      ]);
      if (!toOrg || !fromOrg) {
        throw new NotFoundError('intercompany.one_organizations_not_found');
      }
      if (!toSettings?.defaultIntercompanyPayableAccountId) {
        throw new BadRequestError(
          'intercompany.default_intercompany_payable_account_not_configured',
          { toOrganizationId: transaction.toOrganizationId },
        );
      }
      if (!transaction.toAccountId || transaction.destinationAmount === null) {
        throw new BadRequestError('intercompany.transaction_has_no_destination_account_amount');
      }

      const journal = await this.requireGeneralJournal(manager, transaction.toOrganizationId);
      const ledger = await manager.findOneBy(Ledger, {
        organizationId: transaction.toOrganizationId,
        isDefault: true,
      });
      if (!ledger) {
        throw new BadRequestError('intercompany.receiving_organization_has_no_default_ledger');
      }

      const amount = transaction.destinationAmount;
      const words = await this.narrative.describeAll(manager, transaction.toOrganizationId, {
        header: {
          key: 'ledger.intercompany.destination_entry',
          params: { organization: fromOrg.legalName, description: transaction.description },
        },
        fundsIn: { key: 'ledger.intercompany.funds_in' },
        payable: {
          key: 'ledger.intercompany.payable',
          params: { organization: fromOrg.legalName },
        },
      });

      const entry = await this.posting.createWithManager(
        manager,
        {
          date: toIsoDate(transaction.transactionDate),
          ...described(words.header),
          currencyCode: toCurrency ?? undefined,
          journalId: journal.id,
          lines: [
            {
              accountId: transaction.toAccountId,
              debit: amount,
              credit: 0,
              ...described(words.fundsIn),
              valuations: [{ ledgerId: ledger.id, debit: amount, credit: 0 }],
            },
            {
              accountId: toSettings.defaultIntercompanyPayableAccountId,
              debit: 0,
              credit: amount,
              ...described(words.payable),
              valuations: [{ ledgerId: ledger.id, debit: 0, credit: amount }],
            },
          ],
        } satisfies CreateJournalEntryDto,
        transaction.toOrganizationId,
        { actorUserId: null, systemReason: 'intercompany-destination' },
      );

      transaction.destinationJournalEntryId = entry.id;
      transaction.status = IntercompanyTransactionStatus.COMPLETED;
      transaction.failureReason = null;
      await manager.save(transaction);

      this.logger.log(
        `Transacción intercompañía ${transaction.id} completada: ${entry.entryNumber} en ${toOrg.legalName}.`,
      );
    });
  }

  /** Record why the destination half could not be posted, so a person can find it. */
  async recordFailure(intercompanyTransactionId: string, reason: string): Promise<void> {
    await this.db.getRepository(IntercompanyTransaction).update(
      { id: intercompanyTransactionId, destinationJournalEntryId: undefined },
      { status: IntercompanyTransactionStatus.FAILED, failureReason: reason.slice(0, 2_000) },
    );
  }

  /**
   * Transactions whose other half has not landed — the report that did not exist.
   *
   * Anything here is a group that does not balance right now. Visible from either side, because
   * whoever notices first should be able to act on it.
   */
  findPending(organizationId: string): Promise<IntercompanyTransaction[]> {
    return this.db.getRepository(IntercompanyTransaction).find({
      where: [
        {
          fromOrganizationId: organizationId,
          status: In([
            IntercompanyTransactionStatus.PENDING,
            IntercompanyTransactionStatus.PROCESSING,
            IntercompanyTransactionStatus.FAILED,
          ]),
        },
        {
          toOrganizationId: organizationId,
          status: In([
            IntercompanyTransactionStatus.PENDING,
            IntercompanyTransactionStatus.PROCESSING,
            IntercompanyTransactionStatus.FAILED,
          ]),
        },
      ],
      order: { transactionDate: 'DESC' },
    });
  }

  findAll(organizationId: string): Promise<IntercompanyTransaction[]> {
    return this.db.getRepository(IntercompanyTransaction).find({
      where: [{ fromOrganizationId: organizationId }, { toOrganizationId: organizationId }],
      order: { transactionDate: 'DESC' },
      take: 500,
    });
  }

  /** Re-enqueue a failed destination entry once the reason it failed has been dealt with. */
  async retry(id: string, organizationId: string): Promise<IntercompanyTransaction> {
    const repository = this.db.getRepository(IntercompanyTransaction);
    const transaction = await repository.findOneBy({ id, fromOrganizationId: organizationId });
    if (!transaction) throw new NotFoundError('intercompany.intercompany_transaction_id_not_found', { id });
    if (transaction.destinationJournalEntryId) {
      throw new BadRequestError('intercompany.transaction_already_has_destination_entry');
    }

    transaction.status = IntercompanyTransactionStatus.PENDING;
    transaction.failureReason = null;
    const saved = await repository.save(transaction);

    await this.intercompanyQueue.add(
      'create-destination-entry',
      { intercompanyTransactionId: id, organizationId: transaction.toOrganizationId },
      { jobId: `intercompany-retry-${id}-${Date.now()}`, attempts: 5 },
    );
    return saved;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Both companies must sit in one group, in either direction or under a common parent.
   *
   * This is the whole of the cross-tenant authorization. Without it the operation is "post into
   * whatever tenant the request names", which is what it was.
   */
  private async requireSameGroup(
    manager: EntityManager,
    a: string,
    b: string,
  ): Promise<void> {
    if (await inSameCorporateGroup(manager, a, b)) return;
    throw new ForbiddenError('intercompany.organizations_not_same_group_record_relationship');
  }

  private async requireAccount(
    manager: EntityManager,
    organizationId: string,
    accountId: string,
  ): Promise<Account> {
    const account = await manager.findOneBy(Account, { id: accountId, organizationId });
    if (!account) {
      throw new BadRequestError('intercompany.account_account_id_does_not_belong', {
        accountId,
      });
    }
    if (!account.isPostable) {
      throw new BadRequestError('intercompany.account_account_id_does_not_accept', { accountId });
    }
    return account;
  }

  /**
   * The company's general journal, by its code.
   *
   * It was looked up by TYPE, and a company is created with six journals of type GENERAL — payroll,
   * general, depreciation, closing, fixed assets, inflation adjustment — so the intercompany entry
   * landed in whichever the database returned first, numbered in that journal's sequence: a transfer
   * between companies could appear in the payroll or the closing journal (FINB-40).
   */
  private async requireGeneralJournal(
    manager: EntityManager,
    organizationId: string,
  ): Promise<Journal> {
    const journal = await manager.findOneBy(Journal, { organizationId, code: SYSTEM_JOURNALS.general.code });
    if (!journal) {
      throw new BadRequestError('intercompany.organization_organization_id_has_no_general', {
        organizationId,
      });
    }
    return journal;
  }
}
