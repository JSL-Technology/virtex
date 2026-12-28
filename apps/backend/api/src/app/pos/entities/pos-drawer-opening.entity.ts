import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { PosShift } from './pos-shift.entity';

/**
 * A till's drawer opened with no sale, by a supervisor, and why (doc 15, V6). Migration
 * `StoreDevices1790200000000` explains why it is kept. Written once; never changed.
 */
@Entity({ name: 'pos_drawer_openings' })
@Check('CHK_pos_drawer_openings_reason', `length(btrim("reason")) >= 3`)
@Index('IDX_pos_drawer_openings_org_shift', ['organizationId', 'shiftId'])
export class PosDrawerOpening {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_pos_drawer_openings' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_drawer_openings_organization')
  organization?: TenantRef;

  @Column({ name: 'shift_id', type: 'uuid' })
  shiftId: string;

  @ManyToOne(() => PosShift, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'shift_id', foreignKeyConstraintName: 'FK_pos_drawer_openings_shift' })
  shift?: PosShift;

  @Column({ name: 'terminal_id', type: 'varchar', length: 40 })
  terminalId: string;

  @Column({ name: 'opened_by', type: 'uuid' })
  openedBy: string;

  @Column({ type: 'varchar', length: 200 })
  reason: string;

  @CreateDateColumn({ name: 'opened_at', type: 'timestamptz' })
  openedAt: Date;
}
