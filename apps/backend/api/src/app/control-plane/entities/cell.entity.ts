import { Check, Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import { CellStatus } from '../../shared/tenancy/placement';

// The states the control plane keeps, declared with the rule that reads them (shared/tenancy/placement).
export { CellStatus };

/** How a cell isolates the tenants it hosts (ADR-0011): shared, partly dedicated, dedicated. */
export enum IsolationTier {
  POOL = 'POOL',
  BRIDGE = 'BRIDGE',
  SILO = 'SILO',
}

/**
 * A deployment stamp: one complete installation of VIRTEX — applications, database, cache, files,
 * backups — with a capacity of its own (docs/arquitectura/06 §2). A tenant lives in exactly one.
 */
@Entity({ name: 'cells', schema: 'control_plane' })
@Check('CHK_control_plane_cells_code', `"code" ~ '^[a-z0-9][a-z0-9-]*$'`)
@Check('CHK_control_plane_cells_tier', `"isolation_tier" IN ('POOL', 'BRIDGE', 'SILO')`)
@Check('CHK_control_plane_cells_status', `"status" IN ('ACTIVE', 'DRAINING', 'CLOSED')`)
@Check('CHK_control_plane_cells_capacity', `"max_tenants" IS NULL OR "max_tenants" > 0`)
export class Cell {
  @PrimaryColumn({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 40 })
  region: string;

  @Column({ name: 'isolation_tier', type: 'varchar', length: 10 })
  isolationTier: IsolationTier;

  @Column({ type: 'varchar', length: 12, default: CellStatus.ACTIVE })
  status: CellStatus;

  /** How many open tenants it takes; none, no limit. */
  @Column({ name: 'max_tenants', type: 'int', nullable: true })
  maxTenants: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
