import { Injectable } from '@nestjs/common';
import { Between, EntityManager, IsNull, Not } from 'typeorm';
import { localizedNameIn, type LanguageCode } from '@virtex/shared/types';
import type {
  ReturnAccountRecord,
  ReturnAuthorityStanding,
  ReturnDataset,
  ReturnFiler,
  ReturnJournalRecord,
  ReturnPeriod,
  ReturnPurchaseRecord,
  ReturnSalesLine,
  ReturnSalesRecord,
  ReturnSettlement,
  ReturnWithholdingSuffered,
  WithholdingPartyType,
} from '../../markets/contracts';
import { creditNoteRefundsTax } from '../../markets';
import { CancellationMode, Invoice, InvoiceStatus, InvoiceType, neverFiled, PaymentMethod } from '../../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../../invoices/entities/invoice-line-item.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { Account, AccountType } from '../../chart-of-accounts/entities/account.entity';
import { AccountNature } from '../../chart-of-accounts/enums/account-enums';
import { JournalEntry } from '../../journal-entries/entities/journal-entry.entity';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { AccountBalancesService, toIsoDate } from '../../chart-of-accounts/account-balances.service';
import { LEDGER_STATUS_VALUES } from '../../contracts/accounting/ledger-statuses.contract';
import { PurchaseFiscalRecordsRegistry } from '../../contracts/fiscal-records/purchase-fiscal-records.registry';
import { PayrollFiscalRecordsRegistry } from '../../contracts/fiscal-records/payroll-fiscal-records.registry';
import type { PurchaseFiscalDocument } from '../../contracts/fiscal-records/purchase-fiscal-records.contract';
import { convert, roundAmount } from '../../common/money';
import { BadRequestError } from '../../i18n/localized.exception';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** What one period's dataset is built for. */
export interface ReturnDatasetScope {
  organization: Organization;
  year: number;
  /** 1–12. */
  month: number;
  /** Which ledger the bookkeeping filings read; the company's default one when not stated. */
  ledgerId?: string;
  /**
   * How many months the period spans, ending in `month`: 12 for an annual filing, which names the
   * month its fiscal year closed. One when not stated.
   */
  months?: number;
}

/** The company, as the returns of its market name whoever files them. */
export function returnFilerOf(organization: Organization): ReturnFiler {
  return {
    taxId: organization.taxId ?? '',
    legalName: organization.legalName,
    country: organization.country,
    taxpayerKind: organization.taxpayerKind,
    fiscalProfile: (organization.fiscalProfile ?? {}) as Readonly<Record<string, string>>,
  };
}

/**
 * The period's facts, as plain data, for a market's return generator to read.
 *
 * This is the whole of what the core contributes to a return: it knows where an invoice, a supplier
 * comprobante, an account's balance and a journal entry are kept, and nothing about any authority's
 * file. Each part is loaded when a generator asks for it and remembered, so the 606 never loads a
 * journal entry and the Balanza never loads an invoice (docs/ARQUITECTURA_MERCADOS.md, fase 5).
 */
@Injectable()
export class ReturnDatasetFactory {
  constructor(
    private readonly db: TenantUnitOfWork,
    /** The ledger's own figures, so a bookkeeping filing and the statements cannot disagree. */
    private readonly balances: AccountBalancesService,
    /** Purchasing's answer for the purchases returns, without importing its tables. */
    private readonly purchaseRecords: PurchaseFiscalRecordsRegistry,
    /** Payroll's answer for the social-security filings, for the same reason. */
    private readonly payrollRecords: PayrollFiscalRecordsRegistry,
  ) {}

  of(scope: ReturnDatasetScope): ReturnDataset {
    const { organization } = scope;
    const period = spanPeriod(scope.year, scope.month, scope.months ?? 1);
    const filer = returnFilerOf(organization);

    const once = <T>(load: () => Promise<T>): (() => Promise<T>) => {
      let pending: Promise<T> | null = null;
      return () => (pending ??= load());
    };

    return {
      filer,
      period,
      sales: once(() => this.sales(scope, period)),
      purchases: once(() => this.purchases(scope, period)),
      foreignPurchases: once(() => this.foreignPurchases(scope, period, filer.country)),
      accounts: once(() => this.accounts(scope, period)),
      journals: once(() => this.journals(scope, period)),
      payslips: once(() => this.payslips(scope, period)),
      employeeEvents: once(() => this.employeeEvents(scope, period)),
      withholdingsSuffered: once(() => this.withholdingsSuffered(scope, period)),
    };
  }

  // ── What the company issued ────────────────────────────────────────────────

  /**
   * Every document of the period that carries a fiscal number: the ones issued from a document
   * screen first, then the till tickets, each in its own date order — the order the files are read
   * in.
   *
   * A document a credit note reversed in full is here as a sale, not as an annulment: it was a sale
   * of its period and its note reports the reversal, so leaving it out would subtract the sale
   * twice. Only one voided any other way is annulled.
   */
  private async sales(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnSalesRecord[]> {
    const manager = this.db.manager;
    const organizationId = scope.organization.id;

    const documents = await manager.find(Invoice, {
      where: {
        organizationId,
        issueDate: Between(period.from, period.to),
        fiscalNumber: Not(IsNull()),
        status: Not(InvoiceStatus.DRAFT),
      },
      order: { issueDate: 'ASC', invoiceNumber: 'ASC' },
    });

    // A document the authority rejected is not valid — «no se considerará válido» (*Informe Técnico
    // e-CF*, §4) — whether it waits to be reissued or was annulled for it: it is in no sales report
    // and no tax return (audit 2026-12-12, N-02). Reissued, its submission is live again, and it
    // returns under the number the authority received.
    // The authority's standing of every document, and of every document a note of the period
    // modifies — which may be of an earlier period.
    const originalIds = documents
      .filter((document) => document.type !== InvoiceType.INVOICE && document.originalInvoiceId)
      .map((document) => document.originalInvoiceId as string);
    const standing = await this.submissionStatuses(manager, organizationId, [...documents.map((document) => document.id), ...originalIds]);
    // Withdrawn — annulled before the authority ever received it (QA-05) — is no more a sale.
    const rejected = (id: string | null | undefined) => !!id && NEVER_FILED_STATUSES.has(standing.get(id) ?? '');
    const declared = documents.filter((document) => !rejected(document.id) && !neverFiled(document.cancellationMode));

    const [modified, withholdings] = await Promise.all([
      this.modifiedFiscalNumbers(manager, organizationId, declared),
      this.collectedWithholdings(manager, organizationId, period),
    ]);

    const { country } = scope.organization;
    const records = declared.map((document): ReturnSalesRecord => {
      const withheld = withholdings.get(document.id);
      const original = document.originalInvoiceId ? modified.get(document.originalInvoiceId) : undefined;
      const issueDate = isoDate(document.issueDate);
      // Every figure in the books' currency, at the rate the document was booked at (QA-02).
      const rate = bookedRate(document.exchangeRate);
      const books = (value: number | string | null | undefined) => inBooks(value, rate);
      const booked = Number(document.totalInBaseCurrency);
      const total = rate === 1 ? round(document.total) : booked > 0 || Number(document.total) === 0 ? round(booked) : books(document.total);
      return {
        fiscalNumber: document.fiscalNumber ?? '',
        documentType: document.fiscalDocumentType ?? null,
        issueDate,
        // Whom the document names, as it recorded them (L-8b): a customer edited since is not who
        // the sale was made to. The number goes with the document it is, frozen with it (QA-04): a
        // passport is not filed as digits.
        counterpartyTaxId: document.customerTaxId ?? null,
        counterpartyName: document.customerName,
        counterpartyDocumentType: document.customerTaxIdType ?? null,
        counterpartyDocumentCountry: document.customerTaxIdCountry ?? null,
        modifiedFiscalNumber: original?.fiscalNumber ?? null,
        netAmount: books(Number(document.subtotal ?? 0) - Number(document.discountTotal ?? 0)),
        taxAmount: books(document.tax),
        // The document-level figure the tax engine stored, never a sum over lines: the relation is
        // not loaded here, so a reduction over it would silently report zero.
        exciseAmount: books(document.excise),
        otherTaxes: 0,
        serviceCharge: books(document.serviceCharge),
        // The books' own figure for the total: the receivable the ledger holds.
        total,
        taxWithheld: withheld?.tax ?? 0,
        incomeTaxWithheld: withheld?.incomeTax ?? 0,
        withheldOn: withheld?.date ?? null,
        settlement: settlementOf({ ...document, total }),
        annulled: document.status === InvoiceStatus.VOID && document.cancellationMode !== CancellationMode.CREDIT_NOTE,
        annulmentCode: document.cancellationReasonCode ?? null,
        annulmentReason: document.voidReason ?? null,
        origin: 'DOCUMENT',
        authority: authorityStanding(standing.get(document.id)),
        // A note on a document the authority rejected (QA-03), or annulled for that rejection.
        modifiesRejectedDocument: rejected(document.originalInvoiceId) || neverFiled(original?.cancellationMode),
        fiscalAttributes: document.fiscalAttributes ?? {},
        // `lineItems` is an eager relation: `find` loaded it with the document. A document stored
        // without lines has none to give, which is not the same as having lines that sum to zero.
        lines: document.lineItems?.length ? document.lineItems.map((line) => invoiceLine(line, rate)) : undefined,
        // Judged with the same rule, on the same two dates, as when the note was issued
        // (`InvoicesService`): past the window its lines were issued without tax.
        lateCreditNote:
          document.type === InvoiceType.CREDIT_NOTE && !!original && !creditNoteRefundsTax(country, original.issueDate, issueDate),
      };
    });

    return [...records, ...(await this.tillSales(scope, period)), ...(await this.tillReturns(scope, period))];
  }

  /**
   * The status of each of these documents' electronic submission; absent where there is none.
   *
   * The document's own: the e-CF that replaces one issued on paper during a contingency (Decreto
   * 587-24, art. 41) is another submission's matter. The paper comprobante stays valid whatever the
   * authority says of its replacement, and is reported under its paper number; read here, a rejected
   * replacement took a sale that happened out of the 607 and of the IT-1.
   */
  private async submissionStatuses(manager: EntityManager, organizationId: string, ids: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows: Array<{ invoice_id: string; status: string }> = await manager.query(
      `SELECT invoice_id, status FROM fiscal_submissions
        WHERE organization_id = $1 AND invoice_id = ANY($2::uuid[]) AND replaces_fiscal_number IS NULL`,
      [organizationId, unique],
    );
    return new Map(rows.map((row) => [row.invoice_id, row.status]));
  }

  /**
   * The month's till tickets that carry a fiscal number, dated in the company's fiscal time zone
   * (QA R3-C02). Read straight from the tills' journal so the fiscal module does not depend on the
   * point-of-sale module's entities.
   */
  private async tillSales(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnSalesRecord[]> {
    const timeZone = scope.organization.timezone;
    const rows: Array<{
      fiscal_number: string;
      fiscal_document_type: string | null;
      sale_date: string;
      customer_tax_id: string | null;
      customer_tax_id_type: string | null;
      customer_tax_id_country: string | null;
      customer_name: string | null;
      items: TillItem[];
      tax: string;
      total: string;
      change_due: string;
      payments: Array<{ method: string; amount: number }>;
      payment_method: string | null;
      status: string;
      void_reason: string | null;
      fiscal_attributes: Record<string, string> | null;
      submission_status: string | null;
    }> = await this.db.query(
      // pos_sales mixes naming conventions: "createdAt" and "paymentMethod" are camelCase columns.
      // Written as snake_case they made this query fail, so the Dominican returns answered 500 for
      // every tenant (audit 2026-11-07, FAC-CMP-01). `compliance-till-sales.spec.ts` runs it
      // against the real schema so a rename cannot slip past again.
      `SELECT fiscal_number, fiscal_document_type,
              to_char("createdAt" AT TIME ZONE $2, 'YYYY-MM-DD') AS sale_date, items, tax, total,
              customer_tax_id, customer_tax_id_type, customer_tax_id_country, "customerName" AS customer_name,
              change_due, payments, "paymentMethod" AS payment_method, status, void_reason, fiscal_attributes,
              (SELECT fs.status FROM fiscal_submissions fs
                WHERE fs.pos_sale_id = pos_sales.id AND fs.organization_id = pos_sales.organization_id
                  AND fs.replaces_fiscal_number IS NULL) AS submission_status
         FROM pos_sales
        WHERE organization_id = $1 AND fiscal_number IS NOT NULL
          AND ("createdAt" AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date
          -- A ticket the authority rejected never existed fiscally (audit 2026-12-12, N-02), nor
          -- one withdrawn before it ever received it (QA-05). Its own e-CF: the one that replaces a
          -- paper ticket of a contingency says nothing of the ticket (submissionStatuses).
          AND NOT EXISTS (SELECT 1 FROM fiscal_submissions fs
                           WHERE fs.pos_sale_id = pos_sales.id AND fs.status IN ('REJECTED', 'WITHDRAWN')
                             AND fs.replaces_fiscal_number IS NULL)
        ORDER BY "createdAt"`,
      [scope.organization.id, timeZone, period.from, period.to],
    );

    return rows.map((row): ReturnSalesRecord => {
      const items = row.items ?? [];
      const net = items.reduce((sum, item) => sum + Number(item.lineSubtotal ?? 0), 0);
      const settlement = { ...NO_SETTLEMENT };
      const payments = row.payments?.length
        ? row.payments
        : [{ method: row.payment_method ?? 'cash', amount: Number(row.total) + Number(row.change_due) }];
      for (const payment of payments) {
        const method = (['cash', 'card', 'transfer'] as const).find((m) => m === payment.method) ?? 'other';
        settlement[method] += Number(payment.amount);
      }
      // Change always comes out of the cash tendered.
      settlement.cash = Math.max(0, settlement.cash - Number(row.change_due));

      return {
        fiscalNumber: row.fiscal_number,
        documentType: row.fiscal_document_type,
        issueDate: row.sale_date,
        // A buyer who gave their tax identifier at the till is named, as on the document, by the
        // document the till resolved it as (L-8b).
        counterpartyTaxId: row.customer_tax_id,
        counterpartyName: row.customer_tax_id ? row.customer_name : null,
        counterpartyDocumentType: row.customer_tax_id_type,
        counterpartyDocumentCountry: row.customer_tax_id_country,
        modifiedFiscalNumber: null,
        netAmount: round(net),
        taxAmount: round(Number(row.tax)),
        exciseAmount: 0,
        otherTaxes: 0,
        serviceCharge: 0,
        total: round(Number(row.total)),
        taxWithheld: 0,
        incomeTaxWithheld: 0,
        withheldOn: null,
        settlement,
        annulled: row.status !== 'PAID',
        annulmentCode: null,
        annulmentReason: row.void_reason,
        origin: 'TILL',
        authority: authorityStanding(row.submission_status),
        fiscalAttributes: row.fiscal_attributes ?? {},
        lines: tillLines(items),
        lateCreditNote: false,
      };
    });
  }

  /**
   * The month's credit notes of till returns (DO: E34, or B04 of an issuer without e-CF), each
   * citing the till receipt it credits, dated in the company's fiscal time zone. Their amounts are
   * positive, as a note's are; a late return's carries no ITBIS (Reglamento 293-11, art. 8).
   */
  private async tillReturns(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnSalesRecord[]> {
    const timeZone = scope.organization.timezone;
    const rows: Array<{
      fiscal_number: string;
      fiscal_document_type: string | null;
      return_date: string;
      subtotal: string;
      tax: string;
      total: string;
      refund_method: string;
      reason: string;
      modified_fiscal_number: string | null;
      customer_tax_id: string | null;
      customer_tax_id_type: string | null;
      customer_tax_id_country: string | null;
      customer_name: string | null;
      items: TillItem[];
      late: boolean;
      fiscal_attributes: Record<string, string> | null;
      submission_status: string | null;
      modifies_rejected: boolean;
    }> = await this.db.query(
      `SELECT r.fiscal_number, r.fiscal_document_type,
              to_char(r.created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS return_date,
              r.subtotal, r.tax, r.total, r.refund_method, r.reason, r.items, r.late, r.fiscal_attributes,
              s.fiscal_number AS modified_fiscal_number, s.customer_tax_id, s.customer_tax_id_type, s.customer_tax_id_country,
              s."customerName" AS customer_name,
              (SELECT fs.status FROM fiscal_submissions fs
                WHERE fs.pos_sale_return_id = r.id AND fs.organization_id = r.organization_id
                  AND fs.replaces_fiscal_number IS NULL) AS submission_status,
              EXISTS (SELECT 1 FROM fiscal_submissions fs
                       WHERE fs.pos_sale_id = s.id AND fs.organization_id = s.organization_id
                         AND fs.status IN ('REJECTED', 'WITHDRAWN') AND fs.replaces_fiscal_number IS NULL) AS modifies_rejected
         FROM pos_sale_returns r
         JOIN pos_sales s ON s.id = r.pos_sale_id AND s.organization_id = r.organization_id
        WHERE r.organization_id = $1 AND r.fiscal_number IS NOT NULL
          AND (r.created_at AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date
          AND NOT EXISTS (SELECT 1 FROM fiscal_submissions fs
                           WHERE fs.pos_sale_return_id = r.id AND fs.status IN ('REJECTED', 'WITHDRAWN')
                             AND fs.replaces_fiscal_number IS NULL)
        ORDER BY r.created_at`,
      [scope.organization.id, timeZone, period.from, period.to],
    );
    return rows.map((row): ReturnSalesRecord => {
      const method = (['cash', 'card', 'transfer'] as const).find((m) => m === row.refund_method) ?? 'other';
      return {
        fiscalNumber: row.fiscal_number,
        documentType: row.fiscal_document_type,
        issueDate: row.return_date,
        // The note names the sale's buyer, by the document the sale recorded (L-8b).
        counterpartyTaxId: row.customer_tax_id,
        counterpartyName: row.customer_tax_id ? row.customer_name : null,
        counterpartyDocumentType: row.customer_tax_id_type,
        counterpartyDocumentCountry: row.customer_tax_id_country,
        modifiedFiscalNumber: row.modified_fiscal_number,
        netAmount: round(Number(row.subtotal)),
        taxAmount: round(Number(row.tax)),
        exciseAmount: 0,
        otherTaxes: 0,
        serviceCharge: 0,
        total: round(Number(row.total)),
        taxWithheld: 0,
        incomeTaxWithheld: 0,
        withheldOn: null,
        settlement: { ...NO_SETTLEMENT, [method]: round(Number(row.total)) },
        annulled: false,
        annulmentCode: null,
        annulmentReason: null,
        origin: 'TILL',
        authority: authorityStanding(row.submission_status),
        modifiesRejectedDocument: row.modifies_rejected === true,
        fiscalAttributes: row.fiscal_attributes ?? {},
        // The till decided it when the return was made, and stored it. A late return's lines bear no
        // tax, as an invoice's late credit note is issued exempt.
        lines: row.late
          ? (row.items ?? []).map((item) => tillLine({ ...item, taxRate: 0, lineTax: 0 }))
          : tillLines(row.items ?? []),
        lateCreditNote: row.late === true,
      };
    });
  }

  /**
   * The fiscal number of every document modified by a note in the batch.
   *
   * A note stores the UUID of what it modifies; a return reports the authority's NUMBER. Emitting
   * the UUID produced a column of primary keys.
   */
  private async modifiedFiscalNumbers(
    manager: EntityManager,
    organizationId: string,
    documents: readonly Invoice[],
  ): Promise<Map<string, { fiscalNumber: string | null; issueDate: string; cancellationMode: CancellationMode | null }>> {
    const ids = [
      ...new Set(
        documents
          .filter((document) => document.type !== InvoiceType.INVOICE && document.originalInvoiceId)
          .map((document) => document.originalInvoiceId as string),
      ),
    ];
    const map = new Map<string, { fiscalNumber: string | null; issueDate: string; cancellationMode: CancellationMode | null }>();
    if (!ids.length) return map;

    const originals = await manager
      .createQueryBuilder(Invoice, 'invoice')
      .select(['invoice.id', 'invoice.fiscalNumber', 'invoice.issueDate', 'invoice.cancellationMode'])
      .where('invoice.organization_id = :organizationId AND invoice.id IN (:...ids)', { organizationId, ids })
      .getMany();
    for (const original of originals) {
      map.set(original.id, {
        fiscalNumber: original.fiscalNumber ?? null,
        issueDate: isoDate(original.issueDate),
        cancellationMode: original.cancellationMode ?? null,
      });
    }
    return map;
  }

  /**
   * What customers withheld from us on the period's documents, from the receipts that carried it.
   *
   * The withholding happens when the customer pays, not when we issue, so the amounts and the date
   * come from the receipts. A voided receipt withheld nothing.
   */
  private async collectedWithholdings(
    manager: EntityManager,
    organizationId: string,
    period: ReturnPeriod,
  ): Promise<Map<string, { tax: number; incomeTax: number; date: string }>> {
    const rows: Array<{ invoice_id: string; tax: string; income_tax: string; withheld_on: string }> = await manager.query(
      // In the books' currency at each receipt's own rate — the withholding happens when the customer
      // pays, and is booked at that day's rate (QA-02). Rounded per receipt line, as the ledger posts it.
      `SELECT l.invoice_id,
              SUM(ROUND(l.tax_withheld * COALESCE(NULLIF(p.exchange_rate, 0), 1), 2))::text AS tax,
              SUM(ROUND(l.income_tax_withheld * COALESCE(NULLIF(p.exchange_rate, 0), 1), 2))::text AS income_tax,
              to_char(MAX(p.payment_date), 'YYYY-MM-DD') AS withheld_on
         FROM customer_payment_lines l
         JOIN customer_payments p ON p.id = l.payment_id
         JOIN invoices i ON i.id = l.invoice_id
        WHERE p.organization_id = $1 AND i.organization_id = $1
          AND p.status <> 'VOID'
          AND i."issueDate" BETWEEN $2 AND $3
          AND (l.tax_withheld <> 0 OR l.income_tax_withheld <> 0)
        GROUP BY l.invoice_id`,
      [organizationId, period.from, period.to],
    );
    return new Map(
      rows.map((row) => [
        row.invoice_id,
        { tax: Number(row.tax), incomeTax: Number(row.income_tax), date: row.withheld_on },
      ]),
    );
  }

  /**
   * What customers withheld from the company on receipts dated in the period: one row per receipt
   * and document it paid, dated by the receipt. A voided receipt withheld nothing.
   */
  private async withholdingsSuffered(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnWithholdingSuffered[]> {
    const rows: Array<{
      payer_tax_id: string | null;
      payer_tax_id_type: string | null;
      payer_tax_id_country: string | null;
      payer_name: string | null;
      payer_type: string | null;
      fiscal_number: string | null;
      issue_date: string;
      withheld_on: string;
      income_tax: string;
      tax: string;
      method: string;
      reference: string | null;
      bank_name: string | null;
    }> = await this.db.manager.query(
      // Who withheld, as the document paid names them: frozen when it was issued (L-8b), so a
      // later edit of the customer does not change whom a past withholding is declared from. What
      // kind of taxpayer they are is the customer's classification, not a fact of the document.
      `SELECT i.customer_tax_id AS payer_tax_id,
              i.customer_tax_id_type AS payer_tax_id_type,
              i.customer_tax_id_country AS payer_tax_id_country,
              i."customerName" AS payer_name,
              c.taxpayer_type AS payer_type,
              i.fiscal_number,
              to_char(i."issueDate", 'YYYY-MM-DD') AS issue_date,
              to_char(p.payment_date, 'YYYY-MM-DD') AS withheld_on,
              -- In the books' currency at the receipt's own rate (QA-02).
              ROUND(l.income_tax_withheld * COALESCE(NULLIF(p.exchange_rate, 0), 1), 2)::text AS income_tax,
              ROUND(l.tax_withheld * COALESCE(NULLIF(p.exchange_rate, 0), 1), 2)::text AS tax,
              p.payment_method::text AS method,
              p.reference,
              b.bank_name
         FROM customer_payment_lines l
         JOIN customer_payments p ON p.id = l.payment_id
         JOIN invoices i ON i.id = l.invoice_id
         JOIN customers c ON c.id = p.customer_id
         LEFT JOIN bank_accounts b ON b.id = p.bank_account_id
        WHERE p.organization_id = $1 AND i.organization_id = $1
          AND p.status <> 'VOID'
          AND p.payment_date BETWEEN $2 AND $3
          AND (l.tax_withheld <> 0 OR l.income_tax_withheld <> 0)
        ORDER BY p.payment_date, p.created_at, i.fiscal_number`,
      [scope.organization.id, period.from, period.to],
    );
    return rows.map((row) => ({
      payerTaxId: row.payer_tax_id,
      payerTaxIdType: row.payer_tax_id_type,
      payerTaxIdCountry: row.payer_tax_id_country,
      payerName: row.payer_name,
      payerType: (row.payer_type as WithholdingPartyType | null) ?? null,
      fiscalNumber: row.fiscal_number,
      issueDate: row.issue_date,
      withheldOn: row.withheld_on,
      incomeTaxWithheld: Number(row.income_tax),
      taxWithheld: Number(row.tax),
      method: RECEIPT_METHOD[row.method] ?? 'OTHER',
      reference: row.reference,
      bankName: row.bank_name,
    }));
  }

  // ── What the company received ─────────────────────────────────────────────

  private async purchases(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnPurchaseRecord[]> {
    const documents = await this.purchaseRecords
      .source()
      .fiscalDocuments({ organizationId: scope.organization.id, from: period.from, to: period.to });
    return documents.map(purchaseRecord);
  }

  private async foreignPurchases(
    scope: ReturnDatasetScope,
    period: ReturnPeriod,
    homeCountry: string,
  ): Promise<ReturnPurchaseRecord[]> {
    const documents = await this.purchaseRecords
      .source()
      .foreignPurchases({ organizationId: scope.organization.id, from: period.from, to: period.to }, homeCountry);
    return documents.map(purchaseRecord);
  }

  // ── What the books say ────────────────────────────────────────────────────

  private async accounts(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnAccountRecord[]> {
    const manager = this.db.manager;
    const organizationId = scope.organization.id;
    const ledgerId = await this.ledgerOf(scope);
    // The books' language, which the company stated when it was created, and never that of whoever
    // asks for the filing (`LanguageAxis.Books`): a Dominican company's accounts go to the DGII in
    // Spanish when the person exporting reads English. It used to fall back to the market's (L-9d).
    const language = scope.organization.booksLanguage;

    const [accounts, rows, results] = await Promise.all([
      manager.find(Account, { where: { organizationId }, order: { code: 'ASC' } }),
      this.balances.trialBalance({ organizationId, ledgerId, from: period.from, to: period.to }, manager),
      // The same period without the year-end close, which would otherwise bring every revenue and
      // expense account to zero and leave an income-tax return with nothing to declare.
      this.balances.movements({ organizationId, ledgerId, from: period.from, to: period.to, excludeClosingEntries: true }),
    ]);
    const byAccount = new Map(rows.map((row) => [row.accountId, row]));
    const resultOf = new Map(results.map((row) => [row.accountId, roundAmount(row.debit - row.credit)]));

    return accounts.map((account): ReturnAccountRecord => {
      const row = byAccount.get(account.id);
      return {
        code: account.code,
        name: accountName(account, language),
        nature: natureOf(account),
        groupingCode: account.fiscalGroupingCode?.trim() || null,
        openingBalance: row?.openingBalance ?? 0,
        debit: row?.debit ?? 0,
        credit: row?.credit ?? 0,
        closingBalance: row?.closingBalance ?? 0,
        type: account.type as ReturnAccountRecord['type'],
        category: account.category as ReturnAccountRecord['category'],
        postable: account.isPostable !== false,
        resultMovement: resultOf.get(account.id) ?? 0,
      };
    });
  }

  private async journals(scope: ReturnDatasetScope, period: ReturnPeriod): Promise<ReturnJournalRecord[]> {
    const manager = this.db.manager;
    const ledgerId = await this.ledgerOf(scope);
    const language = scope.organization.booksLanguage;

    const entries = await manager
      .createQueryBuilder(JournalEntry, 'entry')
      .innerJoinAndSelect('entry.lines', 'line')
      .innerJoinAndSelect('line.valuations', 'valuation', 'valuation.ledgerId = :ledgerId', { ledgerId })
      .innerJoinAndSelect('line.account', 'account')
      .where('entry.organizationId = :organizationId', { organizationId: scope.organization.id })
      .andWhere('entry.status IN (:...ledgerStatuses)', { ledgerStatuses: LEDGER_STATUS_VALUES })
      .andWhere('entry.date BETWEEN :from AND :to', { from: period.from, to: period.to })
      .orderBy('entry.date', 'ASC')
      .addOrderBy('entry.entryNumber', 'ASC')
      .getMany();

    return entries
      // An entry with no number has not been posted and is not part of a filing.
      .filter((entry) => entry.entryNumber)
      .map((entry) => ({
        number: entry.entryNumber as string,
        date: toIsoDate(entry.date),
        description: entry.description ?? '',
        lines: entry.lines
          .map((line) => ({ line, valuation: line.valuations?.[0] }))
          .filter((pair) => pair.valuation)
          .map(({ line, valuation }) => ({
            accountCode: line.account?.code ?? '',
            accountName: line.account ? accountName(line.account, language) : '',
            description: line.description ?? '',
            debit: Number(valuation?.debit ?? 0),
            credit: Number(valuation?.credit ?? 0),
          })),
      }));
  }

  // ── What the company paid its people ──────────────────────────────────────

  private async payslips(scope: ReturnDatasetScope, period: ReturnPeriod) {
    return this.payrollRecords.source().payslips(this.payrollQuery(scope, period));
  }

  private async employeeEvents(scope: ReturnDatasetScope, period: ReturnPeriod) {
    return this.payrollRecords.source().events(this.payrollQuery(scope, period));
  }

  private payrollQuery(scope: ReturnDatasetScope, period: ReturnPeriod) {
    return {
      organizationId: scope.organization.id,
      from: period.from,
      to: period.to,
      year: period.year,
      month: period.month,
      months: period.months ?? 1,
    };
  }

  private async ledgerOf(scope: ReturnDatasetScope): Promise<string> {
    if (scope.ledgerId) return scope.ledgerId;
    const ledger = await this.db.manager.findOneBy(Ledger, {
      organizationId: scope.organization.id,
      isDefault: true,
    });
    if (!ledger) throw new BadRequestError('compliance.organization_has_no_default_ledger');
    return ledger.id;
  }
}

const NO_SETTLEMENT: ReturnSettlement = Object.freeze({
  cash: 0,
  transfer: 0,
  card: 0,
  credit: 0,
  giftCard: 0,
  swap: 0,
  other: 0,
});

/**
 * How the document was settled, split across the methods the product records.
 *
 * One method per document, so the whole amount lands in its column; the others are zero, which is
 * not the same as absent — a positional record still has to carry them.
 */
export function settlementOf(invoice: Pick<Invoice, 'total' | 'consideration' | 'paymentMethod'>): ReturnSettlement {
  const amount = round(invoice.total);
  // A delivery free of charge was paid by no method (F-07). The 607 has no column for it, so it is
  // «otras formas de venta» — never cash or credit, which would declare a payment nobody made.
  if (invoice.consideration === 'GRATUITOUS') return { ...NO_SETTLEMENT, other: amount };
  switch (invoice.paymentMethod) {
    case PaymentMethod.CASH:
      return { ...NO_SETTLEMENT, cash: amount };
    case PaymentMethod.CHECK:
    case PaymentMethod.BANK_TRANSFER:
      return { ...NO_SETTLEMENT, transfer: amount };
    case PaymentMethod.CREDIT_CARD:
    case PaymentMethod.DEBIT_CARD:
      return { ...NO_SETTLEMENT, card: amount };
    case PaymentMethod.CREDIT:
      return { ...NO_SETTLEMENT, credit: amount };
    case PaymentMethod.GIFT_CARD:
      return { ...NO_SETTLEMENT, giftCard: amount };
    case PaymentMethod.SWAP:
      return { ...NO_SETTLEMENT, swap: amount };
    default:
      return { ...NO_SETTLEMENT, other: amount };
  }
}

/**
 * A supplier comprobante, as a return reads it: the same facts, without the module's own names, and
 * every figure in the books' currency at the rate the bill was booked at. A bill of USD 100 at 63.50
 * is RD$6,350.00 in the ledger, and the 606, the 609, the IT-1 and the IR-17 wrote 100.00 (QA-02).
 */
function purchaseRecord(document: PurchaseFiscalDocument): ReturnPurchaseRecord {
  const rate = bookedRate(document.exchangeRate);
  const books = (value: number) => inBooks(value, rate);
  return {
    kind: document.kind,
    reference: document.reference,
    supplierName: document.supplierName,
    supplierTaxId: document.supplierTaxId,
    supplierTaxIdType: document.supplierTaxIdType,
    supplierTaxIdCountry: document.supplierTaxIdCountry,
    supplierCountry: document.supplierCountry,
    fiscalNumber: document.fiscalNumber,
    withoutValidDocument: document.withoutValidDocument,
    supplierDocumentNumber: document.supplierDocumentNumber,
    modifiedFiscalNumber: document.modifiedFiscalNumber,
    date: document.date,
    paidOn: document.paidOn,
    fiscalAttributes: document.fiscalAttributes,
    withholdingRegimeCodes: document.withholdingRegimeCodes,
    paymentFiscalCode: document.paymentFiscalCode,
    servicesAmount: books(document.servicesAmount),
    goodsAmount: books(document.goodsAmount),
    taxAmount: books(document.taxAmount),
    taxWithheld: books(document.taxWithheld),
    taxProportional: books(document.taxProportional),
    taxToCost: books(document.taxToCost),
    incomeTaxWithheld: books(document.incomeTaxWithheld),
    exciseAmount: books(document.exciseAmount),
    otherTaxes: books(document.otherTaxes),
    serviceCharge: books(document.serviceCharge),
    total: books(document.total),
  };
}

/**
 * A submission's status, as the standing a return reads (QA-14). Unknown is the authority's to
 * settle: it may hold the document. No submission at all is a document nobody transmits.
 */
/** The submission statuses under which a document never existed fiscally: rejected, or withdrawn unsent. */
const NEVER_FILED_STATUSES: ReadonlySet<string> = new Set(['REJECTED', 'WITHDRAWN']);

function authorityStanding(status: string | null | undefined): ReturnAuthorityStanding {
  switch (status) {
    case null:
    case undefined:
      return 'NOT_ELECTRONIC';
    case 'ACCEPTED':
    case 'ACCEPTED_WITH_OBSERVATIONS':
      return 'ACCEPTED';
    case 'SENT':
    case 'UNKNOWN':
      return 'AWAITING_VERDICT';
    default:
      return 'NOT_RECEIVED';
  }
}

/** The rate a document was booked at, books' units per document unit; 1 for one in the books' currency. */
function bookedRate(rate: number | string | null | undefined): number {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/** A document amount in the books' currency, rounded to the minor unit as the ledger posts it. */
function inBooks(value: number | string | null | undefined, rate: number): number {
  return rate === 1 ? round(value) : convert(Number(value ?? 0), rate);
}

/**
 * The account's name in the books' own language.
 *
 * `name` is a translated map in this product and a filing wants one string: the company's books
 * language first, then whatever translation exists (`localizedNameIn`), then the code itself. It
 * used to try Spanish second, whatever the books' language (L-9d).
 */
function accountName(account: Account, language: LanguageCode): string {
  return localizedNameIn(account.name as unknown as Record<string, string>, language) || account.code;
}

/**
 * `DEBIT` when the account's increases are debits.
 *
 * The declared nature where the tenant stated one, and the account's type behind it — an asset or
 * an expense is a debit account, everything else a credit one.
 */
function natureOf(account: Account): 'DEBIT' | 'CREDIT' {
  if (account.nature === AccountNature.DEBIT) return 'DEBIT';
  if (account.nature === AccountNature.CREDIT) return 'CREDIT';
  return account.type === AccountType.ASSET || account.type === AccountType.EXPENSE ? 'DEBIT' : 'CREDIT';
}

/**
 * First and last day of the month, `YYYY-MM-DD`, computed in UTC.
 *
 * `new Date(year, month - 1, 1)` is local time and `toISOString()` then converts to UTC, so on a
 * server east of Greenwich the first day of the month became the last day of the previous one and
 * the period silently shifted.
 */
export function monthPeriod(year: number, month: number): ReturnPeriod {
  return spanPeriod(year, month, 1);
}

/**
 * The `months` months that end in `year`/`month`: one for a monthly filing, twelve for an annual one
 * (a fiscal year closing in March runs from April of the year before). UTC, as {@link monthPeriod}.
 */
export function spanPeriod(year: number, month: number, months: number): ReturnPeriod {
  const from = new Date(Date.UTC(year, month - months, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return months === 1 ? { year, month, from, to } : { year, month, from, to, months };
}

/** How a receipt was paid, in the words a return reads. */
const RECEIPT_METHOD: Readonly<Record<string, ReturnWithholdingSuffered['method']>> = {
  BANK_TRANSFER: 'TRANSFER',
  CHECK: 'CHECK',
  CASH: 'CASH',
  CREDIT_CARD: 'CARD',
  DEBIT_CARD: 'CARD',
};


/** An invoice line, as a return reads it: its base and tax in the books' currency at the document's rate. */
function invoiceLine(line: InvoiceLineItem, exchangeRate = 1): ReturnSalesLine {
  const treatment = line.taxTreatment ?? TaxTreatment.TAXED;
  return {
    treatment,
    rate: treatment === TaxTreatment.TAXED ? Number(line.taxRate ?? 0) : 0,
    base: inBooks(line.taxableBase, exchangeRate),
    tax: inBooks(line.taxAmount, exchangeRate),
    service: line.isService === true,
  };
}

/**
 * A ticket's lines, or none when one of them does not say its rate: a ticket rung up before the
 * till recorded it. Reading a missing rate as zero would declare a taxed sale exempt.
 */
function tillLines(items: readonly TillItem[]): ReturnSalesLine[] | undefined {
  if (items.some((item) => item.taxRate === undefined || item.taxRate === null || !Number.isFinite(Number(item.taxRate)))) return undefined;
  return items.map(tillLine);
}

type TillItem = { lineSubtotal: number; lineTax?: number; taxRate?: number | null; isService?: boolean };

/**
 * A till line: taxed at the rate it carries, or exempt where that rate is zero. A till records no
 * treatment of its own, and sells nothing zero-rated: an export is invoiced, not rung up.
 */
function tillLine(item: TillItem): ReturnSalesLine {
  const rate = Number(item.taxRate ?? 0);
  return {
    treatment: rate > 0 ? 'TAXED' : 'EXEMPT',
    rate,
    base: round(item.lineSubtotal),
    tax: round(item.lineTax),
    service: item.isService === true,
  };
}

function isoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function round(value: number | string | null | undefined): number {
  return roundAmount(Number(value ?? 0));
}
