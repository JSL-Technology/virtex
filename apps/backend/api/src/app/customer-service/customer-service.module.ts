import { Module } from '@nestjs/common';
import { CustomerPortalAccount } from './entities/customer-portal-account.entity';
import { CustomerPortalAccountsService } from './customer-portal-accounts.service';
import { Case } from './entities/case.entity';
import { KnowledgeBaseArticle } from './entities/knowledge-base-article.entity';
import { CasesService } from './cases.service';
import { KnowledgeBaseService } from './knowledge-base.service';
import { CasesController } from './cases.controller';
import { CustomerPortalController } from './customer-portal.controller';
import { InvoicesModule } from '../invoices/invoices.module';
import { AuthModule } from '../auth/auth.module';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    TenantDataModule.forFeature([Case, KnowledgeBaseArticle, CustomerPortalAccount]),
    InvoicesModule,
    AuthModule,
  ],
  providers: [CasesService, KnowledgeBaseService, CustomerPortalAccountsService],
  controllers: [CasesController, CustomerPortalController],
})
export class CustomerServiceModule {}