import { toIsoDate, type IsoDate } from '../common/dates';
import type { FixedAsset } from './entities/fixed-asset.entity';

/**
 * The day an asset's carrying amount originates from: its latest revaluation, or its acquisition
 * while it is carried at cost (FINB-16). What its depreciation, its impairments and its disposal
 * consume was measured then — a restatement for inflation restates them from that day (IAS 29.15,
 * 29.18; FIN-AC-04), not from the day each was booked.
 */
export function valuationOrigin(asset: Pick<FixedAsset, 'revaluedOn' | 'acquisitionDate'>): IsoDate {
  return toIsoDate(asset.revaluedOn ?? asset.acquisitionDate);
}
