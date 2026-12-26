
import { Module } from '@nestjs/common';
import { PriceListsService } from './price-lists.service';
import { PriceListsController } from './price-lists.controller';
import { PriceList } from './entities/price-list.entity';
import { PriceListItem } from './entities/price-list-item.entity';
import { AuthModule } from '../auth/auth.module';
import { PriceResolver } from './price-resolver.service';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [TenantDataModule.forFeature([PriceList, PriceListItem]), AuthModule],
  controllers: [PriceListsController],
  providers: [PriceListsService, PriceResolver],
  exports: [PriceResolver],
})
export class PriceListsModule {}