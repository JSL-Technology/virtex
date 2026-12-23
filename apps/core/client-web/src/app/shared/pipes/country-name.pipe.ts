import { Pipe, PipeTransform, inject } from '@angular/core';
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
