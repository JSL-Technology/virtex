import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { StockReservationStatusValue } from '@virtex/shared/types';

/** The document that holds a reservation: the pair its stock movements carry, and its number. */
export interface StockDemandRef {
  /** `quote`, `invoice`… — the same `source_type` its stock movements will carry. */
  sourceType: string;
  sourceId: string;
  /** The document's number, as a person reads it. */
  reference: string;
}

/** Goods a document wants set aside. */
export interface StockDemandLine {
  productId: string;
  quantity: number;
}

/** Where the document's goods will leave from, as far as the document knows. */
export interface StockDemandPlace {
  warehouseId?: string | null;
  branchId?: string | null;
}

/** What a warehouse could not set aside for the document: it lacked the goods. */
export interface StockShortfallView {
  productId: string;
  productName: string;
  warehouseId: string;
  /** What the document asked to set aside. */
  requested: number;
  /** What the warehouse had free and set aside. */
  setAside: number;
  /** What the warehouse held when asked. */
  onHand: number;
  /** `requested − setAside`: what has to arrive before the promise can be kept. */
  shortfall: number;
}

/** One reservation as another module reads it. */
export interface StockReservationView {
  id: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  quantityOpen: number;
  quantityConsumed: number;
  quantityReleased: number;
  quantityTransferred: number;
  status: StockReservationStatusValue;
  closeReason: string | null;
}

/**
 * Goods set aside for a document that will take them later (audit 2026-11-07, INV-07).
 *
 * Sales knows when a customer commits (a quote accepted), when they withdraw, and what the order
 * becomes; Inventory owns what that does to the warehouses — the reserved quantities and what is
 * left to promise or sell. Every method takes the caller's manager: a quote accepted without its
 * goods set aside, or an invoice made from it that lost them, is the drift this exists to prevent,
 * so the reservation changes in the caller's transaction or not at all. That shared transaction is
 * the bounded, typed form `verify:boundaries` accepts: it crosses this contract, not Inventory's
 * services, and Sales does not import the inventory module to reach it.
 *
 * The goods leaving consume the reservation by themselves: the stock ledger matches a movement
 * with the reservation of the document it carries (`sourceType`, `sourceId`).
 */
export interface StockReservationGateway {
  /**
   * Set the lines aside in the warehouse the document's goods will leave from (the one it names,
   * else its branch's, else the company's default). Lines of services are ignored. Only what the
   * warehouse has free is set aside; what it lacks is returned, never refused and never reserved.
   */
  reserve(
    manager: EntityManager,
    organizationId: string,
    demand: StockDemandRef,
    lines: ReadonlyArray<StockDemandLine>,
    place: StockDemandPlace,
  ): Promise<StockShortfallView[]>;

  /** The document's open reservations pass to the document it became; its own rows close as TRANSFERRED. */
  transfer(
    manager: EntityManager,
    organizationId: string,
    from: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
    to: StockDemandRef,
  ): Promise<void>;

  /** Give back what the document still has set aside, saying why (`rejected`, `discarded`…). */
  release(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
    reason: string,
  ): Promise<void>;

  /**
   * The document was issued and its goods left: whatever it reserved and did not take (a line
   * removed or reduced in the draft, another warehouse) is given back, and it reads as fulfilled.
   */
  settle(manager: EntityManager, organizationId: string, demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>): Promise<void>;

  /** What the document set aside and how it ended. */
  reservationsOf(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemandRef, 'sourceType' | 'sourceId'>,
  ): Promise<StockReservationView[]>;
}

/**
 * Where Inventory registers its side when it starts (`StockReservationsService.onModuleInit`), and
 * what Sales injects: the seam both know and neither owns.
 */
@Injectable()
export class StockReservationRegistry implements StockReservationGateway {
  private gateway: StockReservationGateway | null = null;

  provide(gateway: StockReservationGateway): void {
    this.gateway = gateway;
  }

  available(): boolean {
    return this.gateway !== null;
  }

  reserve(...args: Parameters<StockReservationGateway['reserve']>): ReturnType<StockReservationGateway['reserve']> {
    return this.require().reserve(...args);
  }

  transfer(...args: Parameters<StockReservationGateway['transfer']>): ReturnType<StockReservationGateway['transfer']> {
    return this.require().transfer(...args);
  }

  release(...args: Parameters<StockReservationGateway['release']>): ReturnType<StockReservationGateway['release']> {
    return this.require().release(...args);
  }

  settle(...args: Parameters<StockReservationGateway['settle']>): ReturnType<StockReservationGateway['settle']> {
    return this.require().settle(...args);
  }

  reservationsOf(...args: Parameters<StockReservationGateway['reservationsOf']>): ReturnType<StockReservationGateway['reservationsOf']> {
    return this.require().reservationsOf(...args);
  }

  /** Inventory not loaded is a wiring error, not a quote to accept with nothing set aside. */
  private require(): StockReservationGateway {
    if (!this.gateway) throw new Error('No stock reservation gateway is registered: the inventory module is not loaded.');
    return this.gateway;
  }
}
