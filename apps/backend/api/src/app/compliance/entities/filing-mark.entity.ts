import { Column, Entity, PrimaryColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * A return somebody filed on the authority's own site, as they told it here. For any return of the
 * market, whether or not the product prepares its file; the acknowledgement of a file the product
 * made is on the file's own record (`FiscalReportFiling`).
 */
@Entity({ name: 'filing_marks' })
export class FilingMark {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_filing_marks' })
  organizationId: string;

  @TenantOwned('FK_filing_marks_organization')
  organization?: TenantRef;

  @PrimaryColumn({ type: 'varchar', length: 40, primaryKeyConstraintName: 'PK_filing_marks' })
  obligation: string;

  /** `2026-12`, `2026-B6`, `2026-Q4`, `2026-C3`, `2026-S2` or `2026`. */
  @PrimaryColumn({ type: 'varchar', length: 10, primaryKeyConstraintName: 'PK_filing_marks' })
  period: string;

  @Column({ name: 'filed_on', type: 'date' })
  filedOn: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  reference: string | null;

  @Column({ name: 'marked_by', type: 'uuid' })
  markedBy: string;

  @Column({ name: 'marked_at', type: 'timestamptz' })
  markedAt: Date;
}
