import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { authServiceMock } from '../../../../testing/service-mocks';
import { ContextMenuService, MenuContext, MenuItem } from '../context-menu';
import { ActionBarComponent } from './action-bar.component';
import { injectDocumentActions, rowSections } from './document-actions';

const ran: string[] = [];
const action = (id: string, over: Partial<MenuItem> = {}): MenuItem => ({ id, label: id, run: () => void ran.push(id), ...over });
const waits = () => ({ statuses: ['purchasing.orders.status_label.SENT'] });

@Component({
  standalone: true,
  imports: [ActionBarComponent],
  template: `<vx-action-bar [actions]="actions()" [busy]="busy()" [unsaved]="unsaved()" />`,
})
class Host {
  readonly actions = signal<MenuItem[]>([]);
  readonly busy = signal(false);
  readonly unsaved = signal(false);
  readonly runById = injectDocumentActions(this.actions, this.unsaved);
}

/**
 * The two rules of a document's actions (auditoría V-06): without the permission the action is not
 * there; when the state holds it back it is there, disabled, with what has to happen first.
 */
describe('ActionBarComponent', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let menu: ContextMenuService;
  const notifications = { showWarning: jest.fn() };

  const setup = (actions: MenuItem[], held: string[] = ['*']) => {
    ran.length = 0;
    notifications.showWarning.mockClear();
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: held }) },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    menu = TestBed.inject(ContextMenuService);
    menu.registerHost({ openAt: () => undefined, close: () => undefined });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    host.actions.set(actions);
    fixture.detectChanges();
  };
  const button = (id: string) => fixture.nativeElement.querySelector(`[data-action="${id}"]`) as HTMLButtonElement | null;
  const shown = () => [...fixture.nativeElement.querySelectorAll('button')].map((b: HTMLElement) => b.dataset['action']);
  /** «Más acciones», as sections of ids; the empty ones are dropped by the menu itself. */
  const more = () => {
    button('more')!.click();
    return Object.fromEntries(menu.sections().filter((s) => s.items.length).map((s) => [s.id, s.items]));
  };

  it('without the permission, the action is nowhere: neither a button nor in «Más acciones»', () => {
    setup([action('submit', { permission: 'procurement:manage' }), action('approve', { permission: 'procurement:approve', blocked: waits })], ['procurement:view']);
    expect(shown()).toEqual([]);
  });

  it('what the state holds back waits in «Más acciones», with its reason', () => {
    setup([action('submit', { primary: true }), action('receive', { blocked: waits })]);
    expect(shown()).toEqual(['submit', 'more']);

    const { waiting } = more();
    expect(waiting.map((item) => item.id)).toEqual(['receive']);
    expect(waiting[0].blocked?.({} as MenuContext)).toEqual(waits());
  });

  it('what is done now and then does not take a button, and what undoes the document goes last', () => {
    setup([action('print'), action('duplicate', { occasional: true }), action('void', { occasional: true, danger: true })]);
    expect(shown()).toEqual(['print', 'more']);
    expect(Object.keys(more())).toEqual(['occasional', 'danger']);
  });

  it('an action with nothing left to offer in «Más acciones» does not draw the button', () => {
    setup([action('submit')]);
    expect(button('more')).toBeNull();
  });

  it('while one runs, no other can start', () => {
    setup([action('submit'), action('duplicate', { occasional: true })]);
    host.busy.set(true);
    fixture.detectChanges();
    button('submit')!.click();
    expect(button('submit')!.disabled).toBe(true);
    expect(more()['occasional'][0].disabled?.({} as MenuContext)).toBe(true);
    expect(ran).toEqual([]);
  });

  /** Every action reloads the document from the server: running one threw away what was typed. */
  it('with unsaved changes every action waits, and says to save first', () => {
    setup([action('submit', { primary: true })]);
    host.unsaved.set(true);
    fixture.detectChanges();
    expect(button('submit')).toBeNull();
    expect(more()['waiting'][0].blocked?.({} as MenuContext)).toEqual({ key: 'actions.save_first' });
  });

  describe('asked from a list', () => {
    it('runs what can be done now', () => {
      setup([action('submit')]);
      host.runById('submit');
      expect(ran).toEqual(['submit']);
    });

    it('says why when it has to wait, instead of doing nothing in silence', () => {
      setup([action('bill', { blocked: () => ({ key: 'purchasing.orders.form.nothing_to_bill' }) }), action('receive', { blocked: waits })]);
      host.runById('bill');
      host.runById('receive');
      expect(ran).toEqual([]);
      expect(notifications.showWarning.mock.calls.map(([key]) => key)).toEqual([
        'purchasing.orders.form.nothing_to_bill',
        'actions.not_in_this_status',
      ]);
    });

    it('does nothing for whoever may not, nor with unsaved changes', () => {
      setup([action('approve', { permission: 'procurement:approve' }), action('submit')], ['procurement:manage']);
      host.runById('approve');
      host.unsaved.set(true);
      host.runById('submit');
      expect(ran).toEqual([]);
      expect(notifications.showWarning).toHaveBeenCalledWith('actions.save_first', undefined);
    });
  });

  it('a row offers what can be done now, and what undoes it apart', () => {
    const sections = rowSections([action('submit'), action('receive', { blocked: waits }), action('cancel', { danger: true })]);
    expect(sections.map((s) => s.items.map((i) => i.id))).toEqual([['submit'], ['cancel']]);
  });
});
