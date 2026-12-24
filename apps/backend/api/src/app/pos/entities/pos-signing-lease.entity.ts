import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { PosSigningDevice } from './pos-signing-device.entity';

/**
 * One delivery of the company's signing key, sealed, to an authorised device (R-05): to whom, until
 * when, under which certificate, and the company's data the documents signed under it carry. The key
 * itself is stored nowhere.
 */
@Entity({ name: 'pos_signing_leases' })
@Check('CHK_pos_signing_leases_period', `"expires_at" > "issued_at"`)
@Index('IDX_pos_signing_leases_device', ['organizationId', 'deviceId', 'expiresAt'])
export class PosSigningLease {
  /** Chosen before the key is sealed, which is bound to it. */
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_pos_signing_leases' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_signing_leases_organization')
  organization?: TenantRef;

  @Column({ name: 'device_id', type: 'uuid' })
  deviceId: string;

  @ManyToOne(() => PosSigningDevice, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'device_id', foreignKeyConstraintName: 'FK_pos_signing_leases_device' })
  device?: PosSigningDevice;

  /** The regime's own name for the documents it covers. */
  @Column({ type: 'varchar', length: 32 })
  format: string;

  /** SHA-256 of the certificate's DER: the one that must have signed them. */
  @Column({ name: 'certificate_thumbprint', type: 'char', length: 64 })
  certificateThumbprint: string;

  /**
   * The company as those documents state it, in the regime's own terms: a document is rebuilt from
   * the data the till had, not from what the company changed while it was away.
   */
  @Column({ type: 'jsonb' })
  issuer: Record<string, unknown>;

  @Column({ name: 'issued_to', type: 'uuid', nullable: true })
  issuedTo?: string | null;

  @Column({ name: 'issued_at', type: 'timestamptz' })
  issuedAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;
}
