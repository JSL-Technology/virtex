import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

/** An economic activity as the authority words it, once instead of on every taxpayer. */
@Entity({ name: 'taxpayer_registry_activities' })
@Unique('UQ_taxpayer_registry_activities_name', ['countryCode', 'name'])
export class TaxpayerRegistryActivity {
  @PrimaryGeneratedColumn('identity', { type: 'int', generatedIdentity: 'BY DEFAULT', primaryKeyConstraintName: 'PK_taxpayer_registry_activities' })
  id: number;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ type: 'varchar', length: 300 })
  name: string;
}
