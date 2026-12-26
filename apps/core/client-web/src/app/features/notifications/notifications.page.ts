import { Component, ChangeDetectionStrategy, computed, inject } from '@angular/core';
import { LucideAngularModule, Check, BellOff } from 'lucide-angular';
import { NotificationCenterService, Notification } from '../../core/services/notification-center.service';

import { ListShellComponent } from '../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VxEmptyStateComponent } from '../../shared/components/feedback';

interface NotificationGroup {
  /**
   * Clave i18n del tramo temporal.
   *
   * Eran los rótulos «Hoy», «Ayer», «Esta Semana» y «Anteriores» escritos en español y usados a la
   * vez como claves de un diccionario, así que una pantalla en inglés agrupaba sus notificaciones
   * bajo encabezados en español.
   */
  periodKey: string;
  notifications: Notification[];
}

@Component({
  selector: 'app-notifications-page',
  standalone: true,
  imports: [VxEmptyStateComponent, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent],
  templateUrl: './notifications.page.html',
  styleUrls: ['./notifications.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsPage {
  notificationCenter = inject(NotificationCenterService);

  // Íconos
  protected readonly MarkAllReadIcon = Check;
  protected readonly NoNotificationsIcon = BellOff;

  notifications = this.notificationCenter.notifications;

  notificationGroups = computed(() => this.groupNotificationsByDate(this.notifications()));

  /** Sin leer. Es el número que importa: cuántas quedan por atender, no cuántas hay. */
  readonly unreadCount = computed(() => this.notifications().filter((n) => !n.read).length);

  /** Only when there is nothing older to show: a list that may be stale is better than none. */
  readonly loadError = computed(() =>
    this.notificationCenter.loadFailed() && this.notifications().length === 0 ? 'notifications.load_failed' : null,
  );

  constructor() {
    // Asked again on arrival: the shell reads the list once per company, and a page about what is
    // new has to be about now.
    this.notificationCenter.fetchNotifications();
  }

  private groupNotificationsByDate(notifications: Notification[]): NotificationGroup[] {
    const groups: Record<string, Notification[]> = {
      'notifications.today': [],
      'notifications.yesterday': [],
      'notifications.this_week': [],
      'notifications.earlier': [],
    };

    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const oneWeekAgo = new Date(today);
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

    const byDate = [...notifications].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    for (const notification of byDate) {
      const notificationDate = new Date(notification.createdAt);
      if (notificationDate.toDateString() === today.toDateString()) {
        groups['notifications.today'].push(notification);
      } else if (notificationDate.toDateString() === yesterday.toDateString()) {
        groups['notifications.yesterday'].push(notification);
      } else if (notificationDate > oneWeekAgo) {
        groups['notifications.this_week'].push(notification);
      } else {
        groups['notifications.earlier'].push(notification);
      }
    }

    return Object.keys(groups)
      .map((periodKey) => ({ periodKey, notifications: groups[periodKey] }))
      .filter((group) => group.notifications.length > 0);
  }

  /** Opens what the notice is about, and marks it read (QA B-02). */
  open(notification: Notification): void {
    this.notificationCenter.open(notification);
  }

  markAllAsRead(): void {
    this.notificationCenter.markAllAsRead();
  }
}