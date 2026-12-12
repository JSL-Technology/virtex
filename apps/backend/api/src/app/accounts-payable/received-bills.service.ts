import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UploadInspector } from '../common/uploads/upload-inspector';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { purchaseCaptureProfile, readReceivedDocument } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { withTenant } from '../shared/tenancy/tenant-job';
import { ReceivedAuthorityStatus } from '../einvoicing/entities/received-fiscal-document.entity';
import { ReceivedDocumentVerificationService } from '../einvoicing/services/received-document-verification.service';
import {
  BillCaptureService,
  type BillCaptureSuggestion,
  type ExtractedBill,
} from './bill-capture.service';

/** A supplier's electronic document the company's receptor accepted, and the bill entered from it. */
export interface ReceivedPurchaseDocument {
  id: string;
  countryCode: string;
  issuerTaxId: string;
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
export class ReceivedBillsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly capture: BillCaptureService,
    private readonly inspector: UploadInspector,
    private readonly verification: ReceivedDocumentVerificationService,
  ) {}

  /** The suppliers' documents the receptor acknowledged as received, newest first, with their bill. */
  async list(organizationId: string): Promise<ReceivedPurchaseDocument[]> {
    const rows: Array<{
      id: string;
      country_code: string;
      issuer_tax_id: string;
      document_number: string;
      document_type: string | null;
      issue_date: string | null;
      total: string | null;
      received_at: Date;
      supplier_id: string | null;
      supplier_name: string | null;
      bill_id: string | null;
      authority_status: ReceivedAuthorityStatus | null;
      authority_checked_at: Date | null;
    }> = await withTenant(this.dataSource, organizationId, () =>
      this.dataSource.query(
        `SELECT r."id", r."country_code", r."issuer_tax_id", r."document_number", r."document_type",
                to_char(r."issue_date", 'YYYY-MM-DD') AS issue_date, r."total", r."received_at",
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
              WHERE "organization_id" = r."organization_id" AND "vendor_id" = s."id"
                AND upper(regexp_replace(coalesce("supplier_fiscal_number", ''), '[\\s-]', '', 'g')) = upper(r."document_number")
                AND "status" NOT IN ('VOID', 'REJECTED')
              LIMIT 1
           ) b ON TRUE
          WHERE r."organization_id" = $1 AND r."kind" = 'FISCAL_DOCUMENT' AND r."status" = 'RECEIVED'
          ORDER BY r."received_at" DESC
          LIMIT 500`,
        [organizationId],
      ),
    );
    return rows.map((row) => ({
      id: row.id,
      countryCode: row.country_code,
      issuerTaxId: row.issuer_tax_id,
      documentNumber: row.document_number,
      documentType: row.document_type,
      issueDate: row.issue_date,
      total: row.total,
      receivedAt: row.received_at,
      supplier: row.supplier_id
        ? { id: row.supplier_id, name: row.supplier_name ?? '' }
        : null,
      billId: row.bill_id,
      authorityStatus: row.authority_status ?? null,
      authorityCheckedAt: row.authority_checked_at ?? null,
    }));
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
    return withTenant(this.dataSource, organizationId, async () => {
      const manager = this.dataSource.manager;
      const [row]: Array<{
        kind: string;
        status: string;
        country_code: string;
        document_number: string;
        payload: string;
      }> = await manager.query(
        `SELECT "kind", "status", "country_code", "document_number", "payload"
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
      const read: ExtractedBill = {
        ...reading,
        // What the authority asks beyond the document (the 606's kind of purchase) is the
        // company's own classification: the supplier's document does not state it.
        fiscalAttributes: Object.fromEntries(
          profile.fiscalAttributes.map((field) => [field.key, null]),
        ),
        // A signed document's figures are what it states: nothing was inferred.
        confidence: {
          supplier: 1,
          document: 1,
          dates: 1,
          amounts: 1,
          lines: 1,
        },
      };
      return this.capture.review(organizationId, attachment, read, profile);
    });
  }
}
