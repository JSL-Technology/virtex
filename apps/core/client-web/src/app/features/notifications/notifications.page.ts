import { Component, ChangeDetectionStrategy, computed, inject } from '@angular/core';
import { LucideAngularModule, Check, BellOff } from 'lucide-angular';
import { NotificationCenterService, Notification } from '../../core/services/notification-center.service';

import { ListShellComponent } from '../../shared/components/gestures';
import { daysBetween } from '@virtex/shared/formats';
import { TranslateModule, FORMAT_PIPES, LocaleStore } from '@virtex/shared/ui-i18n';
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
  private readonly locale = inject(LocaleStore);

  // Íconos
  protected readonly MarkAllReadIcon = Check;
  protected readonly NoNotificationsIcon = BellOff;

  notifications = this.notificationCenter.notifications;

  notificationGroups = computed(() => this.groupNotificationsByDate(this.notifications()));

  /** Sin leer. Es el número que importa: cuántas quedan por atender, no cuántas hay. */
  readonly unreadCount = computed(() => this.notifications().filter((n) => !n.read).length);

  constructor() {
    // Asked again on arrival: the shell reads the list once per company, and a page about what is
    // new has to be about now.
    this.notificationCenter.read.load();
  }

  private groupNotificationsByDate(notifications: Notification[]): NotificationGroup[] {
    const groups: Record<string, Notification[]> = {
      'notifications.today': [],
      'notifications.yesterday': [],
      'notifications.this_week': [],
      'notifications.earlier': [],
    };

    const today = this.locale.today();

    const byDate = [...notifications].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    for (const notification of byDate) {
      const daysAgo = daysBetween(this.locale.today(new Date(notification.createdAt)), today);
      if (daysAgo <= 0) {
        groups['notifications.today'].push(notification);
      } else if (daysAgo === 1) {
        groups['notifications.yesterday'].push(notification);
      } else if (daysAgo < 7) {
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