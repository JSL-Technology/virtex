import { ProductChoicesService } from './product-choices.service';
import { ProductsDuplicatesSource } from './products-duplicates.source';
import { InventoryCopilotTools } from './inventory.copilot-tools';

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryService } from './inventory.service';
import { ProductsDataTransferProvider } from './products-data-transfer.provider';
import { InventoryController } from './inventory.controller';
import { ProductsPublicController } from './public-api/products.public.controller';
import { StockController } from './stock.controller';
import { StockQueriesService } from './stock-queries.service';
import { InventoryAdjustmentsService } from './inventory-adjustments.service';
import { StockTransfersService } from './stock-transfers.service';
import { InventoryAdjustment, InventoryAdjustmentLine } from './entities/inventory-adjustment.entity';
import { StockTransfer, StockTransferLine } from './entities/stock-transfer.entity';
import { Warehouse } from '../supply-chain/entities/warehouse.entity';
import { Product } from './entities/product.entity';
import { ProductCategory } from './entities/product-category.entity';
import { Location } from '../supply-chain/entities/location.entity';
import { StockLevel } from '../supply-chain/entities/stock-level.entity';
import { StockMovement } from '../supply-chain/entities/stock-movement.entity';
import { ProductCategoriesController } from './product-categories.controller';
import { ProductCategoriesService } from './product-categories.service';
import { AuthModule } from '../auth/auth.module';
import { InventoryPostingService } from './inventory-posting.service';
import { StockLedgerService } from './stock-ledger.service';
import { JournalEntriesModule } from '../journal-entries/journal-entries.module';
import { ProductionStockPort } from './contracts/production-stock.contract';
import { ProductionStockService } from './production-stock.service';
import { GoodsReceiptPort } from './contracts/goods-receipt.contract';
import { ProductImage } from './entities/product-image.entity';
import { ProductPriceHistory } from './entities/product-price-history.entity';
import { ProductImagesService } from './product-images.service';
import { ProductPicturesPort } from './contracts/product-pictures.contract';
import { ProductCatalogPort } from './contracts/product-catalog.contract';
import { ProductsSearchSource } from './products-search.source';
import { StockReservation } from './entities/stock-reservation.entity';
import { StockReservationsService } from './stock-reservations.service';
import { ProductUnitConversion } from './entities/product-unit-conversion.entity';
import { UnitConversionService } from './unit-conversion.service';
import { UnitConversionPort } from './contracts/unit-conversion.contract';
import { StockLot } from './entities/stock-lot.entity';
import { StockLotLevel } from './entities/stock-lot-level.entity';
import { StockLotEvent } from './entities/stock-lot-event.entity';
import { StockLotsService } from './stock-lots.service';
import { StockLotsController } from './stock-lots.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      ProductCategory,
      ProductImage,
      ProductPriceHistory,
      ProductUnitConversion,
      Location,
      StockLevel,
      StockMovement,
      StockReservation,
      StockLot,
      StockLotLevel,
      StockLotEvent,
      Warehouse,
      InventoryAdjustment,
      InventoryAdjustmentLine,
      StockTransfer,
      StockTransferLine,
    ]),
    AuthModule,
    JournalEntriesModule,
  ],
  // The stock controller first: its literal paths must win over the catalogue's `inventory/:id`.
  controllers: [StockLotsController, StockController, InventoryController, ProductsPublicController, ProductCategoriesController],
  providers: [
    // Makes this module searchable without the search knowing it (contracts/search).
    ProductsSearchSource,ProductsDuplicatesSource, InventoryCopilotTools, 
    InventoryService,
    ProductsDataTransferProvider,
    InventoryPostingService,
    StockLedgerService,
    StockQueriesService,
    ProductChoicesService,
    InventoryAdjustmentsService,
    StockTransfersService,
    ProductCategoriesService,
    // Purchasing brings goods into stock through the port, not through the service.
    { provide: GoodsReceiptPort, useExisting: InventoryService },
    // Manufacturing turns components into a finished good through the port (INV-20).
    ProductionStockService,
    { provide: ProductionStockPort, useExisting: ProductionStockService },
    // Sales sets goods aside for an accepted quote and the invoice it becomes (INV-07).
    StockReservationsService,
    // Lots, serials and expiry: list, trace, hold and recall (V4).
    StockLotsService,
    // Units that convert: documents of other modules resolve their lines through the port (INV-14).
    UnitConversionService,
    { provide: UnitConversionPort, useExisting: UnitConversionService },
    ProductImagesService,
    // Photo-assisted entry asks the catalogue through the port, not through the service.
    { provide: ProductCatalogPort, useExisting: ProductImagesService },
    // What a product shows as its picture: the till and every product read ask the same place.
    { provide: ProductPicturesPort, useExisting: ProductImagesService },
  ],
  exports: [InventoryService, ProductCategoriesService, GoodsReceiptPort, ProductionStockPort, StockLedgerService, ProductCatalogPort, ProductPicturesPort, UnitConversionPort],
})
export class InventoryModule {}
