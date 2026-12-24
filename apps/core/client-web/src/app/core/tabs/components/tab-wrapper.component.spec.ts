import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, OnInit, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFailuresInterceptor } from '../../http/reads/read-failures.interceptor';
import { WindowReadsService } from '../../http/reads/window-reads.service';
import { DialogService } from '../../services/dialog.service';
import { TAB_CONTEXT } from '../tab-context';
import { TabRegistryService } from '../tab-registry.service';
import { TabStateService } from '../tab-state.service';
import { TabModel, TabType } from '../tab.model';
import { TabWrapperComponent } from './tab-wrapper.component';

/** Asks for its own list when it opens and keeps the failure to itself. */
@Component({ standalone: true, template: `<p class="page">{{ tab.route }}</p>` })
class QuietPage implements OnInit {
  static opened = 0;
  readonly tab = inject(TAB_CONTEXT);
  private readonly http = inject(HttpClient);
  ngOnInit(): void {
    QuietPage.opened++;
    this.http.get(`https://api.example.test/api/v1${this.tab.route}`).subscribe({ error: () => undefined });
  }
}

const tab = (id: string, route: string): TabModel =>
  ({ id, type: TabType.RECORD, route, title: '', icon: '', isDirty: false }) as unknown as TabModel;

describe('TabWrapperComponent and what its window could not read (V-22)', () => {
  const tabs = signal<TabModel[]>([]);
  const confirm = jest.fn();
  const markClean = jest.fn((id: string) => tabs.update((list) => list.map((one) => (one.id === id ? { ...one, isDirty: false } : one))));
  let backend: HttpTestingController;

  beforeEach(() => {
    QuietPage.opened = 0;
    confirm.mockReset();
    markClean.mockClear();
    tabs.set([tab('a', '/customers'), tab('b', '/invoices')]);
    const state: Record<string, unknown> = { tabs, activeTabId: signal('b'), markClean };
    TestBed.configureTestingModule({
      imports: [TabWrapperComponent],
      providers: [
        provideHttpClient(withInterceptors([readFailuresInterceptor])),
        provideHttpClientTesting(),
        { provide: TabStateService, useValue: new Proxy(state, { get: (target, key: string) => target[key] ?? (() => undefined) }) },
        { provide: TabRegistryService, useValue: { resolve: () => ({ definition: { load: () => Promise.resolve(QuietPage) } }) } },
        { provide: DialogService, useValue: { confirm } },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  function open(id: string) {
    const fixture = TestBed.createComponent(TabWrapperComponent);
    fixture.componentInstance.params = { tabId: id };
    fixture.detectChanges();
    return fixture;
  }

  const failuresOf = (id: string) => TestBed.inject(WindowReadsService).of(() => id)().map((failure) => failure.resource);

  it('dos ventanas que se abren a la vez no se cruzan los fallos', async () => {
    const [a, b] = [open('a'), open('b')];
    await a.whenStable();
    await b.whenStable();
    for (const request of backend.match(() => true)) request.flush({}, { status: 500, statusText: 'x' });
    a.detectChanges();
    b.detectChanges();

    expect(failuresOf('a')).toEqual(['/customers']);
    expect(failuresOf('b')).toEqual(['/invoices']);
    expect(a.nativeElement.querySelector('.reads-notice')).not.toBeNull();
  });

  it('volver a cargar monta la pantalla de nuevo y olvida el fallo anterior', async () => {
    const fixture = open('b');
    await fixture.whenStable();
    backend.expectOne(() => true).flush({}, { status: 500, statusText: 'x' });
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.reads-notice__retry') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    backend.expectOne(() => true).flush([]);
    fixture.detectChanges();

    expect(QuietPage.opened).toBe(2);
    expect(confirm).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.reads-notice')).toBeNull();
  });

  it.each([
    [false, 1],
    [true, 2],
  ])('con cambios sin guardar pregunta antes (acepta: %s)', async (accepts, opened) => {
    confirm.mockResolvedValue(accepts);
    const fixture = open('b');
    await fixture.whenStable();
    tabs.update((list) => list.map((one) => ({ ...one, isDirty: true })));

    await fixture.componentInstance.reload();
    await fixture.whenStable();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(QuietPage.opened).toBe(opened);
    expect(markClean).toHaveBeenCalledTimes(accepts ? 1 : 0);
  });

  it('cerrar la ventana olvida lo que le faltaba', async () => {
    const fixture = open('b');
    await fixture.whenStable();
    backend.expectOne(() => true).flush({}, { status: 500, statusText: 'x' });
    expect(failuresOf('b')).toHaveLength(1);

    fixture.destroy();
    expect(failuresOf('b')).toHaveLength(0);
  });
});
