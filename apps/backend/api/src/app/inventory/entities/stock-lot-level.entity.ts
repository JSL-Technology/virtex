import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Product } from './product.entity';
import { StockLot } from './stock-lot.entity';
import { Warehouse } from '../../supply-chain/entities/warehouse.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * How much of one lot one warehouse holds (V4).
 *
 * The lots of a product in a warehouse add up to its `stock_levels.quantity_on_hand`; both are
 * written by `StockLedgerService.move` in the same locked step, never apart. They add up to more only
 * after goods left that no lot accounts for (`StockMove.alreadyLeft`), until a count. A balance cannot go
 * below zero (a CHECK says so): the ledger refuses the movement first, naming the lot.
 */
@Entity({ name: 'stock_lot_levels' })
@Index('UQ_stock_lot_levels_lot_warehouse', ['lotId', 'warehouseId'], { unique: true })
@Index('IDX_stock_lot_levels_product_warehouse', ['organizationId', 'productId', 'warehouseId'])
@Check('CHK_stock_lot_levels_quantity', '"quantity_on_hand" >= 0')
export class StockLotLevel {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_stock_lot_levels_organization')
  organization?: TenantRef;

  @ManyToOne(() => StockLot, (lot) => lot.levels, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lot_id', foreignKeyConstraintName: 'FK_stock_lot_levels_lot' })
  lot?: StockLot;

  @Column({ name: 'lot_id', type: 'uuid' })
  lotId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_stock_lot_levels_product' })
  product?: Product;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  // A warehouse that holds stock cannot be deleted; it is deactivated once emptied.
  @ManyToOne(() => Warehouse, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'warehouse_id', foreignKeyConstraintName: 'FK_stock_lot_levels_warehouse' })
  warehouse?: Warehouse;

  @Column({ name: 'warehouse_id', type: 'uuid' })
  warehouseId: string;

  @Column({
    name: 'quantity_on_hand',
    type: 'decimal',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  quantityOnHand: number;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
