import { Directive } from '@angular/core';
import { injectScreenAccess } from '../../core/modules/screen-access';

/**
 * A control that only serves whoever may change the screen: «Añadir línea», «Quitar», «Subir foto».
 *
 *     <button appEditOnly type="button" (click)="addLine()">…</button>
 *
 * The frame already locks the fields and withdraws «Guardar» (`vx-draft-shell`); this is for the
 * buttons inside the document. It names no permission: the screen declared it once, in its manifest.
 */
@Directive({
  selector: '[appEditOnly]',
  standalone: true,
  host: { '[hidden]': '!access.canEdit()' },
})
export class EditOnlyDirective {
  protected readonly access = injectScreenAccess();
}

/**
 * A group of fields that are not part of the page's form: a table of packagings, the fiscal codes.
 *
 *     <fieldset appEditLock> … </fieldset>
 *
 * The frame locks the form it is given, and a control bound by hand is not in it. The browser disables
 * everything native inside a disabled `fieldset`, so nothing in the group has to know.
 */
@Directive({
  selector: 'fieldset[appEditLock]',
  standalone: true,
  host: { '[disabled]': '!access.canEdit()' },
})
export class EditLockDirective {
  protected readonly access = injectScreenAccess();
}
