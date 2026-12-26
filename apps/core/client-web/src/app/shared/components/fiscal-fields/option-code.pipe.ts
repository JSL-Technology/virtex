import { Pipe, PipeTransform } from '@angular/core';

/**
 * What goes before an option's label: its code, where the authority publishes it and people know the
 * option by it («02 — …»); nothing where the code is the product's own. «MOVABLE_RENTAL — Alquiler
 * de bienes muebles» was an internal name on the screen (QA-24).
 *
 *     {{ option.code | vxOptionCode: field }}{{ option.label }}
 */
@Pipe({ name: 'vxOptionCode', standalone: true })
export class VxOptionCodePipe implements PipeTransform {
  transform(code: string, field: { hideCodes?: boolean | null }): string {
    return field.hideCodes ? '' : `${code} — `;
  }
}
