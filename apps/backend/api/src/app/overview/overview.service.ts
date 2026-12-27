import { Injectable } from '@nestjs/common';
import { openInstallmentsOf, splitOverInstallments } from '../shared/statements/open-installments';
import { In, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { AuditLog, ActionType } from '../audit/entities/audit-log.entity';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { VendorBill, VendorBillStatus } from '../accounts-payable/entities/vendor-bill.entity';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { hasPermission } from '@virtex/shared/util-auth';
import { PERMISSIONS } from '../shared/permissions';
import {
  ActivityItemDto,
  OverviewEventDto,
} from './dto/overview.dto';
import { periodCloseDueSql } from '../shared/database/period-close-due';
import { organizationCalendar } from '../organizations/contracts/fiscal-today.contract';
import { addDaysIso } from '../common/dates';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';
import { fullNameOf, namesOfCompanyPeople } from '../shared/tenancy/company-people';

/**
 * Which document each audited table is, what permission it takes to see it, and where in the
 * payload its own identifiers live.
 *
 * Only business documents appear here. Provisioning writes far more audit rows than anything a
 * person does — a new tenant alone produces a hundred `accounting_periods` and fifty
 * `number_series` — and a feed led by those says nothing about the business. Anything not in
 * this table is not activity as far as this page is concerned.
 */
const ACTIVITY_SOURCES: Record<
  string,
  {
    permission: string;
    reference: string[];
    counterparty?: string[];
    amount?: string[];
    currency?: string[];
  }
> = {
  invoices: {
    permission: PERMISSIONS.INVOICES_VIEW,
    reference: ['invoiceNumber', 'fiscalNumber'],
    counterparty: ['customerName'],
    amount: ['total'],
    currency: ['currencyCode'],
  },
  customer_payments: {
    permission: PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW,
    reference: ['receiptNumber'],
    amount: ['totalAmount'],
    currency: ['currencyCode'],
  },
  vendor_bills: {
    permission: PERMISSIONS.ACCOUNTS_PAYABLE_VIEW,
    reference: ['supplierFiscalNumber', 'supplierInvoiceNumber', 'billNumber'],
    counterparty: ['supplierName', 'vendorName'],
    amount: ['total'],
    currency: ['currencyCode'],
  },
  vendor_payment: {
    permission: PERMISSIONS.ACCOUNTS_PAYABLE_VIEW,
    reference: ['paymentNumber', 'reference'],
    amount: ['totalAmount', 'amount'],
    currency: ['currencyCode'],
  },
  journal_entries: {
    permission: PERMISSIONS.JOURNAL_ENTRIES_VIEW,
    reference: ['entryNumber'],
    counterparty: ['description'],
  },
  customers: {
    permission: PERMISSIONS.CUSTOMERS_VIEW,
    reference: ['companyName', 'name'],
  },
  suppliers: {
    permission: PERMISSIONS.SUPPLIERS_VIEW,
    reference: ['companyName', 'name'],
  },
  products: {
    permission: PERMISSIONS.PRODUCTS_VIEW,
    reference: ['name', 'sku'],
  },
  workflow_definitions: {
    permission: PERMISSIONS.WORKFLOW_VIEW,
    reference: ['name', 'key'],
  },
  quotes: {
    permission: PERMISSIONS.CRM_VIEW,
    reference: ['quoteNumber', 'number'],
    counterparty: ['customerName'],
    amount: ['total'],
    currency: ['currencyCode'],
  },
};

/** Looking at something is not activity, and neither is signing in. */
const ACTIVITY_ACTIONS = [ActionType.CREATE, ActionType.UPDATE, ActionType.DELETE];

/**
 * What the workspace's home page shows, taken from what the tenant's own data says.
 *
 * ## What this replaces
 *
 * The page had no server behind it at all. Its client service carried six invented invoices and
 * payments — "Factura #00128 emitida a Proyectos Globales S.A., RD$ 45,800.00" — three invented
 * product announcements and three invented calendar entries, each returned through a simulated
 * 450 ms delay so the loading states looked convincing. A new tenant who had issued nothing saw a
 * month of trading that never happened, in Spanish, whatever language they had chosen. Data a
 * person cannot tell from real data, and cannot act on, is worse than an empty state: it teaches
 * them not to trust the screen.
 *
 * Everything here comes from a table: activity from the audit trail, obligations from the
 * documents that carry a due date and the periods that are still open.
 *
 * A third section, product news from an operator-configured feed, was removed: vendor marketing has
 * no place on the screen a tenant opens to see their own business, and no reference ERP puts it
 * there.
 */
@Injectable()
export class OverviewService {
  constructor(
    @InjectTenantRepository(AuditLog) private readonly auditLogs: Repository<AuditLog>,
    @InjectTenantRepository(Invoice) private readonly invoices: Repository<Invoice>,
    @InjectTenantRepository(VendorBill) private readonly bills: Repository<VendorBill>,
    @InjectTenantRepository(AccountingPeriod)
    private readonly periods: Repository<AccountingPeriod>,
  ) {}

  /**
   * What has happened here lately, filtered to what this seat may see.
   *
   * The permission filter is per document type, not per page: a salesperson who may read invoices
   * but not the ledger sees the invoices and not the entries they posted. Showing the row and
   * hiding the amount would still disclose that the document exists, which for a payroll journal
   * is most of the secret.
   */
  async activity(
    organizationId: string,
    permissions: string[],
    limit = 10,
  ): Promise<ActivityItemDto[]> {
    // Through the shared matcher, not `includes`: a role granted `invoices:*` — or the wildcard an
    // administrator carries — satisfies `invoices:view`, and a plain membership test silently
    // showed an administrator an empty page.
    const allowed = Object.keys(ACTIVITY_SOURCES).filter((entity) =>
      hasPermission(permissions, [ACTIVITY_SOURCES[entity].permission]),
    );
    if (allowed.length === 0) return [];

    const rows = await this.auditLogs.find({
      where: {
        organizationId,
        entity: In(allowed),
        actionType: In(ACTIVITY_ACTIONS),
      },
      order: { timestamp: 'DESC' },
      take: limit,
    });
    if (rows.length === 0) return [];

    const actorNames = await this.actorNames(rows);

    return rows.map((row) => {
      const source = ACTIVITY_SOURCES[row.entity];
      const payload = (row.newValue ?? {}) as Record<string, unknown>;
      return {
        id: row.id,
        entity: row.entity,
        entityId: row.entityId,
        action: row.actionType,
        reference: pickString(payload, source.reference),
        counterparty: pickString(payload, source.counterparty ?? []),
        amount: pickNumber(payload, source.amount ?? []),
        currencyCode: pickString(payload, source.currency ?? []),
        actorName: row.userId ? actorNames.get(row.userId) ?? null : null,
        timestamp: row.timestamp.toISOString(),
      };
    });
  }

  /**
   * What falls due next, from the documents themselves.
   *
   * Receivables and payables that are open and dated, and accounting periods that end inside the
   * window and are still open. No fiscal calendar: filing dates are law, they differ per market and
   * per taxpayer regime, and a deadline this product invented would be worse than one it omits —
   * a tenant who files late because a screen showed the wrong day has been harmed by the software.
   */
  async events(
    organizationId: string,
    permissions: string[],
    days = 30,
    limit = 10,
  ): Promise<OverviewEventDto[]> {
    // The company's calendar (L-9c): «due today», «overdue» and «the books started» are days of
    // the company's clock, not of the server's, which is a day ahead every evening west of Greenwich.
    const calendar = await organizationCalendar(this.periods.manager, organizationId);
    const today = calendar.today;
    const horizon = addDaysIso(today, days);

    const events: OverviewEventDto[] = [];
    const windowFrom = addDaysIso(today, -365);
    const windowTo = horizon;
    const inWindow = (date: string) => date >= windowFrom && date <= windowTo;

    // The same permission the invoice list takes, not the collections one: "this invoice falls due"
    // is the invoice's own due date, and gating it more tightly than the list it came from would
    // hide from a salesperson what they can already read a click away.
    if (hasPermission(permissions, [PERMISSIONS.INVOICES_VIEW])) {
      // Every installment still owed that falls in the window (ARQ-11), not only the last: an
      // invoice in two halves has two dates, and the first is the one to chase. A document's
      // installments lie between its issue date and its due date, so those bound the read.
      const open = await this.invoices.find({
        where: {
          organizationId,
          status: In([InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID]),
          dueDate: MoreThanOrEqual(windowFrom) as never,
          issueDate: LessThanOrEqual(horizon) as never,
        },
        order: { dueDate: 'ASC' },
      });
      for (const invoice of open) {
        const parts = splitOverInstallments(Number(invoice.balance), openInstallmentsOf(invoice));
        parts.forEach((part, index) => {
          if (!inWindow(part.dueDate)) return;
          events.push({
            id: parts.length > 1 ? `invoice:${invoice.id}:${index}` : `invoice:${invoice.id}`,
            kind: part.dueDate < today ? 'RECEIVABLE_OVERDUE' : 'RECEIVABLE_DUE',
            date: part.dueDate,
            reference: invoice.invoiceNumber ?? null,
            counterparty: invoice.customerName ?? null,
            amount: part.amount,
            currencyCode: invoice.currencyCode ?? null,
            route: '/invoices',
          });
        });
      }
    }

    if (hasPermission(permissions, [PERMISSIONS.ACCOUNTS_PAYABLE_VIEW])) {
      // As for invoices: every installment still owed in the window (ARQ-11).
      const open = await this.bills.find({
        where: {
          organizationId,
          status: In([VendorBillStatus.OPEN, VendorBillStatus.PARTIALLY_PAID]),
          dueDate: MoreThanOrEqual(windowFrom) as never,
          date: LessThanOrEqual(horizon) as never,
        },
        order: { dueDate: 'ASC' },
      });
      for (const bill of open) {
        const parts = splitOverInstallments(Number(bill.balance), openInstallmentsOf({ ...bill, issueDate: bill.date }));
        parts.forEach((part, index) => {
          if (!inWindow(part.dueDate)) return;
          events.push({
            id: parts.length > 1 ? `bill:${bill.id}:${index}` : `bill:${bill.id}`,
            kind: part.dueDate < today ? 'PAYABLE_OVERDUE' : 'PAYABLE_DUE',
            date: part.dueDate,
            reference: bill.supplierFiscalNumber ?? null,
            counterparty: null,
            amount: part.amount,
            currencyCode: null,
            route: '/accounts-payable',
          });
        });
      }
    }

    if (hasPermission(permissions, [PERMISSIONS.ACCOUNTING_VIEW])) {
      // Only closes the company owes: not the months before it started keeping its books here
      // (QA U24 — a company created in October was told September's close was late).
      const closing = await this.periods
        .createQueryBuilder('p')
        .where('p.organizationId = :organizationId', { organizationId })
        .andWhere('p.status = :open', { open: PeriodStatus.OPEN })
        .andWhere('p.endDate BETWEEN :from AND :to', { from: addDaysIso(today, -31), to: horizon })
        .andWhere(periodCloseDueSql('p', ':organizationId', ':booksOpenedOn'), { booksOpenedOn: calendar.booksOpenedOn })
        .orderBy('p.endDate', 'ASC')
        .take(limit)
        .getMany();
      for (const period of closing) {
        events.push({
          id: `period:${period.id}`,
          // Still open after its last day: the close is late, and is shown like any overdue item.
          kind: isoDate(period.endDate) < today ? 'PERIOD_CLOSE_OVERDUE' : 'PERIOD_CLOSE',
          date: isoDate(period.endDate),
          reference: period.name,
          counterparty: null,
          amount: null,
          currencyCode: null,
          route: '/accounting/periods',
        });
      }
    }

    return events.sort((a, b) => a.date.localeCompare(b.date)).slice(0, limit);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * One query for every actor in the batch, rather than one per row. Through
   * `organization_people_names`: an actor who has since left the company is no longer one of the
   * people it sees, and their name is still what its feed shows.
   */
  private async actorNames(rows: AuditLog[]): Promise<Map<string, string>> {
    const names = await namesOfCompanyPeople(this.auditLogs.manager, rows.map((row) => row.userId));
    return new Map([...names].map(([id, name]) => [id, fullNameOf(name) ?? '']));
  }
}

function pickString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

function pickNumber(payload: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = payload[key];
    const parsed = typeof value === 'string' ? Number(value) : value;
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** `date` columns come back as strings or Dates depending on the driver's mood; normalise both. */
function isoDate(value: Date | string): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}
