
import { Entity, PrimaryGeneratedColumn, Column, Index, ManyToOne, JoinColumn } from 'typeorm';
import { Organization } from '../../organizations/entities/organization.entity';
import { NameTranslationsCheck, NameTranslationsColumn } from '../../common/database/name-translations.column';
import type { LocalizedName } from '@virtex/shared/types';

export type JournalType = 'SALES' | 'PURCHASES' | 'CASH' | 'BANK' | 'GENERAL';

@Entity({ name: 'journals' })
@NameTranslationsCheck('journals')
@Index(['organizationId', 'code'], { unique: true })
export class Journal {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * `uuid`, matching `organizations.id`, with a foreign key.
   *
   * Twenty tables held the tenant reference as `character varying` while the column it points at
   * is a uuid. A join between them was a type error PostgreSQL refused outright, and a row whose
   * organization had been deleted was perfectly storable.
   */
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({ length: 10 })
  code: string;

  @Column({ length: 100 })
  name: string;

  /** The name in the languages other than the books' (books bilingual): see `NameTranslationsColumn`. */
  @NameTranslationsColumn()
  nameTranslations: LocalizedName;

  @Column({ type: 'varchar' })
  type: JournalType;

  /**
   * Whether a person may post here by hand (C-10). The journals of a process — sales, payroll,
   * depreciation, the close — take that process's entries and nothing else, so what is in them can
   * be tied to its documents. For the company's own journals, the company decides.
   */
  @Column({ name: 'accepts_manual_entries', type: 'boolean', default: true })
  acceptsManualEntries: boolean;
}
