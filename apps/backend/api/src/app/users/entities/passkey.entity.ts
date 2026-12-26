import { Entity, Column, ManyToOne, JoinColumn, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { User } from './user.entity/user.entity';

@Entity('passkeys')
export class Passkey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'varchar', length: 255 })
  credentialID: string;

  @Column({ type: 'text' })
  publicKey: string;

  @Column({ type: 'int' })
  counter: number;

  @Column({ type: 'simple-array', nullable: true })
  transports: string[];

  @ManyToOne('User', 'passkeys', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  webAuthnUserID: string; // The user handle returned by the authenticator

  /**
   * A human label the owner can edit — «iPhone de Juan», «YubiKey del trabajo». Defaulted at
   * registration from the browser/OS that created it, because an unnamed list of credentials is one
   * the owner cannot reason about when deciding which to revoke.
   */
  @Column({ type: 'varchar', length: 100, nullable: true })
  name: string | null;

  /**
   * The authenticator model, as its Attestation GUID (AAGUID). Stored so the credential can later be
   * attributed to a provider (iCloud Keychain, Google Password Manager, a YubiKey…) without another
   * ceremony; an all-zero value means the authenticator declined to identify its model.
   */
  @Column({ type: 'varchar', length: 36, nullable: true })
  aaguid: string | null;

  /**
   * `singleDevice` | `multiDevice` (WebAuthn L3 `credentialDeviceType`). A multi-device credential is
   * a *synced* passkey (iCloud/Google), which the owner should recognise as reachable from more than
   * the one device it was created on.
   */
  @Column({ type: 'varchar', length: 20, nullable: true })
  deviceType: string | null;

  /** WebAuthn L3 backup state (`BS` flag): the synced copy actually exists in the provider's cloud. */
  @Column({ type: 'boolean', default: false })
  backedUp: boolean;

  /** When this credential last completed a sign-in. Null until it is first used to authenticate. */
  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
