import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { ChevronDown, LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../../../core/services/auth';
import { ContextMenuService } from '../context-menu/context-menu.service';
import { MenuBlock, MenuItem, MenuLabel } from '../context-menu/context-menu.types';
import { isOffered } from '../context-menu/menu-offer';
import { DOCUMENT_CONTEXT, SAVE_FIRST } from './document-actions';

/**
 * What can be done with a document, in one bar (auditoría V-06).
 *
 *     <vx-action-bar draftActions [actions]="actions()" [busy]="saving()" [unsaved]="form.dirty" />
 *
 * A purchase order goes through nine actions in its life. Each page drew them one by one with a
 * condition on the status and none on the person, so whoever could only read was offered «Aprobar»,
 * and whoever could approve was never told why the button was missing. Here the page declares each
 * action once, as the same `MenuItem` a row's menu uses, and the bar applies the two rules:
 *
 * - without the **permission**, the action is not there: it will never be this person's to do;
 * - when the **state** holds it back, it is in «Más acciones», disabled, with what has to happen first.
 *
 * So the bar shows what is done often and can be done now. The rest is one click away: what is only
 * done now and then, what undoes the document, and what has to wait, with its reason.
 */
@Component({
  selector: 'vx-action-bar',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './action-bar.component.html',
  styleUrls: ['./action-bar.component.scss'],
})
export class ActionBarComponent {
  private readonly auth = inject(AuthService);
  private readonly menu = inject(ContextMenuService);

  readonly actions = input.required<readonly MenuItem[]>();
  /** An action is running: none of the others can start until it is known how it ended. */
  readonly busy = input(false);

  /**
   * The document has changes nobody saved. Every action reloads it from the server, so running one now
   * would throw them away: they all wait until it is saved or closed.
   */
  readonly unsaved = input(false);

  protected readonly MoreIcon = ChevronDown;

  private readonly offered = computed(() =>
    this.actions().filter((action) => isOffered(action, DOCUMENT_CONTEXT, this.auth)),
  );
  /** What can be done now and is done often: a button of its own. */
  protected readonly buttons = computed(() =>
    this.offered().filter((action) => !this.block(action) && !action.occasional),
  );
  private readonly occasional = computed(() =>
    this.offered().filter((action) => !this.block(action) && action.occasional),
  );
  private readonly waiting = computed(() => this.offered().filter((action) => this.block(action)));
  protected readonly hasMore = computed(() => this.occasional().length + this.waiting().length > 0);

  protected label(action: MenuItem): MenuLabel {
    const label = typeof action.label === 'function' ? action.label(DOCUMENT_CONTEXT) : action.label;
    return typeof label === 'string' ? { key: label } : label;
  }

  protected style(action: MenuItem): string {
    if (action.danger) return 'danger-button';
    return action.primary ? 'primary-button' : 'secondary-button';
  }

  protected disabled(action: MenuItem): boolean {
    return this.busy() || !!action.disabled?.(DOCUMENT_CONTEXT);
  }

  protected run(action: MenuItem): void {
    if (!this.disabled(action)) void action.run?.(DOCUMENT_CONTEXT);
  }

  protected showMore(event: MouseEvent): void {
    const occasional = this.occasional().map((action) => ({ ...action, disabled: () => this.disabled(action) }));
    const waiting = this.waiting().map((action) => ({ ...action, blocked: () => this.block(action) }));
    this.menu.open(
      event,
      [
        { id: 'occasional', items: occasional.filter((action) => !action.danger) },
        { id: 'waiting', items: waiting },
        { id: 'danger', items: occasional.filter((action) => action.danger) },
      ],
      { ...DOCUMENT_CONTEXT, event },
    );
  }

  private block(action: MenuItem): MenuBlock | null {
    return this.unsaved() ? SAVE_FIRST : (action.blocked?.(DOCUMENT_CONTEXT) ?? null);
  }
}
