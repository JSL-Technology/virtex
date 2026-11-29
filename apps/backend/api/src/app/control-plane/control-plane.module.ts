import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TenantDirectoryPort } from '../shared/tenancy/ports/tenant-directory.port';
import { ControlPlaneService } from './control-plane.service';
import { ProductCatalogService } from './catalog/product-catalog.service';
import { Cell } from './entities/cell.entity';
import { OrganizationMember } from './entities/organization-member.entity';
import { CatalogProduct } from './entities/catalog-product.entity';
import { ProductEnablement } from './entities/product-enablement.entity';
import { SubscriberOrganization } from './entities/subscriber-organization.entity';
import { Subscription } from './entities/subscription.entity';
import { Tenant } from './entities/tenant.entity';
import { SubscriptionsService } from './subscriptions/subscriptions.service';

/**
 * The control plane (ADR-0005, ADR-0011, ADR-0014): customers, their tenants, the cells that host
 * them, the people who administer each contract, the product catalogue, and what each organization
 * contracts and for which of its companies. In the monolith it is the `control_plane` schema of the
 * same database; when VIRTEX runs in cells, this module is what moves to the global control plane.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Cell, SubscriberOrganization, Tenant, OrganizationMember, CatalogProduct, Subscription, ProductEnablement]),
  ],
  providers: [
    ControlPlaneService,
    ProductCatalogService,
    SubscriptionsService,
    { provide: TenantDirectoryPort, useExisting: ControlPlaneService },
  ],
  exports: [ControlPlaneService, ProductCatalogService, SubscriptionsService, TenantDirectoryPort],
})
export class ControlPlaneModule {}
