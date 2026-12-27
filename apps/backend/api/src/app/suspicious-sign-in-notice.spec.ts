import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { announce } from './common/events/domain-event';
import { MailService } from './mail/mail.service';
import { NotificationsService } from './notifications/notifications.service';
import { SecurityNotificationsListener } from './notifications/listeners/security-notifications.listener';
import { SUSPICIOUS_SIGN_IN, type SuspiciousSignInEvent } from './auth/events/auth.events';
import { SuspiciousSignInEmailListener } from './auth/listeners/suspicious-sign-in-email.listener';

const EVENT: SuspiciousSignInEvent = {
  userId: 'user-1',
  person: { email: 'qa@example.test', firstName: 'QA', preferredLanguage: 'pt' },
  place: { city: 'Madrid', country: 'ES' },
  previousPlace: { city: 'Santo Domingo', country: 'DO' },
  at: new Date('2026-12-27T12:00:00Z'),
};

/** Over the application's own bus: `security.suspicious_login` was announced for months and nobody was on it (FU-05). */
describe('whoever owns the account learns of a suspicious sign-in', () => {
  async function tell(over: { mail?: jest.Mock; bell?: jest.Mock } = {}) {
    const mail = over.mail ?? jest.fn(async () => undefined);
    const bell = over.bell ?? jest.fn(async () => undefined);
    const module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        SuspiciousSignInEmailListener,
        SecurityNotificationsListener,
        { provide: MailService, useValue: { sendSuspiciousSignInEmail: mail } },
        { provide: NotificationsService, useValue: { createLocalizedNotification: bell } },
      ],
    }).compile();
    await module.init();
    announce(module.get(EventEmitter2), SUSPICIOUS_SIGN_IN, EVENT);
    await new Promise(setImmediate);
    await module.close();
    return { mail, bell };
  }

  it('by e-mail, at the address of the account, and in the bell, in their language', async () => {
    const { mail, bell } = await tell();
    expect(mail).toHaveBeenCalledWith(EVENT.person, { place: EVENT.place, previousPlace: EVENT.previousPlace, at: EVENT.at });
    expect(bell).toHaveBeenCalledWith('user-1', 'pt', {
      titleKey: 'notifications.suspicious_sign_in.title',
      bodyKey: 'notifications.suspicious_sign_in.body',
      params: { place: EVENT.place, previousPlace: EVENT.previousPlace },
      destination: { type: 'settings_account_security' },
    });
  });

  it('one way failing does not silence the other', async () => {
    const down = () => jest.fn(async () => Promise.reject(new Error('caído')));
    expect((await tell({ mail: down() })).bell).toHaveBeenCalled();
    expect((await tell({ bell: down() })).mail).toHaveBeenCalled();
  });
});
