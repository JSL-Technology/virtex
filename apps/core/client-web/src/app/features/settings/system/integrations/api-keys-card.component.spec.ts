import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../../environments/environment';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { answered } from '../../../../../testing/consequences';
import { NotificationService } from '../../../../core/services/notification';
import { ApiKeyView } from '../../data/integrations.service';
import { ApiKeysCardComponent } from './api-keys-card.component';

const DAY = 86_400_000;

/** R-16: a company issues, renews and stops the keys of its own programs, and sees each one's use. */
describe('ApiKeysCardComponent', () => {
  const base = `${environment.apiUrl}/integrations/api-keys`;
  const P = 'settings.integrations.api_keys';
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
  const confirm = jest.fn();
  let held: string[];
  let fixture: ComponentFixture<ApiKeysCardComponent>;
  let http: HttpTestingController;

  const key = (over: Partial<ApiKeyView> = {}): ApiKeyView => ({
    id: 'k1', name: 'Tienda en línea', hint: '9xZ2', scopes: ['customers:view', 'invoices:create'], lostScopes: [], status: 'ACTIVE',
    createdAt: '2026-12-01T10:00:00Z', createdBy: 'Ana', expiresAt: new Date(Date.now() + 200 * DAY).toISOString(), lastUsedAt: null, lastUsedIp: null, revokedAt: null, rotatedFromId: null, ...over,
  });
  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = (of: HTMLElement | null = root()) => of?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const press = (label: string, within: HTMLElement | null = root()) => {
    const button = [...(within?.querySelectorAll('button') ?? [])].find((one) => one.textContent?.trim() === label);
    if (!button) throw new Error(`no button ${label}`);
    button.click();
    fixture.detectChanges();
  };
  const start = (keys: ApiKeyView[]) => {
    fixture = TestBed.createComponent(ApiKeysCardComponent);
    fixture.detectChanges();
    http.expectOne(base).flush(keys);
    fixture.detectChanges();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    held = ['integrations:manage', 'customers:view', 'customers:create', 'invoices:view', 'invoices:create'];
    TestBed.configureTestingModule({
      imports: [ApiKeysCardComponent],
      providers: [
        provideTranslateService(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: { confirm } },
        { provide: AuthService, useValue: { hasPermissions: (asked: string[]) => asked.every((one) => held.includes(one)) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    fixture?.destroy();
    http.verify();
  });

  it('is not there, and asks nothing, for whoever may not manage integrations', () => {
    held = [];
    fixture = TestBed.createComponent(ApiKeysCardComponent);
    fixture.detectChanges();
    expect(text()).toBe('');
  });

  it('says of each key what it may do, until when, and whether anyone uses it', () => {
    start([
      key(),
      key({ id: 'k2', name: 'CRM', expiresAt: new Date(Date.now() + 5 * DAY).toISOString(), lastUsedAt: '2026-12-22T10:00:00Z', lastUsedIp: '203.0.113.7' }),
      key({ id: 'k3', name: 'Almacén', status: 'OWNER_WITHOUT_ACCESS' }),
      key({ id: 'k4', name: 'Reportes', lostScopes: ['invoices:create'] }),
    ]);
    const rows = [...root().querySelectorAll<HTMLElement>('tbody tr')].map((row) => text(row));
    expect(rows[0]).toContain(`${P}.ends_in`);
    expect(rows[0]).toContain('settings.integrations.scope.invoices_create');
    expect(rows[0]).toContain(`${P}.never_used`);
    expect(rows[1]).toContain(`${P}.expires_soon`);
    expect(rows[1]).toContain('203.0.113.7');
    expect(rows[2]).toContain(`${P}.owner_gone`);
    expect(rows[3]).toContain(`${P}.lost_scope`);
  });

  it('keeps those that no longer work out of the way, one press from sight', () => {
    start([key({ status: 'REVOKED', revokedAt: '2026-12-20T10:00:00Z' }), key({ id: 'k2', status: 'EXPIRED' })]);
    expect(text()).toContain(`${P}.none`);
    press(`${P}.show_old`);
    expect(root().querySelectorAll('tbody tr')).toHaveLength(2);
    // Nothing can be done with a key that is over.
    expect(root().querySelectorAll('tbody button')).toHaveLength(0);
  });

  it('issues one with what was chosen, offers only what the person holds, and shows it until told it was kept', () => {
    start([]);
    press(`${P}.new`);
    const box = (scope: string) => dialog()?.querySelector<HTMLInputElement>(`input[value="${scope}"]`) as HTMLInputElement;
    expect(box('customers:edit').disabled).toBe(true);
    expect(box('customers:view').disabled).toBe(false);

    // Nothing leaves without a name and a permission, and the reasons are there to be read.
    press(`${P}.issue`, dialog());
    expect(text(dialog())).toContain('settings.integrations.name_required');
    expect(text(dialog())).toContain(`${P}.may_required`);

    const name = dialog()?.querySelector('#api-key-name') as HTMLInputElement;
    name.value = '  Tienda en línea ';
    name.dispatchEvent(new Event('input'));
    box('invoices:create').dispatchEvent(new Event('change'));
    const lifetime = dialog()?.querySelector('#api-key-lifetime') as HTMLSelectElement;
    lifetime.value = '90';
    lifetime.dispatchEvent(new Event('change'));
    press(`${P}.issue`, dialog());

    const issued = http.expectOne({ url: base, method: 'POST' });
    expect(issued.request.body).toEqual({ name: 'Tienda en línea', scopes: ['invoices:create'], expiresInDays: 90 });
    issued.flush({ key: key(), token: 'vtxk_secreto' });
    fixture.detectChanges();
    http.expectOne(base).flush([key()]);
    fixture.detectChanges();

    expect((dialog()?.querySelector('#api-key-token') as HTMLInputElement).value).toBe('vtxk_secreto');
    // Neither the scrim, nor Escape, nor a cross closes it: it could not be shown again.
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(dialog()?.querySelector('.vx-dialog__close')).toBeNull();
    press('settings.integrations.kept', dialog());
    expect(dialog()).toBeNull();
  });

  it('renews one for as long as both should work', () => {
    start([key()]);
    press(`${P}.rotate`);
    const overlap = dialog()?.querySelector('#api-key-overlap') as HTMLSelectElement;
    expect(overlap.value).toBe('24');
    overlap.value = '72';
    overlap.dispatchEvent(new Event('change'));
    press(`${P}.rotate`, dialog());
    const rotated = http.expectOne(`${base}/k1/rotate`);
    expect(rotated.request.body).toEqual({ overlapHours: 72 });
    rotated.flush({ key: key({ id: 'k2' }), token: 'vtxk_nueva' });
    http.expectOne(base).flush([key({ id: 'k2' }), key()]);
  });

  it('says of one already renewed that it was, and does not offer to renew it again', () => {
    start([key({ id: 'k2', rotatedFromId: 'k1' }), key({ expiresAt: new Date(Date.now() + DAY).toISOString() })]);
    const [renewed, replaced] = [...root().querySelectorAll<HTMLElement>('tbody tr')];
    expect(text(replaced)).toContain(`${P}.replaced`);
    expect(text(replaced)).not.toContain(`${P}.expires_soon`);
    expect([...replaced.querySelectorAll('button')].map((one) => one.textContent?.trim())).toEqual([`${P}.revoke`]);
    expect(text(renewed)).toContain(`${P}.state.active`);
  });

  it('stops one only after it is confirmed', async () => {
    start([key()]);
    confirm.mockResolvedValueOnce(false);
    press(`${P}.revoke`);
    await answered();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'consequences.revoke_api_key.title', messageParams: expect.objectContaining({ name: 'Tienda en línea' }) }));
    http.expectNone(`${base}/k1/revoke`);

    confirm.mockResolvedValueOnce(true);
    press(`${P}.revoke`);
    await answered();
    http.expectOne(`${base}/k1/revoke`).flush(key({ status: 'REVOKED' }));
    http.expectOne(base).flush([]);
    expect(notifications.showSuccess).toHaveBeenCalledWith(`${P}.revoked`, { name: 'Tienda en línea' });
  });
});
