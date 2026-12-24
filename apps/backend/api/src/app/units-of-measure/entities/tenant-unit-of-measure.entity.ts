import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * A unit of measure a company defined for itself — «saco de 50 kg», «bulto» — beside the shared
 * catalogue (QA M-18). Its name is the company's own words, not a catalogue key.
 */
@Entity({ name: 'tenant_units_of_measure' })
@Check('CHK_tenant_units_of_measure_ratio', '"ratio" IS NULL OR "ratio" > 0')
@Index('UQ_tenant_units_of_measure_org_symbol', ['organizationId', 'symbol'], { unique: true })
export class TenantUnitOfMeasure {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ type: 'varchar', length: 16 })
  symbol: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'varchar', length: 32 })
  category: string;

  /**
   * How many of the category's reference unit it is — 50 for «saco de 50 kg» (INV-14) — so it
   * converts to every unit of its category. `null` when its size depends on the product.
   */
  @Column({ type: 'numeric', precision: 24, scale: 12, nullable: true, transformer: numericTransformer })
  ratio: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @TenantOwned('FK_tenant_units_of_measure_organization')
  organization?: TenantRef;
}
