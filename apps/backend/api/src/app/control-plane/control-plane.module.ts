import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TenantDirectoryPort } from '../shared/tenancy/ports/tenant-directory.port';
import { ControlPlaneService } from './control-plane.service';
import { Cell } from './entities/cell.entity';
import { OrganizationMember } from './entities/organization-member.entity';
import { SubscriberOrganization } from './entities/subscriber-organization.entity';
import { Tenant } from './entities/tenant.entity';

/**
 * The control plane (ADR-0005, ADR-0011): customers, their tenants, the cells that host them and
 * the people who administer each contract. In the monolith it is the `control_plane` schema of the
 * same database; when VIRTEX runs in cells, this module is what moves to the global control plane.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Cell, SubscriberOrganization, Tenant, OrganizationMember])],
  providers: [ControlPlaneService, { provide: TenantDirectoryPort, useExisting: ControlPlaneService }],
  exports: [ControlPlaneService, TenantDirectoryPort],
})
export class ControlPlaneModule {}
