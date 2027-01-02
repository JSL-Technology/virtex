import { Module } from '@nestjs/common';
import { TenantDirectoryPort } from '../shared/tenancy/ports/tenant-directory.port';
import { ControlPlaneService } from './control-plane.service';
import { ProductCatalogService } from './catalog/product-catalog.service';
import { CatalogController } from './catalog/catalog.controller';
import { Cell } from './entities/cell.entity';
import { OrganizationMember } from './entities/organization-member.entity';
import { CatalogProduct } from './entities/catalog-product.entity';
import { ProductEnablement } from './entities/product-enablement.entity';
import { SubscriberOrganization } from './entities/subscriber-organization.entity';
import { Subscription } from './entities/subscription.entity';
import { Tenant } from './entities/tenant.entity';
import { OrganizationSubscriptionHistory } from '../organizations/entities/organization-subscription-history.entity';
import { SubscriptionsService } from './subscriptions/subscriptions.service';
import { ProductEntitlementsReader } from './subscriptions/product-entitlements.reader';
import { CompanyPlacementReader } from './placement/company-placement.reader';
import { CompanyPlacementGuard } from './placement/company-placement.guard';
import { CompanyAccessSessionContributor } from './session/company-access.session-contributor';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * The control plane (ADR-0005, ADR-0011, ADR-0014): customers, their tenants, the cells that host
 * them, the people who administer each contract, the product catalogue, and what each organization
 * contracts and for which of its companies, and whether each company can be served here. In the monolith it is the `control_plane` schema of the
 * same database; when VIRTEX runs in cells, this module is what moves to the global control plane.
 */
@Module({
  imports: [
    // The history of a company's subscription is written by `SubscriptionsService`, here, and
    // nowhere else (`verify:subscription-writes`): the module that writes it registers it.
    TenantDataModule.forFeature([
      Cell,
      SubscriberOrganization,
      Tenant,
      OrganizationMember,
      CatalogProduct,
      Subscription,
      ProductEnablement,
      OrganizationSubscriptionHistory,
    ]),
  ],
  controllers: [CatalogController],
  providers: [
    ControlPlaneService,
    ProductCatalogService,
    SubscriptionsService,
    ProductEntitlementsReader,
    CompanyPlacementReader,
    CompanyPlacementGuard,
    // What each company works under and whether it can be served, told to the session (ARQ-07).
    CompanyAccessSessionContributor,
    { provide: TenantDirectoryPort, useExisting: ControlPlaneService },
  ],
  exports: [
    ControlPlaneService,
    ProductCatalogService,
    SubscriptionsService,
    ProductEntitlementsReader,
    CompanyPlacementReader,
    CompanyPlacementGuard,
    TenantDirectoryPort,
  ],
})
export class ControlPlaneModule {}
