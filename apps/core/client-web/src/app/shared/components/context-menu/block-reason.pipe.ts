import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormatService } from '@virtex/shared/ui-i18n';
import { MenuBlock } from './context-menu.types';

/**
 * Why an action has to wait, in the reader's language.
 *
 * A list of states is joined the way each language joins one («Enviada o Recibida en parte», «Sent or
 * Partially received»), so no screen writes that sentence. Impure for the reason `translate` is: the
 * words change with the language and the reason object does not.
 */
@Pipe({ name: 'vxBlockReason', standalone: true, pure: false })
export class BlockReasonPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);

  transform(block: MenuBlock | null | undefined): string {
    if (!block) return '';
    if ('key' in block) return this.translate.instant(block.key, block.params);
    const names = block.statuses.map((key) => String(this.translate.instant(key)));
    return this.translate.instant('actions.only_in_status', { statuses: this.format.list(names, 'disjunction') });
  }
}
