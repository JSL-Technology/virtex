import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../entities/user.entity/user.entity';
import { Organization } from '../../organizations/entities/organization.entity';

/**
 * How a person has arranged a screen, in one company.
 *
 * Per company, like the workspace: the board somebody keeps for one set of books is not the one
 * they need for another. `key` is one of `USER_PREFERENCE_KEYS`; the payload is the arrangement and
 * nothing else — never business data.
 */
@Entity('user_preferences')
@Check('CHK_user_preferences_size', `pg_column_size("payload") <= 65536`)
export class UserPreference {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_user_preferences_user' })
  user?: User;

  @PrimaryColumn({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_user_preferences_organization' })
  organization?: Organization;

  @PrimaryColumn({ type: 'varchar', length: 60 })
  key: string;

  /** The version of the payload's shape. A client that does not know it falls back to its default. */
  @Column({ name: 'schema_version', type: 'int' })
  schemaVersion: number;

  /** Goes up with every accepted write; a write over a revision nobody holds any more is refused. */
  @Column({ type: 'int', default: 1 })
  revision: number;

  @Column({ type: 'jsonb' })
  payload: unknown;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
