import { Pipe, PipeTransform, inject } from '@angular/core';
import type { Place } from '@virtex/shared/types';
import { CountryNamesService } from '../../core/i18n/countries';

/**
 * A stored country code as people read it: `DO` → «República Dominicana», in the language of the
 * screen. Impure like every pipe whose answer changes with that language.
 */
@Pipe({ name: 'vxCountryName', standalone: true, pure: false })
export class CountryNamePipe implements PipeTransform {
  private readonly names = inject(CountryNamesService);

  transform(code: string | null | undefined): string {
    return this.names.nameOf(code);
  }
}

/** Where something happened: `{ city: 'Madrid', country: 'ES' }` → «Madrid, España». Empty when neither is known. */
@Pipe({ name: 'vxPlace', standalone: true, pure: false })
export class PlacePipe implements PipeTransform {
  private readonly names = inject(CountryNamesService);

  transform(place: Partial<Place>): string {
    return this.names.placeOf(place);
  }
}
