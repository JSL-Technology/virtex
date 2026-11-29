import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import type { ProductCode } from '@virtex/shared/types';
import { Plan } from '../../saas/entities/plan.entity';
import { CatalogProduct } from './catalog-product.entity';
import { SubscriberOrganization } from './subscriber-organization.entity';

/**
 * What an organization contracts: a product, with a plan, its standing with the payment provider
 * and its period (docs/arquitectura/02 §6; M4). The companies that work under it are its
 * enablements (`ProductEnablement`).
 *
 * The plan must be a plan of the subscription's product: the key to `saas_plans` is composite, so a
 * plan of another product cannot be attached. A subscription may have no plan: some companies had a
 * status and no plan when this table was filled, and they keep exactly that.
 *
 * Written only by `SubscriptionsService`. The database keeps the invariants that matter across
 * customers: a provider's subscription bills one subscription (unique), and a provider's customer
 * pays for one organization (`check_provider_customer_owner`, at commit).
 */
@Entity({ name: 'subscriptions', schema: 'control_plane' })
@Unique('UQ_control_plane_subscriptions_id_product', ['id', 'productCode'])
@Index('IDX_control_plane_subscriptions_organization', ['subscriberOrganizationId'])
// A provider's subscription is one contract: its webhook updates exactly one subscription.
@Index('UQ_control_plane_subscriptions_external', ['externalSubscriptionId'], { unique: true, where: '"external_subscription_id" IS NOT NULL' })
@Index('IDX_control_plane_subscriptions_customer', ['externalCustomerId'], { where: '"external_customer_id" IS NOT NULL' })
export class Subscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'subscriber_organization_id', type: 'uuid' })
  subscriberOrganizationId: string;

  @ManyToOne(() => SubscriberOrganization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'subscriber_organization_id', foreignKeyConstraintName: 'FK_control_plane_subscriptions_organization' })
  subscriberOrganization?: SubscriberOrganization;

  @Column({ name: 'product_code', type: 'varchar', length: 40 })
  productCode: ProductCode;

  @ManyToOne(() => CatalogProduct, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_code', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_control_plane_subscriptions_product' })
  product?: CatalogProduct;

  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId: string | null;

  @ManyToOne(() => Plan, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'plan_id', referencedColumnName: 'id', foreignKeyConstraintName: 'FK_control_plane_subscriptions_plan' },
    { name: 'product_code', referencedColumnName: 'productCode' },
  ])
  plan?: Plan | null;

  /** As the payment provider reports it (`active`, `trialing`, `past_due`…). `inService` interprets it. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  status: string | null;

  @Column({ name: 'period_start', type: 'timestamptz', nullable: true })
  periodStart: Date | null;

  @Column({ name: 'period_end', type: 'timestamptz', nullable: true })
  periodEnd: Date | null;

  /** The dunning window: open from the first failed charge until the customer is back in good standing. */
  @Column({ name: 'grace_period_end', type: 'timestamptz', nullable: true })
  gracePeriodEnd: Date | null;

  @Column({ name: 'external_customer_id', type: 'varchar', nullable: true })
  externalCustomerId: string | null;

  @Column({ name: 'external_subscription_id', type: 'varchar', nullable: true })
  externalSubscriptionId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
