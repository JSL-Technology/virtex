
import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index, Check } from 'typeorm';
import { sealedValueCheck } from '../../shared/utils/crypto.util';
import { User } from '../../users/entities/user.entity/user.entity';

@Entity({ name: 'refresh_tokens' })
// The session's origin, sealed by `CryptoUtil`: the column admits nothing else.
@Check('CHK_refresh_tokens_encrypted_ip_sealed', sealedValueCheck('encrypted_ip'))
@Index('IDX_refresh_tokens_session', ['sessionId'])
@Index('IDX_refresh_tokens_user_revoked', ['userId', 'isRevoked'])
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * Stable identifier for the *session* (the refresh-token family, RFC 9700 §4.14.2), as opposed
   * to `id`, which identifies one link in the rotation chain.
   *
   * Every rotation creates a new row with a new `id` but inherits the family's `sessionId`. This
   * matters for two reasons:
   *
   *   1. The access-token `sessionId` claim stays stable for the life of the session, so the
   *      revocation denylist has something durable to key on. Keying on `id` would mean a
   *      routine rotation looked identical to a revocation.
   *   2. "Sesiones activas" in the UI can show one row per real device instead of one per
   *      rotation, and revoking one entry reliably kills that device's whole chain.
   */
  // No database default on purpose. TokenService always computes the family id before the row
  // is written, so a default would only ever mask the bug where it forgot to — a token
  // silently assigned to a session nothing else knows about. The transitional default that
  // allowed the column to be added to a populated table is dropped by the same migration
  // once the backfill completes.
  @Column({ name: 'session_id', type: 'uuid' })
  sessionId: string;

  @Column({ name: 'user_id' })
  userId: string;

  /**
   * Set when this session was opened by impersonation: the operator who is really at the keyboard.
   *
   * The facts that make a session an impersonation live HERE, on the server, and are copied from
   * row to row by `TokenService` on every rotation. They used to live only in the token's claims,
   * and the refresh path rebuilt the claims from scratch — so the first rotation turned a
   * thirty-minute impersonation into an ordinary session of the operator-as-target, renewable for
   * a month, with the audit trail no longer saying who the operator was.
   */
  @Column({ name: 'impersonator_id', type: 'uuid', nullable: true })
  impersonatorId?: string | null;

  /**
   * The one organization an impersonated session may act in: the one it was authorised for.
   *
   * The impersonated person may belong to other tenants the operator has no relationship with.
   */
  @Column({ name: 'impersonation_organization_id', type: 'uuid', nullable: true })
  impersonationOrganizationId?: string | null;

  /**
   * Whether the person chose "remember me" when this session began — a fact of the FAMILY,
   * decided once at sign-in and inherited by every rotation (the earliest row is the authority).
   *
   * It decides which rules the session lives under: a remembered session survives the browser
   * closing and is not ended for short inactivity; an ordinary one is a browser-session cookie
   * with a short idle window and a working-day absolute bound. It used to be re-derived from how
   * long a row happened to be issued for, which any change to the lifetimes would silently break.
   */
  @Column({ name: 'remember_me', type: 'boolean', default: false })
  rememberMe!: boolean;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'is_revoked', default: false })
  isRevoked: boolean;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /**
   * Id of the token that superseded this one during rotation.
   *
   * Typed `uuid` rather than the default varchar because it holds `RefreshToken.id`, and
   * SessionService compares the two directly when it walks a rotation chain to find the family
   * root. With a varchar column Postgres rejects that comparison outright
   * ("operator does not exist: character varying = uuid"), so the chain walk could never run.
   */
  @Column({ name: 'replaced_by_token', type: 'uuid', nullable: true })
  replacedByToken?: string;

  @Column({ name: 'user_agent', nullable: true, type: 'text' })
  userAgent?: string;

  @Column({ name: 'ip_address', nullable: true })
  ipAddress?: string;

  @Column({ name: 'encrypted_ip', nullable: true, select: false })
  encryptedIp?: string;

  @Column({ nullable: true })
  browser?: string;

  @Column({ nullable: true })
  os?: string;

  @Column({ name: 'device_type', nullable: true })
  deviceType?: string;

  @Column({ nullable: true })
  country?: string;

  @Column({ nullable: true })
  city?: string;

  @Column({ nullable: true })
  region?: string;

  @Column({ type: 'float', nullable: true })
  latitude?: number;

  @Column({ type: 'float', nullable: true })
  longitude?: number;

  @Column({ name: 'last_active_at', type: 'timestamptz', nullable: true })
  lastActiveAt?: Date;

  @Column({ name: 'token_hash', nullable: true, select: false })
  tokenHash?: string;
}
