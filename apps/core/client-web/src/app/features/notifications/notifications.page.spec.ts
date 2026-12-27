import { provideRouter } from "@angular/router";
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { readMock } from '../../../testing/service-mocks';
import { NotificationsPage } from './notifications.page';
import { NotificationCenterService, Notification } from '../../core/services/notification-center.service';

class MockNotificationCenterService {
  notifications = signal<Notification[]>([]);
  unreadCount = signal(0);
  read = readMock();
  markAsRead = jest.fn();
  open = jest.fn();
  markAllAsRead = jest.fn();
  initialize = jest.fn();
}

describe('NotificationsPage', () => {
  let component: NotificationsPage;
  let fixture: ComponentFixture<NotificationsPage>;
  let notificationService: MockNotificationCenterService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: NotificationCenterService, useClass: MockNotificationCenterService }
      ],
      imports: [NotificationsPage]
    })
    .compileComponents();

    fixture = TestBed.createComponent(NotificationsPage);
    component = fixture.componentInstance;
    notificationService = TestBed.inject(NotificationCenterService) as unknown as MockNotificationCenterService;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display notifications from the service', () => {
    const mockNotifications: Notification[] = [
      { id: '1', title: 'Test 1', body: 'Body 1', read: false, createdAt: new Date().toISOString(), organizationId: null, destination: null },
      { id: '2', title: 'Test 2', body: 'Body 2', read: true, createdAt: new Date().toISOString(), organizationId: null, destination: null },
    ];
    notificationService.notifications.set(mockNotifications);
    fixture.detectChanges();
    const notificationElements = fixture.nativeElement.querySelectorAll('.notification-item');
    expect(notificationElements.length).toBe(mockNotifications.length);
  });

  it('opens the notification when it is clicked (QA B-02)', () => {
    const mockNotifications: Notification[] = [
      { id: '1', title: 'Test 1', body: 'Body 1', read: false, createdAt: new Date().toISOString(), organizationId: null, destination: null }
    ];
    notificationService.notifications.set(mockNotifications);
    fixture.detectChanges();
    // El elemento que se pulsa es el `<button>` de la fila, no el `<li>`: antes el `<li>` llevaba
    // `tabindex` y tres manejadores de teclado imitando un botón.
    const notificationElement = fixture.nativeElement.querySelector('.notification-hit');
    expect(notificationElement).not.toBeNull();
    notificationElement.click();
    expect(notificationService.open).toHaveBeenCalledWith(mockNotifications[0]);
  });

  it('dice que no pudo leerlas, en vez de «estás al día» (V-22)', () => {
    notificationService.read.state.set('failed');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('common.load_failed');
    expect(fixture.nativeElement.querySelector('vx-empty-state')).toBeNull();

    (fixture.nativeElement.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    // On opening, and now.
    expect(notificationService.read.load).toHaveBeenCalledTimes(2);
  });

  it('should call markAllAsRead when the "mark all as read" button is clicked', () => {
    fixture.detectChanges();
    // The control is the header action button; the spec looked for a class the template has
    // never had, so it was asserting against `null.click()` rather than the page.
    const markAllButton = fixture.nativeElement.querySelector('.ls__actions .secondary-button');
    expect(markAllButton).not.toBeNull();
    markAllButton.click();
    expect(notificationService.markAllAsRead).toHaveBeenCalled();
  });
});
