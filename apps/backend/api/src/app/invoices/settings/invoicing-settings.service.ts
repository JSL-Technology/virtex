import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { enumField } from '../../contracts/settings/settings-field-rules';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { InvoicingSettings } from './invoicing-settings.entity';
import { FISCAL_EMISSION_MODES } from './fiscal-emission-mode';

/** How the company issues its comprobantes, owned by invoicing (ARQ-03, ADR-0038). */
@Injectable()
export class InvoicingSettingsService extends DomainSettingsProvider<InvoicingSettings> {
  constructor(dataSource: DataSource, registry: DomainSettingsRegistry) {
    super(dataSource, registry, {
      owner: 'invoices',
      entity: InvoicingSettings,
      fields: { fiscalEmissionMode: enumField(FISCAL_EMISSION_MODES) },
    });
  }
}
