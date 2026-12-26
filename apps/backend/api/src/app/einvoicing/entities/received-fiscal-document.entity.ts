import { Audited } from '../../audit/audited.decorator';
import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { ReceivedAuthorityStatus } from '../../contracts/fiscal-records/received-document-verification.contract';

/**
 * What reached the company as an electronic receptor: a supplier's fiscal document, or a
 * customer's commercial verdict on one of its own. Each market's driver maps its own names onto
 * these (DO: the e-CF and the ACECF).
 */
export enum ReceivedFiscalDocumentKind {
  FISCAL_DOCUMENT = 'FISCAL_DOCUMENT',
  COMMERCIAL_APPROVAL = 'COMMERCIAL_APPROVAL',
}

export enum ReceivedFiscalDocumentStatus {
  /** An e-CF acknowledged with ARECF Estado 0. */
  RECEIVED = 'RECEIVED',
  /** An e-CF answered with ARECF Estado 1; `reasonCode` says why. */
  NOT_RECEIVED = 'NOT_RECEIVED',
  /** A customer approved one of the company's e-CF. */
  ACCEPTED = 'ACCEPTED',
  /** A customer rejected one of the company's e-CF. */
  REJECTED = 'REJECTED',
}

/**
 * What the tax authority says about a supplier's document, asked before it becomes a bill (audit
 * 2026-12-12, H-04). A document can be well formed, well signed and addressed to the company, and
 * still not be a comprobante: never reported, or annulled. Only `ACCEPTED` (and, for an E32 below
 * RD$250,000, `CONDITIONAL`) credits the company the ITBIS it states.
 */
export { ReceivedAuthorityStatus };

/**
 * Migration `ReceivedFiscalDocuments1789940000000` explains the table.
 *
 * Audited: whether a supplier's document is received, accepted or refused, and what the authority
 * said of it, decide the ITBIS the company may credit; who changed that is part of the evidence.
 * An UPDATE records only the columns it changed, so a re-check of the authority does not copy the
 * document again.
 */
@Audited()
@Entity({ name: 'received_fiscal_documents' })
@Check('CHK_received_fiscal_documents_kind', `"kind" IN ('FISCAL_DOCUMENT', 'COMMERCIAL_APPROVAL')`)
@Check('CHK_received_fiscal_documents_status', `"status" IN ('RECEIVED', 'NOT_RECEIVED', 'ACCEPTED', 'REJECTED')`)
@Check(
  'CHK_received_fiscal_documents_authority_status',
  `"authority_status" IS NULL OR "authority_status" IN ('ACCEPTED', 'CONDITIONAL', 'REJECTED', 'NOT_FOUND')`,
)
@Index('IDX_received_fiscal_documents_org_received', ['organizationId', 'receivedAt'])
@Index('UQ_received_fiscal_documents_document', ['organizationId', 'kind', 'issuerTaxId', 'documentNumber'], {
  unique: true,
  where: `"status" <> 'NOT_RECEIVED' AND ("signer_verified" OR "kind" = 'FISCAL_DOCUMENT')`,
})
export class ReceivedFiscalDocument {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_received_fiscal_documents' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_received_fiscal_documents_organization')
  organization?: TenantRef;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ type: 'varchar', length: 24 })
  kind: ReceivedFiscalDocumentKind;

  /** RNC of whoever issued the e-CF: the supplier for an ECF, the company itself for an ACECF. */
  @Column({ name: 'issuer_tax_id', type: 'varchar', length: 11 })
  issuerTaxId: string;

  /** The issuer's name as the document states it, for a supplier the company has not recorded yet. */
  @Column({
    name: 'issuer_name',
    type: 'varchar',
    length: 255,
    nullable: true,
    comment: 'The name of whoever issued the document, as the document states it.',
  })
  issuerName?: string | null;

  @Column({ name: 'buyer_tax_id', type: 'varchar', length: 11, nullable: true })
  buyerTaxId?: string | null;

  @Column({ name: 'document_number', type: 'varchar', length: 13 })
  documentNumber: string;

  @Column({ name: 'document_type', type: 'varchar', length: 2, nullable: true })
  documentType?: string | null;

  @Column({ name: 'issue_date', type: 'date', nullable: true })
  issueDate?: string | null;

  /** As the document states it, in pesos; kept as the database returns a numeric, a string. */
  @Column({ name: 'total', type: 'numeric', precision: 18, scale: 2, nullable: true })
  total?: string | null;

  @Column({ type: 'varchar', length: 16 })
  status: ReceivedFiscalDocumentStatus;

  /** ARECF `CodigoMotivoNoRecibido` when an e-CF was not received. */
  @Column({ name: 'reason_code', type: 'smallint', nullable: true })
  reasonCode?: number | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason?: string | null;

  /** The document exactly as it arrived, signature included: the evidence. */
  @Column({ type: 'text' })
  payload: string;

  /** The signed ARECF given in answer to an e-CF. */
  @Column({ type: 'text', nullable: true })
  acknowledgement?: string | null;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;

  /** The authority's last answer about the document; null until it is asked. */
  @Column({ name: 'authority_status', type: 'varchar', length: 16, nullable: true })
  authorityStatus?: ReceivedAuthorityStatus | null;

  @Column({ name: 'authority_checked_at', type: 'timestamptz', nullable: true })
  authorityCheckedAt?: Date | null;

  /** The answer as the authority gave it: the evidence of the check. */
  @Column({ name: 'authority_response', type: 'jsonb', nullable: true })
  authorityResponse?: unknown;

  /** The identifier on the signing certificate: the party's own, or its representative's. */
  @Column({ name: 'signer_tax_id', type: 'varchar', length: 20, nullable: true })
  signerTaxId?: string | null;

  /**
   * Whether the certificate is the named party's own. A natural person's certificate proves the
   * person, not that the person represents the party; such a commercial verdict is kept, but is
   * not taken as the counterparty's (migration ReceivedDocumentSigner1790090000000).
   */
  @Column({ name: 'signer_verified', type: 'boolean', default: true })
  signerVerified: boolean;
}
