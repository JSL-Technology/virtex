import { Check, Column, Entity } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import type { FiscalEmissionMode } from './fiscal-emission-mode';

/** How the company issues its comprobantes (ARQ-03, ADR-0038). */
@Check('CHK_invoicing_settings_fiscal_emission_mode', `"fiscal_emission_mode" IN ('BOTH', 'ELECTRONIC', 'TRADITIONAL')`)
@Entity({ name: 'invoicing_settings' })
export class InvoicingSettings extends DomainSettingsEntity {
  /**
   * Which comprobantes the company issues where the market has two kinds — in the Dominican
   * Republic, traditional NCF (serie B, from an authorised range, printed) and e-CF (serie E,
   * signed and sent to the DGII). `BOTH` asks nothing of the company: it issues whatever it holds
   * a live range for, electronic first when it can sign; the other two restrict it.
   */
  @Column({ name: 'fiscal_emission_mode', type: 'varchar', length: 16, default: 'BOTH' })
  fiscalEmissionMode!: FiscalEmissionMode;
}
