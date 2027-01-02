
import { Audited } from '../../audit/audited.decorator';
import { Organization } from '../../organizations/entities/organization.entity';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { NameTranslationsCheck, NameTranslationsColumn } from '../../common/database/name-translations.column';
import type { LocalizedName } from '@virtex/shared/types';

@Audited()

@Entity({ name: 'ledgers' })
@NameTranslationsCheck('ledgers')
@Index(['organizationId', 'name'], { unique: true })
export class Ledger {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({ length: 100 })
  name: string;

  /** The name in the languages other than the books' (books bilingual): see `NameTranslationsColumn`. */
  @NameTranslationsColumn()
  nameTranslations: LocalizedName;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ length: 3, comment: 'The ISO 4217 currency code for this ledger.' })
  currency: string;

  @Column({ name: 'is_default', default: false })
  isDefault: boolean;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}