import { TillSales } from './contracts/till-sales.source';
import { PosStockDocuments } from './pos.stock-documents';
import { PosRejectionService } from './pos-rejection.service';
import { EinvoicingModule } from '../einvoicing/einvoicing.module';
import { PriceListsModule } from '../price-lists/price-lists.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PosShift } from './entities/pos-shift.entity';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn } from './entities/pos-sale-return.entity';
import { PosReturnsService } from './pos-returns.service';
import { GoodsOfSaleService } from '../sales/services/goods-of-sale.service';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';
import { InventoryModule } from '../inventory/inventory.module';
import { AuthModule } from '../auth/auth.module';
import { PosSalesDataTransferProvider } from './pos-data-transfer.provider';
import { PosPostingService } from './pos-posting.service';
import { FiscalNumberingModule } from '../invoices/adapters/fiscal-numbering.module';
import { PosIssuedFiscalNumbers } from './issued-fiscal-numbers.source';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { PosDrawerOpening } from './entities/pos-drawer-opening.entity';
import { PosScaleLabelFormat } from './entities/pos-scale-label-format.entity';
import { PosShiftCashCount } from './entities/pos-shift-cash-count.entity';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';
import { PosOfflinePolicy } from './entities/pos-offline-policy.entity';
import { PosSigningDevice } from './entities/pos-signing-device.entity';
import { PosSigningLease } from './entities/pos-signing-lease.entity';
import { PosOfflinePolicyService } from './pos-offline-policy.service';
import { PosSigningDevicesService } from './pos-signing-devices.service';
import { PosOfflineSigningController } from './pos-offline-signing.controller';
import { PosOfflineDocumentsService } from './pos-offline-documents.service';

/**
 * Point of sale, consolidated from special-enigma's POS domain. Reuses InventoryModule for
 * row-locked, tenant-scoped stock movement rather than reimplementing it.
 */
@Module({
  // The numbering engine: a till sale draws the receipt its market hands consumers (QA R3-C02). It
  // posts through the global ledger-posting contract, so accounting is not imported here.
  imports: [TypeOrmModule.forFeature([PosShift, PosSale, PosSaleReturn, PosOfflineNumber, PosOfflinePolicy, PosSigningDevice, PosSigningLease, PosShiftCashCount, PosScaleLabelFormat, PosDrawerOpening]), InventoryModule, AuthModule, FiscalNumberingModule, PriceListsModule, EinvoicingModule],
  controllers: [PosController, PosOfflineSigningController],
  // The sales history's export (QA A-13).
  // The receipts already drawn, for the ranges registered after them.
  providers: [
    // What it sold, for every figure that adds up sales (contracts/sales).
    TillSales,
    // Who its stock documents were with, for the lot trace (V4).
    PosStockDocuments, PosService, PosReturnsService, GoodsOfSaleService, PosSalesDataTransferProvider, PosPostingService, PosIssuedFiscalNumbers, PosOfflineNumbersService, PosOfflinePolicyService, PosSigningDevicesService, PosOfflineDocumentsService, PosRejectionService],
  exports: [PosService],
})
export class PosModule {}
