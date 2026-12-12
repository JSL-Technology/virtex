import { Check, Column, Entity } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';

/** The purchasing tolerances (ARQ-03, ADR-0038), in basis points (100 = 1 %). */
@Check('CHK_procurement_settings_po_receipt_over_tolerance', '"po_receipt_over_tolerance_bps" BETWEEN 0 AND 5000')
@Check('CHK_procurement_settings_ap_match_price_tolerance', '"ap_match_price_tolerance_bps" BETWEEN 0 AND 5000')
@Entity({ name: 'procurement_settings' })
export class ProcurementSettings extends DomainSettingsEntity {
  /**
   * How far a supplier's unit price may depart from the purchase order before the bill is held
   * (CMP-01). Integer on purpose: a fractional numeric default reads as schema drift.
   */
  @Column({ name: 'ap_match_price_tolerance_bps', type: 'int', default: 200 })
  apMatchPriceToleranceBps!: number;

  /** How far a delivery may exceed the ordered quantity (CMP-15). 0: never. */
  @Column({ name: 'po_receipt_over_tolerance_bps', type: 'int', default: 0 })
  poReceiptOverToleranceBps!: number;
}
