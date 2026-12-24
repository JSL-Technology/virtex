import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StockLedgerService } from './stock-ledger.service';
import { StockReservationStatus } from './entities/stock-reservation.entity';
import {
  StockDemandLine,
  StockDemandPlace,
  StockDemandRef,
  StockReservationGateway,
  StockReservationRegistry,
  StockReservationView,
  StockShortfallView,
} from '../contracts/stock-reservations/stock-reservation.contract';

/**
 * Inventory's side of `StockReservationGateway` (INV-07): resolves where a document's goods leave
 * from and delegates every change to `StockLedgerService`, the only writer of what a warehouse
 * holds and of what it has set aside.
 */
@Injectable()
export class StockReservationsService implements StockReservationGateway, OnModuleInit {
  constructor(
    private readonly ledger: StockLedgerService,
    // Optional so the service is usable on its own (a test, a script) without the contracts module.
    @Optional() private readonly registry?: StockReservationRegistry,
  ) {}

  onModuleInit(): void {
    this.registry?.provide(this);
  }

  async reserve(
    manager: EntityManager,
    organizationId: string,
    demand: StockDemandRef,
    lines: ReadonlyArray<StockDemandLine>,
    place: StockDemandPlace,
  ): Promise<StockShortfallView[]> {
    const wanted = lines.filter((line) => line.productId && Number(line.quantity) > 0);
    if (wanted.length === 0) return [];
    const warehouseId = await this.ledger.resolveWarehouse(manager, organizationId, place);
    return this.ledger.reserve(
      manager,
      organizationId,
      demand,
      wanted.map((line) => ({ productId: line.productId, warehouseId, quantity: Number(line.quantity) })),
    );
  }

  transfer(
    manager: EntityManager,
    organizationId: string,
    from: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
    to: StockDemandRef,
  ): Promise<void> {
    return this.ledger.transferReservations(manager, organizationId, from, to);
  }

  release(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
    reason: string,
  ): Promise<void> {
    return this.ledger.releaseReservations(manager, organizationId, demand, { reason, status: StockReservationStatus.RELEASED });
  }

  settle(manager: EntityManager, organizationId: string, demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>): Promise<void> {
    return this.ledger.releaseReservations(manager, organizationId, demand, { reason: 'issued', status: StockReservationStatus.FULFILLED });
  }

  async reservationsOf(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
  ): Promise<StockReservationView[]> {
    const rows = await this.ledger.reservationsOf(manager, organizationId, demand);
    return rows.map((row) => ({
      id: row.id,
      productId: row.productId,
      warehouseId: row.warehouseId,
      quantity: Number(row.quantity),
      quantityOpen: Number(row.quantityOpen),
      quantityConsumed: Number(row.quantityConsumed),
      quantityReleased: Number(row.quantityReleased),
      quantityTransferred: Number(row.quantityTransferred),
      status: row.status,
      closeReason: row.closeReason,
    }));
  }
}
