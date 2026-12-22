
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { RecurringJournalEntry } from './entities/recurring-journal-entry.entity';
import { JournalEntry } from './entities/journal-entry.entity';
import { JournalEntriesService } from './journal-entries.service';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { Ledger } from '../accounting/entities/ledger.entity';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { toIsoDate } from '../common/dates';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { described } from '../contracts/ledger-posting/ledger-text';

interface RecurringJobData {
    recurringEntryId: string;
    dateToPost: string;
    organizationId: string;
}

/**
 * Posting the entries a template generates, once each.
 *
 * ## Why "once" needed work
 *
 * The processor posted and *then* stamped `lastRunDate`, and never read it. There was no
 * `if (already run) return`, no unique index over (template, date), and no idempotency key on the
 * entry. The deterministic `jobId` used at enqueue time deduplicates the **enqueue**, not the
 * **execution**: BullMQ recovers stalled jobs when a worker dies, and a worker that dies after the
 * SQL commit and before the acknowledgement causes a second run. The transaction commits again and
 * the entry is duplicated — a monthly rent, an insurance amortisation, a payroll accrual posted
 * twice, with nothing anywhere to flag it.
 *
 * Two guards now, on purpose:
 *
 * 1. The template is locked and the occurrence's entry looked up by its key inside the
 *    transaction; one already posted returns without doing anything. That handles the ordinary
 *    redelivery.
 * 2. The posting carries `recurring:{templateId}:{date}` as its idempotency key, which the unique
 *    index on `journal_entries` enforces. That handles the case the first guard cannot: two
 *    workers processing the same redelivered job at the same instant, where both read the row
 *    before either wrote it.
 *
 * The pattern was already in the house — `AutoReversalService` claims its work in the database
 * before doing it — and simply had not been applied here.
 */
@Processor('recurring-entries-processor')
export class RecurringEntriesProcessor extends WorkerHost {
    private readonly logger = new Logger(RecurringEntriesProcessor.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly journalEntriesService: JournalEntriesService,
        /** Narratives in the tenant's books language; see `LedgerNarrativeService`. */
        private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
            new I18nService(),
        ),
    ) {
        super();
    }

    async process(job: Job<RecurringJobData>): Promise<void> {
    // The tenant travels in the payload, so the connection this job runs on carries it too.
    // Without that, the row-level policies deny every row and the job "succeeds" having done
    // nothing — a queue that quietly stops working is worse than one that fails.
    return runAsTenantJob(this.dataSource, job.data.organizationId, () => this.runForTenant(job));
  }

  private async runForTenant(job: Job<RecurringJobData>): Promise<void> {
        const { recurringEntryId, dateToPost } = job.data;
        this.logger.log(`Procesando trabajo ${job.id} para la plantilla recurrente ${recurringEntryId}`);

        const postingDate = toIsoDate(dateToPost);

        await this.dataSource.transaction(async manager => {
            // Locked for the duration: two workers handling the same redelivered job would
            // otherwise both read a template that had not yet been stamped, and both post.
            const entry = await manager.findOne(RecurringJournalEntry, {
                where: { id: recurringEntryId },
                lock: { mode: 'pessimistic_write' },
            });
            if (!entry) {
                throw new NotFoundError('journal_entries.recurring_template_recurring_entry_id_not', { recurringEntryId });
            }

            // Paused after the occurrence was queued: the pause wins.
            if (!entry.isActive) {
                this.logger.log(`La plantilla ${entry.id} está en pausa; se omite ${postingDate}.`);
                return;
            }

            // Already posted for this date. A redelivered job is not a second occurrence of the
            // rent; it is the same occurrence arriving twice. Asked by the occurrence's own key,
            // not by «posted up to»: a catch-up queues several dates at once, and a later one
            // finishing first must not make the earlier ones look done.
            const idempotencyKey = `recurring:${entry.id}:${postingDate}`;
            const alreadyPosted = await manager.findOne(JournalEntry, {
                where: { organizationId: entry.organizationId, idempotencyKey },
                select: { id: true },
            });
            if (alreadyPosted) {
                this.logger.log(`La plantilla ${entry.id} ya se contabilizó para ${postingDate}; se omite.`);
                return;
            }

            const defaultLedger = await manager.findOneBy(Ledger, { organizationId: entry.organizationId, isDefault: true });
            if (!defaultLedger) {
                throw new BadRequestError('journal_entries.no_ledger_found_organization_organization_id', { organizationId: entry.organizationId });
            }
            
            const dto: CreateJournalEntryDto = {
                date: postingDate,
                ...described(await this.narrative.describe(
                    manager,
                    entry.organizationId,
                    'ledger.recurring.entry',
                    { description: entry.description },
                )),
                journalId: entry.journalId,
                lines: entry.lines.map(line => ({
                  ...line,
                  valuations: [{
                    ledgerId: defaultLedger.id,
                    debit: line.debit,
                    credit: line.credit
                  }]
                })),
            };

            // An entry a person wrote, repeated: the budget and the approval policy look at each
            // occurrence, with the template's author as whoever proposes it (C-02). Approving the
            // template once would let anyone change it afterwards.
            await this.journalEntriesService.record(manager, dto, entry.organizationId, {
                actorUserId: null,
                authorUserId: entry.createdByUserId,
                systemReason: 'recurring-entry',
                source: { type: 'RECURRING_ENTRY', id: entry.id },
                // The structural guard. The unique index on (organization, idempotency_key)
                // makes a second posting of the same occurrence impossible rather than merely
                // unlikely, which is what the re-read above can only be.
                idempotencyKey,
            });

            // The latest occurrence posted, whatever order the catch-up ran in.
            if (!entry.lastRunDate || toIsoDate(entry.lastRunDate) < postingDate) {
                entry.lastRunDate = postingDate;
                await manager.save(entry);
            }

            this.logger.log(`Asiento para plantilla ${entry.id} creado exitosamente.`);
        });
    }
}