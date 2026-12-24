import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import type { Product } from './product.entity';

/**
 * What one of a unit holds of a product's stock unit — «CJ = 24 UND» — for this product only
 * (audit 2026-11-07, INV-14).
 *
 * A box, a pack or a sack hold whatever the product says they hold, so their size cannot live in
 * the shared catalogue. A row also lets a product convert across categories: a piece stocked by
 * the unit and sold by the kilogram, at 2 pieces a kilogram. It takes precedence over the
 * catalogue's ratios for its product.
 */
@Entity({ name: 'product_unit_conversions' })
@Index('UQ_product_unit_conversions_product_unit', ['organizationId', 'productId', 'unitOfMeasure'], { unique: true })
@Check('CHK_product_unit_conversions_factor', '"factor" > 0')
export class ProductUnitConversion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_product_unit_conversions_organization')
  organization?: TenantRef;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne('Product', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_product_unit_conversions_product' })
  product?: Product;

  /** The unit's symbol: the shared catalogue's or the company's own. */
  @Column({ name: 'unit_of_measure', type: 'varchar', length: 16 })
  unitOfMeasure: string;

  /** Stock units in one of `unitOfMeasure`. */
  @Column({ type: 'numeric', precision: 24, scale: 12, transformer: numericTransformerNotNull })
  factor: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
