import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { ProductCode } from '@virtex/shared/types';
import { Organization } from '../../organizations/entities/organization.entity';
import { Subscription } from './subscription.entity';

/**
 * A company working under a subscription: one per product (docs/arquitectura/02 §6; M4).
 *
 * The database checks, at commit, that the subscription is one of the company's own organization,
 * so the move procedure can carry both across in one transaction. While the company's columns of
 * `organizations` are derived from its `erp` enablement (M4), writing one recomputes them.
 */
@Entity({ name: 'product_enablements', schema: 'control_plane' })
@Index('IDX_control_plane_product_enablements_subscription', ['subscriptionId'])
export class ProductEnablement {
  @PrimaryColumn({ name: 'legal_entity_id', type: 'uuid' })
  legalEntityId: string;

  @PrimaryColumn({ name: 'product_code', type: 'varchar', length: 40 })
  productCode: ProductCode;

  @Column({ name: 'subscription_id', type: 'uuid' })
  subscriptionId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'legal_entity_id', foreignKeyConstraintName: 'FK_control_plane_product_enablements_legal_entity' })
  legalEntity?: Organization;

  // Composite, so a company enabled for a product works under a subscription OF that product.
  @ManyToOne(() => Subscription, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'subscription_id', referencedColumnName: 'id', foreignKeyConstraintName: 'FK_control_plane_product_enablements_subscription' },
    { name: 'product_code', referencedColumnName: 'productCode' },
  ])
  subscription?: Subscription;

  @CreateDateColumn({ name: 'enabled_at', type: 'timestamptz' })
  enabledAt: Date;
}
