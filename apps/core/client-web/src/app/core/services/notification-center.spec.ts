import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject } from 'rxjs';
import { Notification, NotificationCenterService } from './notification-center.service';
import { Destinations } from '../navigation/destinations.service';
import { WebSocketService } from './websocket.service';
import { PushNotificationService } from './push-notification.service';

/** QA B-02: the bell shows the active company's notices, and each one opens what it is about. */
describe('NotificationCenterService', () => {
  const live = new Subject<Notification>();
  const ready = new Subject<void>();
  const open = jest.fn();

  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Destinations, useValue: { open } },
        { provide: WebSocketService, useValue: { connectionReady$: ready, listen: () => live, connect: jest.fn() } },
        { provide: PushNotificationService, useValue: { subscribeToNotifications: jest.fn() } },
      ],
    });
    const service = TestBed.inject(NotificationCenterService);
    const http = TestBed.inject(HttpTestingController);
    ready.next();
    return { service, http };
  }

  const notice = (over: Partial<Notification> = {}): Notification => ({
    id: 'n-1',
    title: 'Aprobación pendiente',
    body: 'Espera tu aprobación',
    read: false,
    createdAt: '2026-10-04T10:00:00Z',
    organizationId: null,
    destination: null,
    ...over,
  });

  beforeEach(() => jest.clearAllMocks());

  it('loads the list when the company is known, and again when it changes', () => {
    const { service, http } = setup();
    service.setActiveOrganization('org-a');
    http.expectOne((r) => r.url.endsWith('/notifications')).flush([notice()]);
    service.setActiveOrganization('org-a');
    http.expectNone((r) => r.url.endsWith('/notifications'));
    service.setActiveOrganization('org-b');
    http.expectOne((r) => r.url.endsWith('/notifications')).flush([]);
    expect(service.notifications()).toEqual([]);
  });

  it('never shows one company the notices of another, whichever answers first', () => {
    const { service, http } = setup();
    const ask = () => http.expectOne((r) => r.url.endsWith('/notifications'));
    service.setActiveOrganization('org-a');
    ask().flush([notice()]);
    service.setActiveOrganization('org-b');
    // While its own arrive, and when they do not.
    expect(service.notifications()).toEqual([]);
    ask().flush('', { status: 503, statusText: 'Error' });
    expect(service.notifications()).toEqual([]);
    expect(service.read.state()).toBe('failed');
  });

  // It was added to the empty list, and the answer on its way, asked before it existed, replaced it.
  it('does not lose a notice that arrives while the list is being read', () => {
    const { service, http } = setup();
    const ask = () => http.expectOne((r) => r.url.endsWith('/notifications') && r.method === 'GET');
    service.setActiveOrganization('org-a');
    const before = ask();
    live.next(notice({ id: 'mine', organizationId: 'org-a' }));
    expect(before.cancelled).toBe(true);
    ask().flush([notice({ id: 'mine', organizationId: 'org-a' }), notice()]);
    expect(service.notifications().map((n) => n.id)).toEqual(['mine', 'n-1']);
  });

  it('keeps a live notice about another company out of this one’s bell', () => {
    const { service, http } = setup();
    service.setActiveOrganization('org-a');
    http.expectOne((r) => r.url.endsWith('/notifications')).flush([]);
    live.next(notice({ id: 'other', organizationId: 'org-b' }));
    live.next(notice({ id: 'mine', organizationId: 'org-a' }));
    live.next(notice({ id: 'personal', organizationId: null }));
    expect(service.notifications().map((n) => n.id)).toEqual(['personal', 'mine']);
    expect(service.unreadCount()).toBe(2);
  });

  it('opens what it is about, whatever it is, and marks the notice read', () => {
    const { service, http } = setup();
    service.open(notice({ destination: { type: 'invoice', id: 'f-1' } }));
    http.expectOne((r) => r.url.endsWith('/notifications/n-1/read')).flush({});
    expect(open).toHaveBeenCalledWith({ type: 'invoice', id: 'f-1' });

    service.open(notice({ id: 'n-2', read: true, destination: { type: 'settings_users' } }));
    http.expectNone((r) => r.url.endsWith('/notifications/n-2/read'));
    expect(open).toHaveBeenLastCalledWith({ type: 'settings_users' });
  });
});
