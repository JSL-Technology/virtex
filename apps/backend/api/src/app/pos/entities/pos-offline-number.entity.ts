import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { Branch } from '../../organizations/entities/branch.entity';
import { PosSale } from './pos-sale.entity';

/**
 * A comprobante drawn from the company's range for one terminal while it was online, for a sale it
 * rings when it cannot reach the server. Migration `PosOfflineNumbers1790060000000` explains why.
 */
@Entity({ name: 'pos_offline_numbers' })
@Check('CHK_pos_offline_numbers_used', `("pos_sale_id" IS NULL) = ("used_at" IS NULL)`)
@Index('UQ_pos_offline_numbers_org_number', ['organizationId', 'fiscalNumber'], { unique: true })
@Index('UQ_pos_offline_numbers_sale', ['posSaleId'], { unique: true, where: '"pos_sale_id" IS NOT NULL' })
@Index('IDX_pos_offline_numbers_free', ['organizationId', 'terminalId'], { where: '"pos_sale_id" IS NULL' })
@Index('IDX_pos_offline_numbers_sequence', ['organizationId', 'fiscalDocumentType', 'fiscalSeries', 'fiscalSequence'], {
  where: '"fiscal_sequence" IS NOT NULL',
})
export class PosOfflineNumber {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_pos_offline_numbers' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_offline_numbers_organization')
  organization?: TenantRef;

  @Column({ name: 'terminal_id', type: 'varchar', length: 120 })
  terminalId: string;

  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId?: string | null;

  @ManyToOne(() => Branch, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'branch_id', foreignKeyConstraintName: 'FK_pos_offline_numbers_branch' })
  branch?: Branch | null;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 19 })
  fiscalNumber: string;

  @Column({ name: 'fiscal_document_type', type: 'varchar', length: 8 })
  fiscalDocumentType: string;

  @Column({ name: 'fiscal_sequence', type: 'bigint', nullable: true, transformer: numericTransformer })
  fiscalSequence?: number | null;

  @Column({ name: 'fiscal_series', type: 'varchar', length: 16, nullable: true })
  fiscalSeries?: string | null;

  /** The authorization's expiry: a number past it is no comprobante, offline or not. */
  @Column({ name: 'expires_on', type: 'date', nullable: true })
  expiresOn?: string | null;

  @Column({ name: 'reserved_by', type: 'uuid', nullable: true })
  reservedBy?: string | null;

  @Column({ name: 'reserved_at', type: 'timestamptz', default: () => 'now()' })
  reservedAt: Date;

  /** The sale that spent it; null while the terminal still holds it. */
  @Column({ name: 'pos_sale_id', type: 'uuid', nullable: true })
  posSaleId?: string | null;

  /** A spent number keeps its sale: the sale cannot be deleted from under it. */
  @ManyToOne(() => PosSale, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pos_sale_id', foreignKeyConstraintName: 'FK_pos_offline_numbers_sale' })
  posSale?: PosSale | null;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt?: Date | null;
}
