import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { type CursorQueryDto, decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor } from '../common/public-api/cursor-page';
import { UploadInspector } from '../common/uploads/upload-inspector';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { fiscalAuthorityOf, purchaseCaptureProfile, readReceivedDocument } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { withTenant } from '../shared/tenancy/tenant-job';
import {
  ReceivedAuthorityStatus,
  ReceivedDocumentVerifierRegistry,
} from '../contracts/fiscal-records/received-document-verification.contract';
import {
  documentKey,
  type IssuedDocumentRef,
  type ReceivedDocumentAnswer,
  ReceivedDocumentAnswerRegistry,
  type RecordedPurchases,
} from '../contracts/fiscal-records/received-document-answer.contract';
import {
  BillCaptureService,
  type BillCaptureSuggestion,
} from './bill-capture.service';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** A supplier's electronic document the company's receptor accepted, and the bill entered from it. */
export interface ReceivedPurchaseDocument {
  id: string;
  countryCode: string;
  issuerTaxId: string;
  /** The issuer's name as its document states it; null where it did not state one. */
  issuerName: string | null;
  documentNumber: string;
  documentType: string | null;
  issueDate: string | null;
  total: string | null;
  receivedAt: Date;
  /** The company's supplier with the issuer's identifier, where there is one. */
  supplier: { id: string; name: string } | null;
  /** A live bill of that supplier with this document number: the purchase is already entered. */
  billId: string | null;
  /** What the authority last said about the document; null until asked (H-04). */
  authorityStatus: ReceivedAuthorityStatus | null;
  authorityCheckedAt: Date | null;
  /** Whether the market takes an answer — a conformity or a formal dispute — to a document of its type. */
  takesAnswer: boolean;
  /** The answer the company gave to its supplier, and where it stands; null when it gave none (QA-16). */
  answer: ReceivedDocumentAnswer | null;
}

/** A received document as its row holds it, with the company's supplier and bill for it. */
interface ReceivedRow {
  id: string;
  country_code: string;
  issuer_tax_id: string;
  issuer_name: string | null;
  document_number: string;
  document_type: string | null;
  issue_date: string | null;
  total: string | null;
  received_at: Date;
  /** `received_at` as the database writes it, to the microsecond: where the next page starts. */
  position: string;
  supplier_id: string | null;
  supplier_name: string | null;
  bill_id: string | null;
  authority_status: ReceivedAuthorityStatus | null;
  authority_checked_at: Date | null;
}

/**
 * From what the electronic receptor accepted to a supplier's bill.
 *
 * The receptor keeps the signed document as it arrived (`received_fiscal_documents`), after its
 * schema and signature checks. Here it is read field by field by its market's own reader — not by a
 * model: the document is structured and signed, and its figures are the supplier's declaration —
 * and goes through the same deterministic review as a captured document (supplier, document number,
 * arithmetic, duplicates, line matching). Nothing is recorded: the person reviews the suggested bill
 * and saves it, with the XML kept as its evidence.
 */
@Injectable()
export class ReceivedBillsService implements RecordedPurchases, OnModuleInit {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly capture: BillCaptureService,
    private readonly inspector: UploadInspector,
    private readonly verification: ReceivedDocumentVerifierRegistry,
    private readonly answers: ReceivedDocumentAnswerRegistry,
  ) {}

  /** Whoever answers a received document asks through the registry whether it is a purchase already. */
  onModuleInit(): void {
    this.answers.registerPurchases(this);
  }

  async purchaseOf(
    manager: EntityManager,
    organizationId: string,
    document: IssuedDocumentRef,
  ): Promise<{ id: string } | null> {
    const [bill]: Array<{ id: string }> = await manager.query(
      `SELECT "id" FROM "vendor_bills"
        WHERE "organization_id" = $1 AND "issuer_tax_key" = $2 AND "supplier_fiscal_key" = $3
          AND "status" NOT IN ('VOID', 'REJECTED')
        LIMIT 1`,
      [
        organizationId,
        documentKey(document.issuerTaxId),
        documentKey(document.documentNumber),
      ],
    );
    return bill ? { id: bill.id } : null;
  }

  /**
   * The suppliers' documents the receptor acknowledged as received, newest first, with their bill: a
   * page at a time. `pending` leaves only what is still a purchase to enter — neither entered nor
   * refused — and is answered here, not by whoever shows the page: filtering a page there hid every
   * purchase older than the ones it had been given.
   */
  async list(
    organizationId: string,
    { pending = false, cursor, limit = DEFAULT_PAGE_SIZE }: CursorQueryDto & { pending?: boolean } = {},
  ): Promise<{ items: ReceivedPurchaseDocument[]; nextCursor: string | null }> {
    let after = cursor ? decodeCursor(cursor) : null;
    return this.db.within(organizationId, async () => {
      const found: Array<{ row: ReceivedRow; answer: ReceivedDocumentAnswer | null }> = [];
      // Which ones the company refused is electronic invoicing's to say, so they are left out of what
      // was read, and more is read until the page is full or there is no more.
      for (let more = true; more && found.length <= limit; ) {
        const rows = await this.rowsAfter(organizationId, after, pending, limit + 1);
        const answers = await this.answers.answersOf(organizationId, rows.map((row) => row.id));
        for (const row of rows) {
          const answer = answers.get(row.id) ?? null;
          if (!pending || answer?.verdict !== 'REJECTED') found.push({ row, answer });
        }
        more = rows.length > limit;
        if (more) after = { at: rows[limit].position, id: rows[limit].id };
      }
      const page = found.slice(0, limit);
      const last = page.at(-1)?.row;
      return {
        items: page.map(({ row, answer }) => this.viewOf(row, answer)),
        nextCursor: found.length > limit && last ? encodeCursor({ at: last.position, id: last.id }) : null,
      };
    });
  }

  private rowsAfter(organizationId: string, after: { at: string; id: string } | null, notEntered: boolean, atMost: number): Promise<ReceivedRow[]> {
    return this.db.query(
      `SELECT r."id", r."country_code", r."issuer_tax_id", r."issuer_name", r."document_number", r."document_type",
              to_char(r."issue_date", 'YYYY-MM-DD') AS issue_date, r."total", r."received_at", r."received_at"::text AS position,
              r."authority_status", r."authority_checked_at",
              s."id" AS supplier_id, s."name" AS supplier_name, b."id" AS bill_id
         FROM "received_fiscal_documents" r
         LEFT JOIN LATERAL (
           SELECT "id", "name" FROM "suppliers"
            WHERE "organization_id" = r."organization_id"
              AND upper(regexp_replace(coalesce("taxId", ''), '[^0-9A-Za-z]', '', 'g')) = upper(r."issuer_tax_id")
            ORDER BY "created_at" ASC LIMIT 1
         ) s ON TRUE
         LEFT JOIN LATERAL (
           SELECT "id" FROM "vendor_bills"
            WHERE "organization_id" = r."organization_id" AND "issuer_tax_key" = upper(r."issuer_tax_id")
              AND "supplier_fiscal_key" = upper(r."document_number")
              AND "status" NOT IN ('VOID', 'REJECTED')
            LIMIT 1
         ) b ON TRUE
        WHERE r."organization_id" = $1 AND r."kind" = 'FISCAL_DOCUMENT' AND r."status" = 'RECEIVED'
          AND ($2::timestamptz IS NULL OR (r."received_at", r."id") < ($2::timestamptz, $3::uuid))
          AND (NOT $4::boolean OR b."id" IS NULL)
        ORDER BY r."received_at" DESC, r."id" DESC
        LIMIT $5`,
      [organizationId, after?.at ?? null, after?.id ?? null, notEntered, atMost],
    );
  }

  private viewOf(row: ReceivedRow, answer: ReceivedDocumentAnswer | null): ReceivedPurchaseDocument {
    return {
      id: row.id,
      countryCode: row.country_code,
      issuerTaxId: row.issuer_tax_id,
      issuerName: row.issuer_name,
      documentNumber: row.document_number,
      documentType: row.document_type,
      issueDate: row.issue_date,
      total: row.total,
      receivedAt: row.received_at,
      supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name ?? '' } : null,
      billId: row.bill_id,
      authorityStatus: row.authority_status ?? null,
      authorityCheckedAt: row.authority_checked_at ?? null,
      takesAnswer: this.answers.takesAnswer(row.country_code, row.document_type),
      answer,
    };
  }

  /** The bill the document states, to review and save; the XML is staged as its evidence. */
  async suggest(
    organizationId: string,
    userId: string | null,
    receivedId: string,
  ): Promise<BillCaptureSuggestion> {
    // The authority first, outside the tenant transaction: it is a network call (H-04). A document
    // the DGII rejected, or does not hold, credits no ITBIS and is not proposed as a purchase.
    const verdict = await this.verification.verify(organizationId, receivedId);
    if (verdict.checked && verdict.status === ReceivedAuthorityStatus.REJECTED) {
      throw new BadRequestError('accounts_payable.received_document_rejected_by_authority');
    }
    if (verdict.checked && verdict.status === ReceivedAuthorityStatus.NOT_FOUND) {
      throw new BadRequestError('accounts_payable.received_document_not_found_at_authority');
    }
    return this.db.within(organizationId, async () => {
      const manager = this.db.manager;
      const [row]: Array<{
        kind: string;
        status: string;
        country_code: string;
        issuer_tax_id: string;
        document_number: string;
        payload: string;
      }> = await manager.query(
        `SELECT "kind", "status", "country_code", "issuer_tax_id", "document_number", "payload"
           FROM "received_fiscal_documents" WHERE "organization_id" = $1 AND "id" = $2`,
        [organizationId, receivedId],
      );
      if (!row)
        throw new NotFoundError('accounts_payable.received_document_not_found');
      // A customer's verdict on the company's own sale, or a document the receptor turned away, is
      // not a purchase: only an e-CF acknowledged as received is.
      if (row.kind !== 'FISCAL_DOCUMENT' || row.status !== 'RECEIVED') {
        throw new BadRequestError(
          'accounts_payable.received_document_not_a_purchase',
        );
      }
      // One the company refused is not its purchase: the supplier annuls it and issues another.
      const refused = await this.answers.refused(manager, organizationId, {
        issuerTaxId: row.issuer_tax_id,
        documentNumber: row.document_number,
      });
      if (refused) {
        throw new ConflictError(
          'accounts_payable.supplier_document_refused_by_company',
          {
            document: row.document_number,
            authority: fiscalAuthorityOf(row.country_code),
          },
        );
      }
      const reading = readReceivedDocument(row.country_code, row.payload);
      if (!reading)
        throw new BadRequestError(
          'accounts_payable.received_document_unreadable',
          { document: row.document_number },
        );

      // The same judgement as an upload: the file kept is one the `vendorBill` purpose accepts.
      const document = await this.inspector.inspect(
        {
          originalname: `${row.document_number}.xml`,
          buffer: Buffer.from(row.payload, 'utf8'),
        },
        'vendorBill',
      );
      const attachment = await this.capture.stage(
        organizationId,
        userId,
        document,
      );
      const profile = purchaseCaptureProfile(
        (await organizationFiscalIdentity(manager, organizationId))?.country ??
          row.country_code,
      );
      return this.capture.reviewReading(organizationId, attachment, reading, profile);
    });
  }
}
