import { Audited } from '../../audit/audited.decorator';
import { Check, Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { ProductCode, ProductLifecycle } from '@virtex/shared/types';

/**
 * A product of the catalogue and where it is in its life (ADR-0014). Its identity — code, name, the
 * modules it runs on — is code (`PRODUCT_CODES`, `PRODUCT_DEFINITIONS`); this row is what the
 * control plane decides about it.
 *
 * Named for the catalogue: `Product` is the inventory's item, and two entities with one name are
 * one name too many for TypeORM, which resolves relations declared by name.
 */
@Audited()
@Entity({ name: 'products', schema: 'control_plane' })
@Check('CHK_control_plane_products_code', `"code" ~ '^[a-z][a-z0-9-]*$'`)
@Check('CHK_control_plane_products_lifecycle', `"lifecycle" IN ('planned', 'preview', 'ga', 'retired')`)
export class CatalogProduct {
  @PrimaryColumn({ type: 'varchar', length: 40 })
  code: ProductCode;

  @Column({ type: 'varchar', length: 12 })
  lifecycle: ProductLifecycle;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
