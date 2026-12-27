import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../../environments/environment';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { answered } from '../../../../../testing/consequences';
import { NotificationService } from '../../../../core/services/notification';
import { DeliveryView, WebhookView } from '../../data/integrations.service';
import { WebhooksCardComponent } from './webhooks-card.component';

/** R-16: where the company's programs are told of what happens, and what each server answered. */
describe('WebhooksCardComponent', () => {
  const base = `${environment.apiUrl}/integrations/webhooks`;
  const P = 'settings.integrations.webhooks';
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
  const confirm = jest.fn();
  let held: string[];
  let fixture: ComponentFixture<WebhooksCardComponent>;
  let http: HttpTestingController;

  const webhook = (over: Partial<WebhookView> = {}): WebhookView => ({
    id: 'w1', name: 'Tienda en línea', url: 'https://tienda.example/avisos', events: ['invoice.issued'], status: 'ACTIVE', disabledReason: null, disabledAt: null,
    failingSince: null, lastSuccessAt: '2026-12-22T10:00:00Z', secretHint: '9xZ2', previousSecretExpiresAt: null, createdAt: '2026-12-01T10:00:00Z', createdBy: 'Ana',
    pending: 0, failed: 0, ...over,
  });
  const delivery = (over: Partial<DeliveryView> = {}): DeliveryView => ({
    id: 'd1', eventId: 'e1', type: 'invoice.issued', status: 'DELIVERED', createdAt: '2026-12-22T10:00:00Z', nextAttemptAt: null,
    lastAttempt: { at: '2026-12-22T10:00:03Z', durationMs: 120, httpStatus: 200, failure: null, response: null }, ...over,
  });
  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = (of: HTMLElement | null = root()) => of?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const button = (label: string, within: HTMLElement | null = root()) => [...(within?.querySelectorAll('button') ?? [])].find((one) => one.textContent?.trim() === label);
  const press = (label: string, within: HTMLElement | null = root()) => {
    const found = button(label, within);
    if (!found) throw new Error(`no button ${label}`);
    found.click();
    fixture.detectChanges();
  };
  const write = (id: string, value: string) => {
    const field = dialog()?.querySelector(`#${id}`) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const answer = (webhooks: WebhookView[]) => {
    http.expectOne({ url: base, method: 'GET' }).flush(webhooks);
    fixture.detectChanges();
  };
  const start = (webhooks: WebhookView[]) => {
    fixture = TestBed.createComponent(WebhooksCardComponent);
    fixture.detectChanges();
    answer(webhooks);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    held = ['integrations:manage', 'invoices:view'];
    TestBed.configureTestingModule({
      imports: [WebhooksCardComponent],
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
    fixture = TestBed.createComponent(WebhooksCardComponent);
    fixture.detectChanges();
    expect(text()).toBe('');
  });

  it('says how each is going, and why one that was stopped was', () => {
    start([
      webhook(),
      webhook({ id: 'w2', failingSince: '2026-12-22T10:00:00Z', pending: 3 }),
      webhook({ id: 'w3', status: 'DISABLED', disabledReason: 'GONE', disabledAt: '2026-12-22T10:00:00Z' }),
      webhook({ id: 'w4', status: 'DISABLED', disabledReason: 'UNREACHABLE', disabledAt: '2026-12-22T10:00:00Z', failed: 7 }),
      webhook({ id: 'w5', status: 'PAUSED' }),
    ]);
    const [good, failing, gone, unreachable, paused] = [...root().querySelectorAll<HTMLElement>('li')].map((one) => text(one));
    expect(good).toContain(`${P}.state.active`);
    expect(good).not.toContain('_note');
    expect(failing).toContain(`${P}.failing_note`);
    expect(failing).toContain(`${P}.pending`);
    expect(gone).toContain(`${P}.stopped_gone`);
    expect(unreachable).toContain(`${P}.stopped_unreachable`);
    expect(unreachable).toContain(`${P}.failed`);
    expect(paused).toContain(`${P}.paused_note`);
    // A stopped one is resumed, not tried.
    expect(paused).toContain(`${P}.resume`);
    expect(paused).not.toMatch(/webhooks\.test\b/);
  });

  it('creates one, says under the address what the server found wrong with it, and shows its secret once', () => {
    start([]);
    press(`${P}.new`);
    const box = (type: string) => dialog()?.querySelector<HTMLInputElement>(`input[value="${type}"]`) as HTMLInputElement;
    expect(box('customer.created').disabled).toBe(true);

    write('webhook-name', 'Tienda');
    write('webhook-url', 'http://tienda.example');
    box('invoice.issued').dispatchEvent(new Event('change'));
    press('common.save', dialog());
    expect(text(dialog())).toContain(`${P}.url_required`);

    write('webhook-url', 'https://10.0.0.4/avisos');
    press('common.save', dialog());
    http
      .expectOne({ url: base, method: 'POST' })
      .flush({ statusCode: 400, messageKey: 'integrations.webhook_url.private_address' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(dialog()?.querySelector('#webhook-url-help') as HTMLElement)).toBe('integrations.webhook_url.private_address');
    expect(notifications.showHttpError).not.toHaveBeenCalled();

    write('webhook-url', 'https://tienda.example/avisos');
    expect(text(dialog())).not.toContain('private_address');
    press('common.save', dialog());
    const created = http.expectOne({ url: base, method: 'POST' });
    expect(created.request.body).toEqual({ name: 'Tienda', url: 'https://tienda.example/avisos', events: ['invoice.issued'] });
    created.flush({ endpoint: webhook(), secret: 'whsec_secreto' });
    fixture.detectChanges();
    answer([webhook()]);
    expect((dialog()?.querySelector('#webhook-secret') as HTMLInputElement).value).toBe('whsec_secreto');
    press('settings.integrations.kept', dialog());
    expect(dialog()).toBeNull();
  });

  it('lets an event the person may not see be taken away, and not put back', () => {
    start([webhook({ events: ['customer.created', 'invoice.issued'] })]);
    press('common.edit');
    const box = dialog()?.querySelector<HTMLInputElement>('input[value="customer.created"]') as HTMLInputElement;
    expect([box.checked, box.disabled]).toEqual([true, false]);
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(box.disabled).toBe(true);
    press('common.save', dialog());
    const saved = http.expectOne(`${base}/w1`);
    expect(saved.request.body.events).toEqual(['invoice.issued']);
    saved.flush(webhook());
    fixture.detectChanges();
    answer([webhook()]);
    expect(dialog()).toBeNull();
  });

  it('pauses at once, and the notice takes it back', async () => {
    start([webhook()]);
    press(`${P}.pause`);
    http.expectOne(`${base}/w1/pause`).flush(webhook({ status: 'PAUSED' }));
    await answered();
    answer([webhook({ status: 'PAUSED' })]);
    expect(confirm).not.toHaveBeenCalled();
    const [said, params, undo] = notifications.showSuccess.mock.calls[0];
    expect([said, params, undo.labelKey]).toEqual(['consequences.pause_webhook.done', { name: 'Tienda en línea' }, 'common.undo']);
    undo.handler();
    http.expectOne(`${base}/w1/resume`).flush(webhook());
    await answered();
    answer([webhook()]);
    expect(notifications.showSuccess).toHaveBeenLastCalledWith('consequences.pause_webhook.undone', { name: 'Tienda en línea' });
  });

  it('resumes one that was stopped, and deletes one once it was asked', async () => {
    start([webhook({ status: 'PAUSED' })]);
    press(`${P}.resume`);
    http.expectOne(`${base}/w1/resume`).flush(webhook());
    answer([webhook()]);

    confirm.mockResolvedValueOnce(true);
    press('common.delete');
    await answered();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'consequences.delete_webhook.title', messageParams: expect.objectContaining({ name: 'Tienda en línea' }) }));
    http.expectOne({ url: `${base}/w1`, method: 'DELETE' }).flush(null);
    answer([]);
    expect(text()).toContain(`${P}.none`);
  });

  it('sends a test and shows its log, which looks again until the message has been tried', fakeAsync(() => {
    start([webhook()]);
    press(`${P}.test`);
    http.expectOne(`${base}/w1/test`).flush({ deliveryId: 'd1' });
    answer([webhook({ pending: 1 })]);
    const log = `${base}/w1/deliveries`;
    http.expectOne(log).flush({ data: [delivery({ type: 'webhook.test', status: 'PENDING', nextAttemptAt: new Date().toISOString(), lastAttempt: null })], nextCursor: null });
    fixture.detectChanges();
    expect(text(dialog())).toContain('settings.integrations.event.webhook_test');

    tick(3_000);
    http.expectOne(log).flush({ data: [delivery({ type: 'webhook.test' })], nextCursor: null });
    fixture.detectChanges();
    expect(text(dialog())).toContain('HTTP 200');
    tick(9_000);
    http.expectNone(log);
    press('common.close', dialog());
    answer([webhook()]);
    discardPeriodicTasks();
  }));

  // The automatic look answered with the newest page alone, and took the older ones off the screen.
  it('leaves what is on screen alone once the person has gone on to older ones', fakeAsync(() => {
    start([webhook({ pending: 1 })]);
    press(`${P}.log`);
    const log = `${base}/w1/deliveries`;
    http.expectOne(log).flush({ data: [delivery({ status: 'PENDING', nextAttemptAt: new Date().toISOString(), lastAttempt: null })], nextCursor: 'more' });
    fixture.detectChanges();
    press(`${P}.older`, dialog());
    http.expectOne(`${log}?cursor=more`).flush({ data: [delivery({ id: 'd2' })], nextCursor: null });
    fixture.detectChanges();

    tick(9_000);
    http.expectNone(log);
    expect(dialog()?.querySelectorAll('vx-badge')).toHaveLength(2);
    discardPeriodicTasks();
  }));

  it('shows what failed and why, message included, and sends it again', () => {
    start([webhook({ failed: 1 })]);
    press(`${P}.log`);
    const log = `${base}/w1/deliveries`;
    const failure = { at: '2026-12-22T10:00:03Z', durationMs: 10_000, httpStatus: null, failure: 'timeout' as const, response: null };
    http.expectOne(log).flush({ data: [delivery({ status: 'FAILED', lastAttempt: failure })], nextCursor: 'more' });
    fixture.detectChanges();
    expect(text(dialog())).toContain('settings.integrations.failure.timeout');

    press(`${P}.show_detail`, dialog());
    http.expectOne(`${log}/d1`).flush({ ...delivery({ status: 'FAILED' }), attempts: [failure], message: { type: 'invoice.issued', data: { number: 'FAC-1' } } });
    fixture.detectChanges();
    expect(dialog()?.querySelector('pre')?.textContent).toContain('"number": "FAC-1"');

    press(`${P}.older`, dialog());
    http.expectOne(`${log}?cursor=more`).flush({ data: [delivery({ id: 'd2' })], nextCursor: null });
    fixture.detectChanges();
    expect(dialog()?.querySelectorAll('vx-badge')).toHaveLength(2);

    press(`${P}.resend_all_failed`, dialog());
    http.expectOne(`${log}/resend-failed`).flush({ queued: 1 });
    http.expectOne(log).flush({ data: [], nextCursor: null });
    expect(notifications.showSuccess).toHaveBeenCalledWith(`${P}.resent`);
  });
});
