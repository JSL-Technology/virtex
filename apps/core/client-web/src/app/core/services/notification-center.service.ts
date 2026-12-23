import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { NoticeView } from '@virtex/shared/types';
import { EMPTY } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Destinations } from '../navigation/destinations.service';
import { WebSocketService } from './websocket.service';
import { PushNotificationService } from './push-notification.service';
import { environment } from '../../../environments/environment';

/** A notice as the server sends it: what it says and what it is about. */
export type Notification = NoticeView;

@Injectable({
  providedIn: 'root'
})
export class NotificationCenterService {
  private readonly apiUrl = `${environment.apiUrl}/notifications`;

  notifications = signal<Notification[]>([]);
  /** The last read of the list failed: what is held may be old, and «nothing new» is not known. */
  readonly loadFailed = signal(false);
  unreadCount = signal(0);

  private http = inject(HttpClient);
  private readonly destinations = inject(Destinations);

  private websocketService = inject(WebSocketService);

  private pushNotificationService = inject(PushNotificationService);


  constructor() {
    this.websocketService.connectionReady$.subscribe(() => {
      this.listenForNewNotifications();
    });
  }

  /** The company the shell is showing; a live notice about another one waits for a switch. */
  private activeOrganizationId: string | null = null;
  private loaded = false;

  /** Called when the active company changes: the list is that company's (QA B-02). */
  setActiveOrganization(organizationId: string | null): void {
    if (this.loaded && organizationId === this.activeOrganizationId) return;
    this.activeOrganizationId = organizationId;
    this.fetchNotifications();
  }

  initialize() {
    // The list itself is fetched by `setActiveOrganization`, which the shell calls with the
    // session's company; fetching here too would ask twice on every start.
    this.websocketService.connect();
    this.pushNotificationService.subscribeToNotifications();
  }

  fetchNotifications() {
    this.http.get<Notification[]>(this.apiUrl).subscribe({
      next: (notifications) => {
        this.loaded = true;
        this.loadFailed.set(false);
        this.notifications.set(notifications);
        this.updateUnreadCount();
      },
      // The bell is not worth an error banner: it keeps what it had and tries again next time. The
      // notifications page and the bell's panel do say it, instead of «you are all caught up».
      error: () => this.loadFailed.set(true),
    });
  }

  private listenForNewNotifications() {
    this.websocketService.listen<Notification>('new_notification').subscribe(notification => {
      if (notification.organizationId && this.activeOrganizationId && notification.organizationId !== this.activeOrganizationId) {
        return;
      }
      this.notifications.update(current => [notification, ...current.filter((n) => n.id !== notification.id)]);
      this.updateUnreadCount();
    });
  }

  markAsRead(notificationId: string) {
    this.http.post(`${this.apiUrl}/${notificationId}/read`, {}).pipe(catchError(() => EMPTY)).subscribe(() => {
      this.notifications.update(notifications =>
        notifications.map(n => n.id === notificationId ? { ...n, read: true } : n)
      );
      this.updateUnreadCount();
    });
  }

  /** A notice opens what it is about (QA B-02: the list was text that led nowhere). */
  open(notification: Notification): void {
    if (!notification.read) this.markAsRead(notification.id);
    void this.destinations.open(notification.destination);
  }

  markAllAsRead() {
    this.http.post(`${this.apiUrl}/read-all`, {}).pipe(catchError(() => EMPTY)).subscribe(() => {
      this.notifications.update(notifications =>
        notifications.map(n => ({ ...n, read: true }))
      );
      this.updateUnreadCount();
    });
  }

  private updateUnreadCount() {
    const count = this.notifications().filter(n => !n.read).length;
    this.unreadCount.set(count);
  }
}
