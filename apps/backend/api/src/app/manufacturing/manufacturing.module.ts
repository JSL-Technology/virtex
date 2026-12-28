
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ManufacturingService } from './manufacturing.service';
import { ManufacturingController } from './manufacturing.controller';
import { ProductionOrder } from './entities/production-order.entity';
import { BillOfMaterial } from './entities/bill-of-material.entity';
import { BillOfMaterialItem } from './entities/bill-of-material-item.entity';
import { WorkCenter } from './entities/work-center.entity';
import { ProductionOrderComponent } from './entities/production-order-component.entity';
import { ProductionReport } from './entities/production-report.entity';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProductionOrder,
      BillOfMaterial,
      BillOfMaterialItem,
      WorkCenter,
      ProductionOrderComponent,
      ProductionReport,
    ]),
    AuthModule,
    // Production moves stock and books it through Inventory's `ProductionStockPort` (INV-20).
    InventoryModule,
  ],
  controllers: [ManufacturingController],
  providers: [ManufacturingService],
  exports: [ManufacturingService]
})
export class ManufacturingModule {}
