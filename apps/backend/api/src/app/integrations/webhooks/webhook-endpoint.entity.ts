import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { encryptedColumnTransformer, sealedColumnCheck } from '../../common/database/encrypted-column.transformer';

export enum WebhookEndpointStatus {
  ACTIVE = 'ACTIVE',
  /** Stopped by a person. Its events are kept, and go out when it is resumed. */
  PAUSED = 'PAUSED',
  /** Stopped by the product, because the server stopped taking them. */
  DISABLED = 'DISABLED',
}

export enum WebhookDisabledReason {
  /** The server answered 410: that address is gone for good. */
  GONE = 'GONE',
  /** Nothing got through for as long as a delivery is retried. */
  UNREACHABLE = 'UNREACHABLE',
}

/** An address of the company's that is told of what happens (ADR-0017, audit R-16). */
@Entity({ name: 'webhook_endpoints' })
@Index('IDX_webhook_endpoints_organization', ['organizationId', 'createdAt'])
@Check('CHK_webhook_endpoints_events', `cardinality("events") > 0`)
@Check('CHK_webhook_endpoints_status', `"status" IN ('ACTIVE', 'PAUSED', 'DISABLED')`)
@Check('CHK_webhook_endpoints_disabled', `("status" = 'DISABLED') = ("disabled_at" IS NOT NULL) AND ("disabled_at" IS NULL) = ("disabled_reason" IS NULL)`)
@Check('CHK_webhook_endpoints_previous_secret', `("previous_secret" IS NULL) = ("previous_secret_expires_at" IS NULL)`)
// Sealed by `encryptedColumnTransformer`: the columns admit nothing else.
@Check('CHK_webhook_endpoints_secret_sealed', sealedColumnCheck('secret'))
@Check('CHK_webhook_endpoints_previous_secret_sealed', sealedColumnCheck('previous_secret'))
export class WebhookEndpoint {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_webhook_endpoints_organization' })
  organization?: unknown;

  /** What listens there, in the words of whoever set it up: «Tienda en línea». */
  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'varchar', length: 512 })
  url: string;

  @Column({ type: 'text', array: true })
  events: string[];

  @Column({ type: 'varchar', length: 16, default: WebhookEndpointStatus.ACTIVE })
  status: WebhookEndpointStatus;

  /** Encrypted, not hashed: every message is signed with it. Read only where one is. */
  @Column({ type: 'text', select: false, transformer: encryptedColumnTransformer })
  secret: string;

  /** Its last four characters, to tell one secret from another on screen. */
  @Column({ name: 'secret_hint', type: 'varchar', length: 8 })
  secretHint: string;

  /** The secret it replaced; messages carry both signatures until it expires. */
  @Column({ name: 'previous_secret', type: 'text', nullable: true, select: false, transformer: encryptedColumnTransformer })
  previousSecret: string | null;

  @Column({ name: 'previous_secret_expires_at', type: 'timestamptz', nullable: true })
  previousSecretExpiresAt: Date | null;

  /** The first failure since the last message it took; null while they get through. */
  @Column({ name: 'failing_since', type: 'timestamptz', nullable: true })
  failingSince: Date | null;

  /** When the people in charge were told of it. */
  @Column({ name: 'failure_notified_at', type: 'timestamptz', nullable: true })
  failureNotifiedAt: Date | null;

  /** To the minute: not every delivery writes it. */
  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt: Date | null;

  @Column({ name: 'disabled_at', type: 'timestamptz', nullable: true })
  disabledAt: Date | null;

  @Column({ name: 'disabled_reason', type: 'varchar', length: 16, nullable: true })
  disabledReason: WebhookDisabledReason | null;

  @Column({ name: 'created_by_user_id', type: 'uuid' })
  createdByUserId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
