import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { companyAdministrators } from '../roles/contracts/member-access.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { LanguageCode, asDestination, destinationAddress, isPlace, matchLanguage, placeName, regionNames, type Destination, type NoticeView } from '@virtex/shared/types';
import { I18nService } from '../i18n/i18n.service';
import { currentLanguage } from '../i18n/request-locale';
import { Notification } from './entities/notification.entity';
import { PushNotificationsService } from '../push-notifications/push-notifications.service';
import { EventsGateway } from '../websockets/events.gateway';
import { PushSubscription } from '../push-notifications/entities/push-subscription.entity';
import type { MemberNotice, MemberNotices } from './contracts/member-notices.contract';

/** How many notices the bell receives: the latest, not the whole history. */
const NOTIFICATION_PAGE = 100;

@Injectable()
export class NotificationsService implements MemberNotices {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(PushSubscription)
    private readonly pushSubscriptionRepository: Repository<PushSubscription>,
    private readonly pushNotificationsService: PushNotificationsService,
    private readonly eventsGateway: EventsGateway,
    private readonly i18n: I18nService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Ask the tenant's administrators for access to a screen (QA M-09: «Solicitar permiso» opened a
   * `mailto:` with no recipient, which did nothing without a mail client and named nobody).
   *
   * Every active administrator of THIS tenant gets an in-app notification naming who asked, for what, and why. The requester is told how
   * many received it; with nobody to receive it the request is refused rather than lost.
   */
  async requestAccess(
    requester: { id: string; organizationId: string; firstName?: string | null; lastName?: string | null; email?: string | null },
    request: { path: string; screen?: string | null; reason?: string | null },
  ): Promise<{ notified: number }> {
    const administrators = await companyAdministrators(this.dataSource, requester.organizationId, requester.id);
    if (administrators.length === 0) {
      throw new BadRequestError('notifications.access_request_no_administrator');
    }

    const name = [requester.firstName, requester.lastName].filter(Boolean).join(' ') || requester.email || '';
    const reason = request.reason?.trim();
    const screen = request.screen?.trim();
    for (const administrator of administrators) {
      await this.createLocalizedNotification(administrator.id, matchLanguage(administrator.language) ?? currentLanguage() ?? 'es', {
        titleKey: 'notifications.access_request.title',
        bodyKey: reason ? 'notifications.access_request.body_with_reason' : 'notifications.access_request.body',
        params: { name, email: requester.email ?? '', path: screen ? `«${screen}»` : request.path, reason: reason ?? '' },
        // Members and roles, where the access is granted.
        destination: { type: 'settings_users' },
        organizationId: requester.organizationId,
      });
    }
    return { notified: administrators.length };
  }

  async lastSentAt(organizationId: string, titleKey: string): Promise<Date | null> {
    const last = await this.notificationRepository.findOne({
      where: { organizationId, titleKey },
      order: { createdAt: 'DESC' },
      select: ['id', 'createdAt'],
    });
    return last?.createdAt ?? null;
  }

  /**
   * Create a notification from catalogue keys.
   *
   * The keys are what the message MEANS and are stored; the rendering is made once, in the
   * recipient's language, because a web-push payload leaves the system immediately and cannot be
   * re-rendered later. Reading goes back to the keys, so a reader who changes language sees their
   * whole history change with them.
   *
   * `language` is the RECIPIENT's, resolved by the caller — not the language of whoever triggered
   * the event. A Stripe webhook has no reader at all.
   */
  async createLocalizedNotification(
    userId: string,
    language: LanguageCode,
    message: MemberNotice,
  ): Promise<NoticeView> {
    const params = message.params ?? {};
    const destination = message.destination ?? null;
    const rendered = this.renderParams(params, language);
    const title = this.i18n.translate(message.titleKey, language, rendered);
    const body = this.i18n.translate(message.bodyKey, language, rendered);

    const savedNotification = await this.notificationRepository.save(
      this.notificationRepository.create({
        userId,
        title,
        body,
        titleKey: message.titleKey,
        bodyKey: message.bodyKey,
        params,
        destinationType: destination?.type ?? null,
        destinationId: destination?.id ?? null,
        link: destination ? destinationAddress(destination) : null,
        organizationId: message.organizationId ?? null,
      }),
    );

    const notice = noticeView(savedNotification);
    this.eventsGateway.sendToUser(userId, 'new_notification', notice);

    const subscriptions = await this.pushSubscriptionRepository.find({ where: { userId } });
    for (const subscription of subscriptions) {
      await this.pushNotificationsService.sendPushNotification(
        subscription.toWebPushSubscription(),
        { title, body },
      );
    }

    return notice;
  }

  /**
   * The reader's notifications, rendered in the language of THIS request.
   *
   * Re-translated on every read rather than served as stored, so somebody who switches to English
   * sees their notification history in English too — including the ones that arrived while they
   * were reading Spanish. A row with no keys (created before notifications were localised) keeps
   * its stored text, which is all it has.
   */
  async getNotifications(userId: string, language?: LanguageCode, organizationId?: string | null): Promise<NoticeView[]> {
    const target = matchLanguage(language ?? null) ?? currentLanguage();
    // The active company's notices and the person's own; never another company's. Bounded: the
    // bell shows the latest, and a person with years of notices must not download all of them.
    const notifications = await this.notificationRepository.find({
      where: organizationId
        ? [
            { userId, organizationId },
            { userId, organizationId: IsNull() },
          ]
        : { userId },
      order: { createdAt: 'DESC' },
      take: NOTIFICATION_PAGE,
    });

    return notifications.map((notification) => {
      const view = noticeView(notification);
      if (!notification.titleKey || !notification.bodyKey) return view;
      const params = this.renderParams(notification.params ?? {}, target);
      return {
        ...view,
        title: this.i18n.translate(notification.titleKey, target, params),
        body: this.i18n.translate(notification.bodyKey, target, params),
      };
    });
  }

  /**
   * A parameter named `…Key` holds a catalogue key — `documentKey: 'approvals.document_type.vendor_bill'`
   * — and is rendered in the reader's language as the parameter without the suffix (`document`).
   * Stored as the key, so the history re-renders with the reader's language like the rest. A place
   * is kept as its city and its country's code for the same reason.
   */
  private renderParams(params: Record<string, unknown>, language: LanguageCode): Record<string, unknown> {
    const rendered: Record<string, unknown> = { ...params };
    for (const [name, value] of Object.entries(params)) {
      if (isPlace(value)) rendered[name] = placeName(value, regionNames(language));
      if (name.endsWith('Key') && name.length > 3 && typeof value === 'string') {
        rendered[name.slice(0, -3)] = this.i18n.translate(value, language);
      }
    }
    return rendered;
  }

  async markAsRead(notificationId: string, userId: string): Promise<NoticeView> {
    const notification = await this.notificationRepository.findOneOrFail({ where: { id: notificationId, userId } });
    notification.read = true;
    return noticeView(await this.notificationRepository.save(notification));
  }

  /**
   * Every notice about something that has been dealt with —a task someone else decided, a run that
   * was cancelled— is read, for everyone in the company, and stops SAYING it needs an answer: its
   * title and body are re-keyed (they are rendered from the keys on every read, with the params it
   * already has), so «espera tu acción» becomes «ya no necesita tu respuesta» in every language.
   */
  async resolveAbout(organizationId: string, destination: Destination, keys: { titleKey: string; bodyKey: string }): Promise<number> {
    const about = { destinationType: destination.type, destinationId: destination.id ?? IsNull() };
    const result = await this.notificationRepository.update({ organizationId, ...about }, { read: true, ...keys });
    return result.affected ?? 0;
  }

  async markAllAsRead(userId: string): Promise<any> {
    await this.notificationRepository.update({ userId, read: false }, { read: true });
    return { success: true };
  }
}

/** What the reader's client gets: the text, what it is about and whether it was read. Nothing of how it is kept. */
function noticeView(notification: Notification): NoticeView {
  return {
    id: notification.id,
    title: notification.title,
    body: notification.body,
    read: notification.read,
    createdAt: new Date(notification.createdAt).toISOString(),
    organizationId: notification.organizationId ?? null,
    destination: asDestination(notification.destinationType, notification.destinationId),
  };
}
