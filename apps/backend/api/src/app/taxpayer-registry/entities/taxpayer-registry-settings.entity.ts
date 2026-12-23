import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * `OBSERVE`: the registry is loaded, compared and shown to the platform's operators, and answers no
 * company. `ACTIVE`: it decides. A registry starts observing.
 */
export type TaxpayerRegistryMode = 'OBSERVE' | 'ACTIVE';

/**
 * How one country's registry behaves in this deployment (ADR-0034). Read by the application and
 * written only by `taxpayer_registry_configure`.
 *
 * The limits are in basis points of the version in force (10 = 0.1 %): past any of them, what a
 * file changes waits for a second person.
 */
@Entity({ name: 'taxpayer_registry_settings' })
@Check('CHK_taxpayer_registry_settings_mode', `"mode" IN ('OBSERVE', 'ACTIVE')`)
@Check(
  'CHK_taxpayer_registry_settings_limits',
  `"max_removed_bp" BETWEEN 0 AND 10000 AND "max_status_changed_bp" BETWEEN 0 AND 10000 AND "max_name_changed_bp" BETWEEN 0 AND 10000 AND "max_added_bp" BETWEEN 0 AND 10000`,
)
@Check('CHK_taxpayer_registry_settings_age', `"warn_after_days" >= 1 AND "alert_after_days" > "warn_after_days"`)
@Check('CHK_taxpayer_registry_settings_retention', `"individual_history_days" >= 30 AND "source_file_days" >= 30`)
export class TaxpayerRegistrySettings {
  @PrimaryColumn({ name: 'country_code', type: 'varchar', length: 2, primaryKeyConstraintName: 'PK_taxpayer_registry_settings' })
  countryCode: string;

  @Column({ type: 'varchar', length: 10, default: 'OBSERVE' })
  mode: TaxpayerRegistryMode;

  /** A company the authority lists as suspended, or worse, sends no electronic document until someone answers for it. */
  @Column({ name: 'stop_suspended_issuer', type: 'boolean', default: true })
  stopSuspendedIssuer: boolean;

  /**
   * Whether a company sees the name behind a person's number. Off until the legal basis is settled:
   * meanwhile a person's number answers its state, and whether the name one types is the registered one.
   */
  @Column({ name: 'show_individual_names', type: 'boolean', default: false })
  showIndividualNames: boolean;

  @Column({ name: 'max_removed_bp', type: 'int', default: 10 })
  maxRemovedBp: number;

  @Column({ name: 'max_status_changed_bp', type: 'int', default: 100 })
  maxStatusChangedBp: number;

  @Column({ name: 'max_name_changed_bp', type: 'int', default: 100 })
  maxNameChangedBp: number;

  @Column({ name: 'max_added_bp', type: 'int', default: 200 })
  maxAddedBp: number;

  @Column({ name: 'warn_after_days', type: 'int', default: 3 })
  warnAfterDays: number;

  @Column({ name: 'alert_after_days', type: 'int', default: 8 })
  alertAfterDays: number;

  /** How long what the registry used to say about a person is kept. */
  @Column({ name: 'individual_history_days', type: 'int', default: 400 })
  individualHistoryDays: number;

  /** How long the file of a version no longer in force is kept: past it, that version cannot be brought back. */
  @Column({ name: 'source_file_days', type: 'int', default: 400 })
  sourceFileDays: number;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
