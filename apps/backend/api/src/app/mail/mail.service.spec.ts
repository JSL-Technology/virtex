import { environmentWith } from '../config/testing/environment';
import { parseDuration } from '../config/duration';
import { FrontendUrlService } from './frontend-url.service';
import { MailJob } from './mail.queue';
import { MailService } from './mail.service';

/**
 * How long a link works is said as it is. The time was read off the text of the setting, so a
 * deployment that wrote «1h30m» told people their link lasted one minute.
 */
describe('the time a letter says its link works', () => {
  const said = async (written: string) => {
    const queued: MailJob[] = [];
    const config = environmentWith({ FRONTEND_URL: 'https://app.virtex.test' });
    const mail = new MailService({ add: async (_: string, job: MailJob) => queued.push(job) } as never, config, new FrontendUrlService(config));
    await mail.sendPasswordResetEmail({ email: 'ana@x.test', firstName: 'Ana', preferredLanguage: 'es' } as never, 'token', parseDuration(written));
    return queued[0].context['expiration'];
  };

  it.each([
    ['15m', { count: 15, unitKey: 'time.minutes' }],
    ['1h30m', { count: 90, unitKey: 'time.minutes' }],
    ['90m', { count: 90, unitKey: 'time.minutes' }],
    ['2h', { count: 2, unitKey: 'time.hours' }],
    ['36h', { count: 36, unitKey: 'time.hours' }],
    ['2d', { count: 2, unitKey: 'time.days' }],
    // Below a minute there is nothing to say in minutes but one.
    ['20s', { count: 1, unitKey: 'time.minutes' }],
  ])('%s', async (written, expected) => {
    expect(await said(written)).toEqual(expected);
  });
});
