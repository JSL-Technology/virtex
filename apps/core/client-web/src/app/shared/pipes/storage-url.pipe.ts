import { Pipe, PipeTransform } from '@angular/core';
import { storageUrl } from '../utils/storage-url';

/**
 * Renders a stored file URL (avatar, logo) so the browser loads it from the API origin.
 *
 * See `storageUrl` for why a bare `/uploads/…` path does not load on its own. Pure, so it only
 * recomputes when the bound value changes.
 */
@Pipe({ name: 'vxStorageUrl', standalone: true })
export class StorageUrlPipe implements PipeTransform {
  transform(value: string | ArrayBuffer | null | undefined): string | null {
    return storageUrl(value);
  }
}
