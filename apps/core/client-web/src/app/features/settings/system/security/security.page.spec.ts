import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { useCatalogue } from '../../../../../testing/api-errors';
import { UsersService } from '../../data/users.service';
import { AuditRow, SecuritySettingsPage } from './security.page';

/**
 * QA M-09: «Seguridad y auditoría» said «En desarrollo» while the MFA requirement, the password
 * policy and the audit trail all existed on the server.
 */
describe('SecuritySettingsPage', () => {
  let http: HttpTestingController;
  const notifications = { showSuccess: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: jest.fn(() => 'x') };
  const dialog = { confirm: jest.fn() };
  const row: AuditRow = {
    id: 'a1',
    userId: 'u1',
    actorName: 'Ana Pérez',
    entity: 'bank_accounts',
    entityId: '9c000000-0000-4000-8000-000000000001',
    actionType: 'UPDATE',
    previousValue: { name: 'Caja', currency: 'DOP' },
    newValue: { name: 'Caja chica', currency: 'DOP' },
    timestamp: '2026-10-01T12:00:00Z',
  };

  function create(canReadTrail = true, usersFail = false, view: 'policy' | 'trail' = 'trail') {
    TestBed.configureTestingModule({
      imports: [SecuritySettingsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialog },
        { provide: AuthService, useValue: { hasPermissions: () => canReadTrail } },
        {
          provide: UsersService,
          useValue: {
            getUsers: () =>
              usersFail
                ? throwError(() => new Error('403'))
                : of({ data: [{ id: 'u1', firstName: 'Ana', lastName: 'Pérez', email: 'ana@x.do' }], total: 1 }),
          },
        },
      ],
    });
    useCatalogue({
      'settings.security.entity.bank_accounts': 'Cuenta bancaria',
      'settings.security.assistant_question': 'Consulta de un asistente ({{tool}})',
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SecuritySettingsPage);
    fixture.componentRef.setInput('view', view);
    fixture.detectChanges();
    if (view === 'policy') http.expectOne((r) => r.url.endsWith('/organizations/security-settings')).flush({ requireMfa: false });
    return fixture;
  }

  afterEach(() => {
    http.verify();
    jest.clearAllMocks();
  });

  it('reads the trail with the filters as query parameters, from page one', () => {
    const page = create().componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush(['bank_accounts']);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [row], page: 1, pageSize: 50, total: 1, hasMore: false });
    expect(page.people()).toEqual([{ id: 'u1', name: 'Ana Pérez' }]);

    page.setFilter({ actionType: 'UPDATE', from: '2026-10-01', to: '2026-10-31' });
    const req = http.expectOne((r) => r.url.endsWith('/audit'));
    expect(req.request.params.get('actionType')).toBe('UPDATE');
    expect(req.request.params.get('from')).toBe('2026-10-01');
    expect(req.request.params.get('to')).toBe('2026-10-31');
    expect(req.request.params.get('page')).toBe('1');
    // People only, unless the reader asks for the system's own work too.
    expect(req.request.params.get('peopleOnly')).toBe('true');
    expect(req.request.params.has('userId')).toBe(false);
    req.flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });
  });

  it('refuses a range that ends before it starts, without asking the server; the period field says why', () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });

    page.setFilter({ from: '2026-10-31', to: '2026-10-01' });
    http.expectNone((r) => r.url.endsWith('/audit'));
    fixture.detectChanges();
    //  Said once, where it is fixed: on the period, with both of its dates marked — not a second
    //  time over the trail with a «retry» that cannot help.
    const root = fixture.nativeElement as HTMLElement;
    expect(page['trailRead'].error()).toBeNull();
    expect(root.querySelector('.vx-date-range__message')?.textContent).toContain('common.date_range_inverted');
    expect(root.querySelectorAll('.vx-date-range__input[aria-invalid="true"]')).toHaveLength(2);
  });

  it('keeps the period field and the filters in step: clearing the filters empties it', () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });

    page.setFilter({ from: '2026-10-01', to: '2026-10-31' });
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });
    fixture.detectChanges();
    const dates = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('.vx-date-range__input'));
    expect(dates().every((input) => input.value !== '')).toBe(true);

    page.clearFilters();
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });
    fixture.detectChanges();
    expect(dates().map((input) => input.value)).toEqual(['', '']);
  });

  it('shows only what changed, and names the record type in the reader’s language', () => {
    const page = create().componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [row], page: 1, pageSize: 50, total: 1, hasMore: false });

    expect(page.changes(row)).toEqual([{ field: 'name', before: 'Caja', after: 'Caja chica' }]);
    expect(page.entityName('bank_accounts')).toBe('Cuenta bancaria');
    expect(page.entityName('kept_from_an_older_version')).toBe('Kept from an older version');
    expect(page.entityName('mcp_tool:list_invoices')).toBe('Consulta de un asistente (list_invoices)');
  });

  it('names the record by its number or name, and hides the IP column when no row has one', () => {
    const page = create().componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [{ ...row, recordLabel: 'Caja chica' }], page: 1, pageSize: 50, total: 1, hasMore: false });
    expect(page.recordName({ ...row, recordLabel: 'Caja chica' })).toBe('Caja chica');
    expect(page.recordName(row)).toBe('settings.security.record_id 9c000000');
    // Reading a report leaves its own name as the id: there is no record to name.
    expect(page.recordName({ ...row, entity: 'cash_flow_statement', entityId: 'cash_flow_statement' })).toBe('');
    expect(page.showIp()).toBe(false);
  });

  it('reads the system’s own work only when asked', () => {
    const page = create().componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });
    expect(page.filtered()).toBe(false);
    page.setFilter({ peopleOnly: false });
    const req = http.expectOne((r) => r.url.endsWith('/audit'));
    expect(req.request.params.has('peopleOnly')).toBe(false);
    expect(page.filtered()).toBe(true);
    req.flush({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false });
  });

  it('does not offer the trail without audit:view_trail', () => {
    const fixture = create(false, false, 'trail');
    http.expectNone((r) => r.url.includes('/audit'));
    expect((fixture.nativeElement as HTMLElement).querySelector('#sec-trail')).toBeNull();
  });

  it('still reads the trail when the member list is not readable; only the «who» filter goes', () => {
    const page = create(true, true).componentInstance;
    http.expectOne((r) => r.url.endsWith('/audit/entities')).flush([]);
    http.expectOne((r) => r.url.endsWith('/audit')).flush({ rows: [row], page: 1, pageSize: 50, total: 1, hasMore: false });
    expect(page.people()).toEqual([]);
    expect(page.trail()?.rows).toHaveLength(1);
  });

  it('asks before requiring a second factor of everyone, and sends nothing if declined', async () => {
    const page = create(false, false, 'policy').componentInstance;
    dialog.confirm.mockResolvedValueOnce(false);
    await page.toggleMfa(true);
    http.expectNone((r) => r.method === 'PATCH');

    dialog.confirm.mockResolvedValueOnce(true);
    await page.toggleMfa(true);
    const req = http.expectOne((r) => r.method === 'PATCH' && r.url.endsWith('/organizations/security-settings'));
    expect(req.request.body).toEqual({ requireMfa: true });
    req.flush({ requireMfa: true });
    expect(page.requireMfa()).toBe(true);
  });

  it('reports the server’s refusal when the caller is not the owner', async () => {
    const page = create(false, false, 'policy').componentInstance;
    await page.toggleMfa(false);
    http
      .expectOne((r) => r.method === 'PATCH')
      .flush({ statusCode: 403, code: 'FORBIDDEN', messageKey: 'errors.forbidden' }, { status: 403, statusText: 'Forbidden' });
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }), 'settings.security.mfa_save_failed');
    expect(page.requireMfa()).toBe(false);
  });
});
