import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';

export enum PosSigningDeviceStatus {
  /** It asked; nobody has authorised it yet. */
  PENDING = 'PENDING',
  AUTHORIZED = 'AUTHORIZED',
  /** Withdrawn, for good: the same key is never authorised again. */
  REVOKED = 'REVOKED',
}

/**
 * A device the company may let sign its documents without the server, known by the public key it
 * made for itself (R-05). The key delivered to it is encrypted for that one, so what this row
 * authorises is the device, not whoever knows the terminal's name.
 */
@Entity({ name: 'pos_signing_devices' })
@Check('CHK_pos_signing_devices_status', `"status" IN ('PENDING', 'AUTHORIZED', 'REVOKED')`)
@Check('CHK_pos_signing_devices_authorized', `"status" <> 'AUTHORIZED' OR "authorized_at" IS NOT NULL`)
@Check('CHK_pos_signing_devices_revoked', `("status" = 'REVOKED') = ("revoked_at" IS NOT NULL)`)
@Index('UQ_pos_signing_devices_key', ['organizationId', 'keyFingerprint'], { unique: true })
@Index('UQ_pos_signing_devices_authorized', ['organizationId', 'terminalId'], { unique: true, where: `"status" = 'AUTHORIZED'` })
@Index('UQ_pos_signing_devices_pending', ['organizationId', 'terminalId'], { unique: true, where: `"status" = 'PENDING'` })
export class PosSigningDevice {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_pos_signing_devices' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_signing_devices_organization')
  organization?: TenantRef;

  @Column({ name: 'terminal_id', type: 'varchar', length: 120 })
  terminalId: string;

  /** Where the terminal stood when it asked. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId?: string | null;

  @IssuedAtBranch('FK_pos_signing_devices_branch')
  branch?: BranchRef | null;

  /** What the person who asked called it. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  label?: string | null;

  /** SubjectPublicKeyInfo, DER, base64. */
  @Column({ name: 'public_key', type: 'text' })
  publicKey: string;

  /** SHA-256 of that DER, hexadecimal. */
  @Column({ name: 'key_fingerprint', type: 'char', length: 64 })
  keyFingerprint: string;

  @Column({ type: 'varchar', length: 10, default: PosSigningDeviceStatus.PENDING })
  status: PosSigningDeviceStatus;

  @Column({ name: 'requested_by', type: 'uuid', nullable: true })
  requestedBy?: string | null;

  @Column({ name: 'requested_at', type: 'timestamptz', default: () => 'now()' })
  requestedAt: Date;

  @Column({ name: 'authorized_by', type: 'uuid', nullable: true })
  authorizedBy?: string | null;

  @Column({ name: 'authorized_at', type: 'timestamptz', nullable: true })
  authorizedAt?: Date | null;

  @Column({ name: 'revoked_by', type: 'uuid', nullable: true })
  revokedBy?: string | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt?: Date | null;

  @Column({ name: 'revoke_reason', type: 'varchar', length: 255, nullable: true })
  revokeReason?: string | null;
}
