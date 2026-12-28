import type { DataTransferStatusValue } from '@virtex/shared/types';
import { VxTone } from '../../shared/components/badge';

/** One mapping for both history lists, so a status reads the same on the export and import pages. */
export function transferStatusTone(status: DataTransferStatusValue): VxTone {
  switch (status) {
    case 'COMPLETED':
      return 'ok';
    case 'VALIDATED':
      return 'info';
    case 'PARTIAL':
      return 'warning';
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

/** The catalogue key of a status (`data_transfer.status.completed`…). */
export function transferStatusKey(status: DataTransferStatusValue): string {
  return `data_transfer.status.${status.toLowerCase()}`;
}
