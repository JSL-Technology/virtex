import { Check, Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * How the company's scales lay out the EAN-13 they print under one prefix (doc 15, V6). Migration
 * `StoreDevices1790200000000` explains why; the shared contract `scale-label.contract.ts` reads
 * the labels. The CHECKs repeat `scaleLabelLayoutProblem`.
 */
@Entity({ name: 'pos_scale_label_formats' })
@Index('UQ_pos_scale_label_formats_prefix', ['organizationId', 'prefix'], { unique: true })
@Check('CHK_pos_scale_label_formats_prefix', `"prefix" ~ '^2[0-9]$'`)
@Check('CHK_pos_scale_label_formats_plu_digits', `"plu_digits" BETWEEN 4 AND 6`)
@Check('CHK_pos_scale_label_formats_value', `"value" IN ('WEIGHT', 'PRICE')`)
@Check(
  'CHK_pos_scale_label_formats_decimals',
  `"decimals" BETWEEN 0 AND 3
          AND "decimals" <= 10 - "plu_digits" - CASE WHEN "value_check_digit" THEN 1 ELSE 0 END`,
)
@Check(
  'CHK_pos_scale_label_formats_weight_unit',
  `("value" = 'WEIGHT' AND "weight_unit" IN ('G', 'KG', 'LB', 'OZ', 'QQ', 'TON'))
          OR ("value" = 'PRICE' AND "weight_unit" IS NULL)`,
)
@Check('CHK_pos_scale_label_formats_check_digit', `NOT "value_check_digit" OR 10 - "plu_digits" - 1 IN (4, 5)`)
export class PosScaleLabelFormat {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_pos_scale_label_formats' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_scale_label_formats_organization')
  organization?: TenantRef;

  @Column({ type: 'char', length: 2 })
  prefix: string;

  @Column({ name: 'plu_digits', type: 'smallint' })
  pluDigits: number;

  @Column({ type: 'varchar', length: 6 })
  value: 'WEIGHT' | 'PRICE';

  @Column({ type: 'smallint' })
  decimals: number;

  @Column({ name: 'weight_unit', type: 'varchar', length: 16, nullable: true })
  weightUnit: string | null;

  @Column({ name: 'value_check_digit', type: 'boolean', default: false })
  valueCheckDigit: boolean;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
