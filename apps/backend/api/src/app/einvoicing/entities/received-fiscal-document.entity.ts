import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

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

/** Migration `ReceivedFiscalDocuments1789940000000` explains the table. */
@Entity({ name: 'received_fiscal_documents' })
@Check('CHK_received_fiscal_documents_kind', `"kind" IN ('FISCAL_DOCUMENT', 'COMMERCIAL_APPROVAL')`)
@Check('CHK_received_fiscal_documents_status', `"status" IN ('RECEIVED', 'NOT_RECEIVED', 'ACCEPTED', 'REJECTED')`)
@Index('IDX_received_fiscal_documents_org_received', ['organizationId', 'receivedAt'])
@Index('UQ_received_fiscal_documents_document', ['organizationId', 'kind', 'issuerTaxId', 'documentNumber'], {
  unique: true,
  where: `"status" <> 'NOT_RECEIVED'`,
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
}
