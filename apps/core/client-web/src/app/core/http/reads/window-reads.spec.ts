import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { DraftShellComponent } from '../../../shared/components/gestures/draft-shell.component';
import { ListShellComponent } from '../../../shared/components/gestures/list-shell.component';
import { VX_FEEDBACK } from '../../../shared/components/feedback';
import { TabStateService } from '../../tabs/tab-state.service';
import { WindowReadsNoticeComponent } from '../../tabs/components/window-reads-notice.component';
import { isScreenRead, resourceNameKey, resourceOf } from './read-failure';
import { readFailuresInterceptor } from './read-failures.interceptor';
import { RETRIES, transientRetryInterceptor } from './transient-retry.interceptor';
import { WindowReadsService } from './window-reads.service';
import { WINDOW_SURFACE } from './window-surface';
import { HttpRequest } from '@angular/common/http';

/**
 * «No hay facturas» and «no pude leer las facturas» lead to opposite decisions, and 231 places in
 * this client turned the second into the first (auditoría 2026-12-21, V-22). The defence is not in
 * those places but around them: whatever a page does with its error, its window knows.
 */

const API = 'https://api.example.test/api/v1';
const RECORD = '4a890000-0000-4000-8000-000000000001';

/** A page like the 231: it swallows the failure and draws an empty list. */
@Component({
  standalone: true,
  imports: [ListShellComponent, WindowReadsNoticeComponent, ...VX_FEEDBACK],
  template: `
    <app-window-reads-notice />
    <vx-list-shell titleKey="x.title" [error]="error()" [empty]="rows() === 0" (reload)="reloads = reloads + 1">
      <vx-empty-state listEmpty class="nothing" titleKey="No hay facturas" />
      <p class="rows">filas</p>
    </vx-list-shell>
    @if (panel()) { <vx-empty-state class="panel" titleKey="x.panel_empty" /> }
    @if (search()) { <vx-empty-state class="search" titleKey="x.no_match" local /> }
  `,
})
class SwallowingPage {
  readonly error = signal<string | null>(null);
  readonly rows = signal(0);
  readonly panel = signal(false);
  readonly search = signal(false);
  reloads = 0;
}

/** A form that opens on a record its address names. */
@Component({
  standalone: true,
  imports: [DraftShellComponent],
  template: `<vx-draft-shell title="Editar cliente" (save)="saves = saves + 1"><input class="name" /></vx-draft-shell>`,
})
class EditPage {
  saves = 0;
}

describe('what a window could not read (V-22)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let reads: WindowReadsService;
  let reloads: number;
  const active = signal<string | null>('tab-1');

  beforeEach(() => {
    active.set('tab-1');
    reloads = 0;
    TestBed.configureTestingModule({
      imports: [SwallowingPage],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([readFailuresInterceptor, transientRetryInterceptor])),
        provideHttpClientTesting(),
        { provide: TabStateService, useValue: { activeTabId: active, tabs: signal([]) } },
        { provide: WINDOW_SURFACE, useValue: { id: 'tab-1', subject: () => [RECORD], reload: () => (reloads += 1) } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    reads = TestBed.inject(WindowReadsService);
  });

  /** One read that ends in `status`, after whatever attempts the client makes on its own. */
  function read(path: string, status: number, headers?: HttpHeaders): void {
    http.get(`${API}${path}`).subscribe({ error: () => undefined });
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      const pending = backend.match(`${API}${path}`);
      if (pending.length === 0) break;
      if (status === 0) pending[0].error(new ProgressEvent('error'), { status: 0 });
      else pending[0].flush(status === 200 ? [] : {}, { status, statusText: 'x', headers });
      tick(5_000);
    }
  }

  function page(change: (host: SwallowingPage) => void = () => undefined) {
    const fixture = TestBed.createComponent(SwallowingPage);
    change(fixture.componentInstance);
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
    return { fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('sin red, una lista que se tragó el fallo no dice que no hay datos', fakeAsync(() => {
    read('/invoices', 0);
    const { el } = page();

    expect(el.querySelector('.nothing')).toBeNull();
    expect(el.querySelector('vx-unknown-state')?.textContent).toContain('window_reads.unknown_title');
    (el.querySelector('vx-unknown-state button') as HTMLButtonElement).click();
    expect(reloads).toBe(1);
  }));

  it('con todo leído, una lista vacía sigue diciendo que está vacía', fakeAsync(() => {
    read('/invoices', 200);
    const { el } = page();

    expect(el.querySelector('.nothing')).not.toBeNull();
    expect(el.querySelector('vx-unknown-state')).toBeNull();
    expect(el.querySelector('.reads-notice')).toBeNull();
  }));

  it('«no tienes acceso» dice a quién pedirlo y no ofrece reintentar', fakeAsync(() => {
    read('/invoices', 403);
    const { el } = page((host) => host.error.set('x.load_failed'));

    const alert = el.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('window_reads.denied_title');
    expect(alert.textContent).toContain('window_reads.denied_help');
    expect(alert.querySelector('button')).toBeNull();
  }));

  it('un fallo del servidor conserva el mensaje de la pantalla y se reintenta desde ella', fakeAsync(() => {
    read('/invoices', 500);
    const { el, host } = page((page) => page.error.set('x.load_failed'));

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('x.load_failed');
    (el.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    expect(host.reloads).toBe(1);
  }));

  it('un registro que no existe no se explica como falta de acceso', fakeAsync(() => {
    read('/invoices/7', 404);
    read('/wms/warehouses', 403);
    const { el } = page((host) => host.error.set('x.not_found'));

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('x.not_found');
  }));

  it('si falta un dato secundario, la ventana lo avisa sobre los datos que sí hay', fakeAsync(() => {
    read('/wms/warehouses', 500);
    const { el } = page((host) => host.rows.set(3));

    expect(el.querySelector('.rows')).not.toBeNull();
    expect(el.querySelector('.reads-notice')?.textContent).toContain('window_reads.failed_title');
    expect(el.querySelector('.reads-notice')?.textContent).toContain('window_reads.missing');
  }));

  it('la ventana no repite lo que su lista ya explica', fakeAsync(() => {
    read('/invoices', 500);
    const { el, fixture, host } = page((page) => page.error.set('x.load_failed'));
    expect(el.querySelector('.reads-notice')).toBeNull();

    host.error.set(null);
    host.rows.set(3);
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
    expect(el.querySelector('.reads-notice')).not.toBeNull();
  }));

  it('un panel vacío tampoco afirma lo que no sabe; una búsqueda local sí', fakeAsync(() => {
    read('/approvals', 500);
    const { el } = page((host) => {
      host.rows.set(1);
      host.panel.set(true);
      host.search.set(true);
    });

    expect(el.querySelector('.panel')?.textContent).not.toContain('x.panel_empty');
    expect(el.querySelector('.search')?.textContent).toContain('x.no_match');
  }));

  it('cuando la misma lectura responde, el aviso desaparece', fakeAsync(() => {
    read('/invoices?page=1', 500);
    expect(reads.of(() => 'tab-1')()).toHaveLength(1);
    read('/invoices?page=2', 200);
    expect(reads.of(() => 'tab-1')()).toHaveLength(0);
  }));

  it('cada ventana responde de lo suyo', fakeAsync(() => {
    const leave = reads.enter('tab-2');
    read('/customers', 500);
    leave();
    read('/invoices', 500);

    expect(reads.of(() => 'tab-2')().map((one) => one.resource)).toEqual(['/customers']);
    expect(reads.of(() => 'tab-1')().map((one) => one.resource)).toEqual(['/invoices']);
  }));

  it('las lecturas de la barra, la campana o la sesión no son de ninguna pantalla', () => {
    const get = (path: string) => new HttpRequest('GET', `${API}${path}`);
    for (const path of ['/auth/session', '/me/inbox', '/notifications', '/accounting/current-period', '/lifecycles']) {
      expect(isScreenRead(get(path))).toBe(false);
    }
    expect(isScreenRead(get('/invoices'))).toBe(true);
    expect(isScreenRead(get('/me/preferences/reports.indicators'))).toBe(true);
    expect(isScreenRead(new HttpRequest('POST', `${API}/invoices`, {}))).toBe(false);
    expect(isScreenRead(new HttpRequest('GET', `${API}/invoices/7/pdf`, { responseType: 'blob' }))).toBe(false);
  });

  it('una lectura se identifica por su ruta, y las conocidas tienen nombre', () => {
    expect(resourceOf(`${API}/wms/warehouses?active=1`)).toBe('/wms/warehouses');
    expect(resourceOf('/api/v1/invoices/')).toBe('/invoices');
    expect(resourceNameKey('/wms/warehouses')).toBe('page_titles.warehouses');
    expect(resourceNameKey('/something/new')).toBeNull();
  });

  describe('una lectura que falla de paso', () => {
    it('se repite sola antes de avisar a nadie', fakeAsync(() => {
      let rows: unknown;
      http.get(`${API}/invoices`).subscribe((value) => (rows = value));
      backend.expectOne(`${API}/invoices`).flush({}, { status: 503, statusText: 'x' });
      tick(1_000);
      backend.expectOne(`${API}/invoices`).flush([1]);

      expect(rows).toEqual([1]);
      expect(reads.of(() => 'tab-1')()).toHaveLength(0);
    }));

    it.each([
      ['un 500 no es pasajero', 500, undefined],
      ['un 403 no cambia por insistir', 403, undefined],
      ['el servidor pidió esperar', 503, new HttpHeaders({ 'Retry-After': '30' })],
    ])('no se repite cuando %s', (_, status, headers) => fakeAsync(() => {
      http.get(`${API}/invoices`).subscribe({ error: () => undefined });
      backend.expectOne(`${API}/invoices`).flush({}, { status: status as number, statusText: 'x', headers: headers as HttpHeaders });
      tick(5_000);
      backend.expectNone(`${API}/invoices`);
    })());

    it('una escritura nunca se repite', fakeAsync(() => {
      http.post(`${API}/invoices`, {}).subscribe({ error: () => undefined });
      backend.expectOne(`${API}/invoices`).flush({}, { status: 503, statusText: 'x' });
      tick(5_000);
      backend.expectNone(`${API}/invoices`);
    }));
  });

  /**
   * An empty form over a record that did not come was one press from saving nothing over it, and a
   * notice that fades was all there was to know it by.
   */
  describe('the form of a record that could not be read', () => {
    function form() {
      const fixture = TestBed.createComponent(EditPage);
      fixture.detectChanges();
      TestBed.tick();
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      return { host: fixture.componentInstance, el, state: el.querySelector('vx-error-state'), retry: el.querySelector<HTMLButtonElement>('vx-error-state button') };
    }

    it.each([
      [404, 'shell.unread.absent_title', false],
      [403, 'window_reads.denied_title', false],
      [500, 'shell.unread.failed_title', true],
      [0, 'shell.unread.failed_title', true],
    ])('says why with a %s and offers neither the fields nor «Guardar»', fakeAsync((status: number, title: string, again: boolean) => {
      read(`/customers/${RECORD}`, status);
      const { host, el, state, retry } = form();
      expect(state?.textContent).toContain(title);
      expect(el.querySelector('.name')).toBeNull();
      expect(el.querySelector('button[type="submit"]')).toBeNull();
      el.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
      expect(host.saves).toBe(0);
      // Asking again helps only where the answer could be another.
      expect(!!retry).toBe(again);
      retry?.click();
      expect(reloads).toBe(again ? 1 : 0);
    }));

    it('stands when what is missing is beside the record or under it', fakeAsync(() => {
      read(`/customers/${RECORD}/addresses`, 500);
      read('/price-lists', 500);
      const { el, state } = form();
      expect(state).toBeNull();
      expect(el.querySelector('.name')).not.toBeNull();
      expect(el.querySelector('button[type="submit"]')).not.toBeNull();
    }));
  });
});
