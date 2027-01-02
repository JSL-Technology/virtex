import { Module } from '@nestjs/common';
import { PushSubscription } from './entities/push-subscription.entity';
import { PushNotificationsController } from './push-notifications.controller';
import { PushNotificationsService } from './push-notifications.service';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [TenantDataModule.forFeature([PushSubscription])],
  controllers: [PushNotificationsController],
  providers: [PushNotificationsService],
  exports: [PushNotificationsService],
})
export class PushNotificationsModule {}
