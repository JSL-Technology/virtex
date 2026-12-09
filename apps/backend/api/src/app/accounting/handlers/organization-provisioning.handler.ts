import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { TenantBookkeepingProvisioner } from '../provisioning/tenant-bookkeeping.provisioner';
import { Organization } from '../../organizations/entities/organization.entity';
import { knownMarket } from '../../markets';
import { ORGANIZATION_CREATED, type OrganizationCreatedEvent } from '../../organizations/events/organization-created.event';

/**
 * Initialises bookkeeping for a newly created organization.
 *
 * ## Why this is a handler and not a direct call from invoices
 *
 * `InvoicesService` used to inject `TenantBookkeepingProvisioner` and call `invoicingGaps()`
 * on every invoice creation — checking whether the org's chart of accounts was configured.
 * That combined two unrelated responsibilities: issuing a document and verifying that the
 * accounting was set up correctly.
 *
 * The validation (`invoicingGaps`) is a legitimate pre-issuance check and stays in
 * `InvoicesService`. The *initialization* of bookkeeping now lives here, triggered once when
 * the organization is created, not on every invoice.
 *
 * ## And inside the signup's transaction
 *
 * A signup and a subsidiary are provisioned in their own transaction, through the
 * `FISCAL_PACKAGE` phase of `contracts/tenant-provisioning` (`BookkeepingProvisioning`). This
 * handler covers every other company `OrganizationsService.create` makes; the provisioner is
 * idempotent, so a company reached by both is provisioned once.
 */
@Injectable()
export class OrganizationProvisioningHandler {
  private readonly logger = new Logger(OrganizationProvisioningHandler.name);

  constructor(
    private readonly bookkeeping: TenantBookkeepingProvisioner,
    private readonly dataSource: DataSource,
  ) {}

  @OnEvent(ORGANIZATION_CREATED)
  async onOrganizationCreated(event: OrganizationCreatedEvent): Promise<void> {
    try {
      // Con contexto de la empresa RECIÉN creada. Este manejador corre después del commit, fuera
      // de la petición y fuera de toda transacción, así que no hay inquilino que heredar: bajo las
      // políticas de aislamiento, escribir el catálogo de cuentas aquí se rechazaba entero. Y el
      // `catch` de abajo lo habría convertido en una línea de registro y un inquilino sin libros,
      // que es exactamente el fallo que `verify:provisioning` existe para impedir.
      await runAsTenantJob(this.dataSource, event.organizationId, async () => {
        await this.dataSource.transaction(async (manager) => {
          const org = await manager.findOneBy(Organization, { id: event.organizationId });
          if (!org) return;
          const baseCurrency = knownMarket(event.country)?.profile.currency ?? 'USD';
          await this.bookkeeping.provision(org, baseCurrency, manager);
        });
      });
      this.logger.log(`Contabilidad provisionada para la organización ${event.organizationId}.`);
    } catch (error) {
      // Se registra y no se relanza porque el commit ya ocurrió: la empresa existe, y tumbar
      // este manejador no la desharía. Pero un inquilino sin catálogo de cuentas no puede llevar
      // libros, así que el mensaje nombra el remedio en vez de dejar un error suelto.
      this.logger.error(
        `Error al provisionar contabilidad para ${event.organizationId}: ` +
          `${(error as Error).message}. La empresa existe SIN catálogo de cuentas y no puede ` +
          'registrar asientos; hay que reprovisionarla desde Configuración.',
        (error as Error).stack,
      );
    }
  }
}
