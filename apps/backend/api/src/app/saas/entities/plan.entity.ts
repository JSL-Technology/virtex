import { Entity, PrimaryGeneratedColumn, Column, OneToMany, ManyToOne, JoinColumn, Unique } from 'typeorm';
import type { ProductCode } from '@virtex/shared/types';
import { CatalogProduct } from '../../control-plane/entities/catalog-product.entity';
import { PlanLimit } from './plan-limit.entity';
import { PlanFeature } from './plan-feature.entity';

@Entity('saas_plans')
// What a subscription's composite key to its plan points at: a plan is attached only to a
// subscription of its own product.
@Unique('UQ_saas_plans_id_product', ['id', 'productCode'])
export class Plan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The product it is a plan of (ADR-0014). The three plans sold today are plans of the suite. */
  @Column({ name: 'product_code', type: 'varchar', length: 40, default: 'erp' })
  productCode: ProductCode;

  @ManyToOne(() => CatalogProduct, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_code', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_saas_plans_product' })
  product?: CatalogProduct;

  @Column({ unique: true })
  slug: string; // starter, pro, enterprise

  @Column()
  name: string;

  @Column({ nullable: true })
  description: string;

  @Column({ name: 'monthly_price_id', nullable: true })
  monthlyPriceId: string;

  @Column({ name: 'annual_price_id', nullable: true })
  annualPriceId: string;

  @Column({ name: 'monthly_price', nullable: true, type: 'int' })
  monthlyPrice: number; // Display price in USD cents

  // Optional free-trial length applied at checkout. null/0 = charge immediately.
  // Lets us run trials/promotions per plan via config without code changes.
  @Column({ name: 'trial_period_days', nullable: true, type: 'int' })
  trialPeriodDays: number | null;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @OneToMany(() => PlanLimit, limit => limit.plan, { cascade: true })
  limits: PlanLimit[];

  @OneToMany(() => PlanFeature, feature => feature.plan, { cascade: true })
  features: PlanFeature[];
}
