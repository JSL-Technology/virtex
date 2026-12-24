import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { StockLot, StockLotStatus } from './stock-lot.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/** What happened to a lot's standing. */
export enum StockLotEventKind {
  QUARANTINED = 'QUARANTINED',
  RELEASED = 'RELEASED',
  RECALLED = 'RECALLED',
  DATES_CORRECTED = 'DATES_CORRECTED',
}

/**
 * The history of a lot's standing (V4): who held it, released it, recalled it or corrected its
 * dates, when and why. Append-only — a recall is a regulated act, and the answer to «who stopped
 * lot A1, and when?» must still be there after the lot's own row changed again. The movements of
 * the lot are in the kardex; this records the decisions about it.
 */
@Entity({ name: 'stock_lot_events' })
@Index('IDX_stock_lot_events_lot', ['organizationId', 'lotId', 'occurredAt'])
@Check('CHK_stock_lot_events_kind', `"kind" IN ('QUARANTINED', 'RELEASED', 'RECALLED', 'DATES_CORRECTED')`)
export class StockLotEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_stock_lot_events_organization')
  organization?: TenantRef;

  @ManyToOne(() => StockLot, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lot_id', foreignKeyConstraintName: 'FK_stock_lot_events_lot' })
  lot?: StockLot;

  @Column({ name: 'lot_id', type: 'uuid' })
  lotId: string;

  @Column({ type: 'varchar', length: 24 })
  kind: StockLotEventKind;

  @Column({ name: 'status_before', type: 'varchar', length: 16 })
  statusBefore: StockLotStatus;

  @Column({ name: 'status_after', type: 'varchar', length: 16 })
  statusAfter: StockLotStatus;

  @Column({ type: 'varchar', length: 500 })
  reason: string;

  /** What changed, for a correction: the dates before and after. */
  @Column({ type: 'jsonb', nullable: true })
  details: Record<string, unknown> | null;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @CreateDateColumn({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
