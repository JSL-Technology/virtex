import type { DestinationType } from '@virtex/shared/types';
import { User } from '../../users/entities/user.entity/user.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, CreateDateColumn, Index } from 'typeorm';

/**
 * One in-app notification.
 *
 * ## Why it stores a key AND a rendering
 *
 * It used to store only the rendering — Spanish text written at the moment the event fired — so a
 * dunning notice reached an English-speaking administrator in Spanish, and stayed in Spanish
 * however they later set their language. `titleKey`/`bodyKey`/`params` say what the message MEANS,
 * and the reader's language decides how it reads, on every read.
 *
 * `title` and `body` stay because two things genuinely need text at write time: a web-push payload
 * leaves the system immediately and cannot be re-rendered, and rows created before this existed
 * have nothing else. Reading prefers the keys and falls back to the text.
 */
@Entity()
@Index('IDX_notification_user_org_created', ['userId', 'organizationId', 'createdAt'])
@Index('IDX_notification_org_destination', ['organizationId', 'destinationType', 'destinationId'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Rendering made when the notification was created. Read only when `titleKey` is null. */
  // The comment is declared, not just written in the docstring: a migration set it on the column
  // and the entity did not, which the schema-drift gate reported on every run.
  @Column({
    comment: 'Rendering made when the notification was created. Read only when title_key is null.',
  })
  title: string;

  @Column()
  body: string;

  /** Catalogue key for the title. Null on rows created before notifications were localised. */
  @Column({ name: 'title_key', type: 'varchar', length: 160, nullable: true })
  titleKey?: string | null;

  @Column({ name: 'body_key', type: 'varchar', length: 160, nullable: true })
  bodyKey?: string | null;

  /** Interpolation parameters for both keys. */
  @Column({ type: 'jsonb', nullable: true })
  params?: Record<string, unknown> | null;

  @Column({ default: false })
  read: boolean;

  /** The company the notice is about; null for a notice about the person (their own account). */
  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId?: string | null;

  // Tenant-owned: deleting the tenant deletes its notices (see TenantOwned).
  @TenantOwned('FK_notification_organization')
  organization?: TenantRef;

  /**
   * What the notice is about, by name and identifier: what the client opens (`Destination`), and
   * how the bell finds every notice about a task that somebody has already answered.
   */
  @Column({ name: 'destination_type', type: 'varchar', length: 60, nullable: true })
  destinationType: DestinationType | null;

  @Column({ name: 'destination_id', type: 'varchar', length: 120, nullable: true })
  destinationId: string | null;

  /**
   * The address, as the previous version of the product reads it. Written so that going back to it
   * leaves nobody with a notice that opens nothing; never read here. The next version drops it, after
   * naming what that version wrote meanwhile (`nameNoticeDestinations`, beside migration 1790240000000).
   */
  @Column({ type: 'varchar', length: 300, nullable: true })
  link?: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @ManyToOne(() => User)
  user: User;

  @Column()
  userId: string;
}
