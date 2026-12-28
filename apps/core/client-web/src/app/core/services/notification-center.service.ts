import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { NoticeView } from '@virtex/shared/types';
import { EMPTY } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Destinations } from '../navigation/destinations.service';
import { WebSocketService } from './websocket.service';
import { PushNotificationService } from './push-notification.service';
import { environment } from '../../../environments/environment';
import { refreshable } from '../http/reads/refreshable';

/** A notice as the server sends it: what it says and what it is about. */
export type Notification = NoticeView;

@Injectable({
  providedIn: 'root'
})
export class NotificationCenterService {
  private readonly apiUrl = `${environment.apiUrl}/notifications`;

  /** The company the shell is showing; a live notice about another one waits for a switch. */
  private readonly company = signal<string | null>(null);
  /** The list is that company's (QA B-02). */
  readonly read = refreshable(() => this.http.get<Notification[]>(this.apiUrl), { about: this.company });
  readonly notifications = computed<Notification[]>(() => this.read.value() ?? []);
  readonly unreadCount = computed(() => this.notifications().filter((notice) => !notice.read).length);

  private readonly http = inject(HttpClient);
  private readonly destinations = inject(Destinations);
  private readonly websocketService = inject(WebSocketService);
  private readonly pushNotificationService = inject(PushNotificationService);

  constructor() {
    this.listenForNewNotifications();
    // What was told while the window was not connected is in the list, and nowhere else.
    this.websocketService.connectionReady$.subscribe(() => this.read.reload());
  }

  /** Called when the active company changes. */
  setActiveOrganization(organizationId: string | null): void {
    if (organizationId === this.company()) return this.read.ensure();
    this.company.set(organizationId);
    this.read.load();
  }

  initialize() {
    // The list itself is fetched by `setActiveOrganization`, which the shell calls with the
    // session's company; fetching here too would ask twice on every start.
    this.websocketService.connect();
    this.pushNotificationService.subscribeToNotifications();
  }

  private listenForNewNotifications() {
    this.websocketService.listen('new_notification').subscribe((notice) => {
      if (notice.organizationId && this.company() && notice.organizationId !== this.company()) return;
      // With no list to add it to, the whole list is asked for, and this one comes in it.
      if (this.read.value()) this.read.update((held) => [notice, ...held.filter(({ id }) => id !== notice.id)]);
      else this.read.load();
    });
  }

  markAsRead(notificationId: string) {
    this.http.post(`${this.apiUrl}/${notificationId}/read`, {}).pipe(catchError(() => EMPTY)).subscribe(() => {
      this.read.update((held) => held.map((notice) => (notice.id === notificationId ? { ...notice, read: true } : notice)));
    });
  }

  /** A notice opens what it is about (QA B-02: the list was text that led nowhere). */
  open(notification: Notification): void {
    if (!notification.read) this.markAsRead(notification.id);
    void this.destinations.open(notification.destination);
  }

  markAllAsRead() {
    this.http.post(`${this.apiUrl}/read-all`, {}).pipe(catchError(() => EMPTY)).subscribe(() => {
      this.read.update((held) => held.map((notice) => ({ ...notice, read: true })));
    });
  }
}
