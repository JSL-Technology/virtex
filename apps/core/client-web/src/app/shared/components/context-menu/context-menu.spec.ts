import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ListSelectionService } from './list-selection.service';
import { ContextMenuService } from './context-menu.service';
import { ContextMenuComponent } from './context-menu.component';
import { TableMenuDirective } from './table-menu.directive';
import { RowMenuDirective } from './row-menu.directive';
import { ListMenuConfig, MenuContext } from './context-menu.types';
import { AuthService } from '../../../core/services/auth';

interface Row {
  id: string;
  name: string;
}

describe('ListSelectionService', () => {
  const rows: Row[] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }];
  let svc: ListSelectionService<Row>;

  beforeEach(() => {
    svc = new ListSelectionService<Row>();
    svc.setItems(rows, (r) => r.id);
  });

  it('toggles one id', () => {
    svc.toggle('b');
    expect(svc.isSelected('b')).toBe(true);
    expect(svc.count()).toBe(1);
  });

  it('selects a range from the last anchor', () => {
    svc.toggle('a');
    svc.selectRange('c');
    expect(svc.selected().map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('select-all toggles every row and back', () => {
    svc.toggleAll();
    expect(svc.count()).toBe(4);
    svc.toggleAll();
    expect(svc.count()).toBe(0);
  });

  it('drops selection that no longer exists after re-listing', () => {
    svc.toggle('d');
    svc.setItems([{ id: 'a', name: 'A' }], (r) => r.id);
    expect(svc.count()).toBe(0);
  });
});

describe('ContextMenuService', () => {
  const section = { id: 's', items: [{ id: 'i', label: 'x' }] };
  const ctx: MenuContext = { kind: 'row', selection: [], event: new MouseEvent('contextmenu') };

  it('does nothing when no host is registered', () => {
    const svc = new ContextMenuService();
    expect(() => svc.open(new MouseEvent('contextmenu'), [section], ctx)).not.toThrow();
  });

  it('does nothing when there are no sections', () => {
    const svc = new ContextMenuService();
    const calls: unknown[] = [];
    svc.registerHost({ openAt: () => calls.push(true), close: () => undefined });
    svc.open(new MouseEvent('contextmenu'), [], ctx);
    expect(calls).toHaveLength(0);
  });

  it('opens at the pointer coordinates and stores the request', () => {
    const svc = new ContextMenuService();
    const calls: Array<{ x: number; y: number }> = [];
    svc.registerHost({ openAt: (x, y) => calls.push({ x, y }), close: () => undefined });
    svc.open(new MouseEvent('contextmenu', { clientX: 42, clientY: 7 }), [section], ctx);
    expect(calls).toEqual([{ x: 42, y: 7 }]);
    expect(svc.sections()).toHaveLength(1);
    expect(svc.context()?.kind).toBe('row');
  });

  it('hands the triggering event to the host so CDK can skip the trailing auxclick', () => {
    const svc = new ContextMenuService();
    const events: Array<Event | undefined> = [];
    svc.registerHost({ openAt: (_x, _y, event) => events.push(event), close: () => undefined });
    const trigger = new MouseEvent('contextmenu', { clientX: 1, clientY: 2 });
    svc.open(trigger, [section], ctx);
    expect(events).toEqual([trigger]);
  });
});

@Component({
  standalone: true,
  imports: [TableMenuDirective, RowMenuDirective],
  template: `
    <table [appTableMenu]="menu">
      <tbody>
        <tr [appRowMenu]="row"><td>x</td></tr>
      </tbody>
    </table>
  `,
})
class Host {
  row: Row = { id: 'p1', name: 'Prod' };
  menu: ListMenuConfig<Row> = {
    resource: 'rows',
    table: [{ id: 't', items: [{ id: 'new', label: 'new' }] }],
    row: () => [{ id: 'r', items: [{ id: 'edit', label: 'edit', run: () => undefined }] }],
  };
}

describe('appRowMenu / appTableMenu', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [Host] });
    const service = TestBed.inject(ContextMenuService);
    const seen: Array<MenuContext | null> = [];
    service.registerHost({ openAt: () => seen.push(service.context()), close: () => undefined });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    return { fixture, service, seen };
  }

  it('opens a row menu with the row entity and both row+table sections', () => {
    const { fixture, service } = setup();
    const tr = fixture.nativeElement.querySelector('tr') as HTMLElement;
    tr.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 6 }));

    expect(service.context()?.kind).toBe('row');
    expect((service.context()?.entity as Row).id).toBe('p1');
    // row section + inherited table section
    expect(service.sections().map((s) => s.id)).toEqual(['r', 't']);
  });

  /** Whoever could only read the users was given a ⋮ on each row that opened an empty box (V-06). */
  it('knows whether a row has anything to offer to this person, before anyone clicks', () => {
    TestBed.overrideProvider(AuthService, { useValue: { hasPermissions: (asked: string[]) => !asked.includes('users:edit') } });
    const { fixture } = setup();
    const row = fixture.debugElement.query((el) => el.name === 'tr').injector.get(RowMenuDirective);
    expect(row.offers()).toBe(true);

    fixture.componentInstance.menu = { resource: 'users', row: () => [{ id: 'r', items: [{ id: 'edit', label: 'edit', permission: 'users:edit' }] }, { id: 'list', items: [{ id: 'refresh', label: 'refresh' }] }] };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    // «Refrescar» is the list's, not the row's: it does not justify a button on every row.
    expect(row.offers()).toBe(false);
  });

  it('opens a table menu (not a row menu) when the click is outside any row', () => {
    const { fixture, service } = setup();
    const table = fixture.nativeElement.querySelector('table') as HTMLElement;
    table.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 }));

    expect(service.context()?.kind).toBe('table');
    expect(service.sections().map((s) => s.id)).toEqual(['t']);
  });
});

@Component({ standalone: true, imports: [ContextMenuComponent], template: `<vx-context-menu />` })
class HostApp {}

describe('ContextMenuComponent (overlay rendering)', () => {
  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((el) => el.remove());
  });

  // Catches the cdk-menu-stack regression: rendering items through ngTemplateOutlet broke the
  // injector chain so every cdkMenuItem threw NG0201 and the overlay never painted. Rendering the
  // real panel through the overlay is the only thing that exercises that wiring.
  it('paints the menu items in the overlay and runs the clicked one', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => true } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();

    const service = TestBed.inject(ContextMenuService);
    const ran: string[] = [];
    const event = new MouseEvent('contextmenu', { clientX: 10, clientY: 10 });
    const ctx: MenuContext = { kind: 'row', selection: [], event };
    service.open(event, [{ id: 's', items: [
      { id: 'a', label: 'Alpha', run: () => { ran.push('a'); } },
      { id: 'b', label: 'Beta', run: () => { ran.push('b'); } },
    ] }], ctx);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();

    const items = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container .vx-ctx-trigger'));
    expect(items).toHaveLength(2);

    items[0].click();
    expect(ran).toEqual(['a']);
  });

  it('hides an item the user lacks permission for', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: (perms: string[]) => !perms.includes('users:edit') } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();

    const service = TestBed.inject(ContextMenuService);
    const event = new MouseEvent('contextmenu', { clientX: 10, clientY: 10 });
    service.open(event, [{ id: 's', items: [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta', permission: 'users:edit' },
    ] }], { kind: 'row', selection: [], event });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();

    const items = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container .vx-ctx-trigger'));
    expect(items).toHaveLength(1);
  });

  it('does not open an empty box when the person may do none of it', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => false } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();
    const event = new MouseEvent('contextmenu', { clientX: 10, clientY: 10 });
    TestBed.inject(ContextMenuService).open(event, [{ id: 's', items: [{ id: 'a', label: 'Alpha', permission: 'users:edit' }] }], { kind: 'row', selection: [], event });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(document.querySelector('.cdk-overlay-container .vx-ctx-panel')).toBeNull();
  });

  it('an action the state holds back is painted disabled, with its reason', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => true } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();
    const event = new MouseEvent('contextmenu', { clientX: 10, clientY: 10 });
    const run = jest.fn();
    TestBed.inject(ContextMenuService).open(event, [{ id: 's', items: [{ id: 'bill', label: 'Bill', run, blocked: () => ({ key: 'nothing.to.bill' }) }] }], { kind: 'document', selection: [], event });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const item = document.querySelector<HTMLButtonElement>('.cdk-overlay-container .vx-ctx-trigger')!;
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('nothing.to.bill');
    item.click();
    expect(run).not.toHaveBeenCalled();
  });

  // QA R3-B08: opened during the right-click, the overlay saw that same event reach the page and
  // closed itself before it painted. It must still be open once the event is over.
  it('stays open after the right-click that opened it has reached the page', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => true } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();
    const service = TestBed.inject(ContextMenuService);
    const target = document.createElement('div');
    document.body.appendChild(target);
    target.addEventListener('contextmenu', (event) =>
      service.open(event, [{ id: 's', items: [{ id: 'a', label: 'Alpha' }] }], { kind: 'row', selection: [], event }),
    );
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(document.querySelectorAll('.cdk-overlay-container .vx-ctx-trigger')).toHaveLength(1);
    target.remove();
  });

  // QA R3-B08: releasing the right button fires a trailing `auxclick`, which the overlay's
  // outside-click dispatcher catches in the capture phase on <body>. CDK drops that first auxclick
  // only when the opening event reaches it; opened without it, the menu closed the instant it
  // painted. The menu must survive the `auxclick` of the very gesture that opened it.
  it('survives the trailing auxclick of the right-click that opened it', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => true } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();
    const service = TestBed.inject(ContextMenuService);
    const target = document.createElement('div');
    document.body.appendChild(target);
    target.addEventListener('contextmenu', (event) =>
      service.open(event, [{ id: 's', items: [{ id: 'a', label: 'Alpha' }] }], { kind: 'row', selection: [], event }),
    );
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(document.querySelectorAll('.cdk-overlay-container .vx-ctx-trigger')).toHaveLength(1);

    target.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(document.querySelectorAll('.cdk-overlay-container .vx-ctx-trigger')).toHaveLength(1);
    target.remove();
  });

  // QA R3-B08: every table row has a menu, from what the row offers, with no declaration.
  it('gives a plain table row its own controls as a menu, and leaves a declared menu alone', async () => {
    TestBed.configureTestingModule({
      imports: [HostApp],
      providers: [{ provide: AuthService, useValue: { hasPermissions: () => true } }],
    });
    const fixture = TestBed.createComponent(HostApp);
    fixture.detectChanges();
    const host = document.createElement('div');
    host.innerHTML = '<table><tbody><tr><td>Almacén central</td><td><button type="button">Desactivar</button></td></tr></tbody></table>';
    document.body.appendChild(host);
    const cell = host.querySelector('td') as HTMLElement;

    cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const labels = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container .vx-ctx-trigger')).map((el) => el.textContent?.trim());
    expect(labels).toEqual(['Desactivar']);

    // A list that answered first (it called preventDefault) is not overridden.
    TestBed.inject(ContextMenuService).close();
    const handled = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    handled.preventDefault();
    const spy = jest.spyOn(TestBed.inject(ContextMenuService), 'open');
    cell.dispatchEvent(handled);
    expect(spy).not.toHaveBeenCalled();
    host.remove();
  });
});
