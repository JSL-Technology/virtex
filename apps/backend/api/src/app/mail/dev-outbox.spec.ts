import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { devOutboxEnabled, saveToDevOutbox } from './dev-outbox';
import { environmentWith } from '../config/testing/environment';

/**
 * Without SMTP a developer could not read the code signup e-mails, so signup could not be finished
 * locally. The development mailbox keeps the message; these tests pin when it applies and what it
 * writes.
 */
describe('development mailbox', () => {
  it('applies in development when no SMTP server is configured', () => {
    expect(devOutboxEnabled(environmentWith({ NODE_ENV: 'development' }))).toBe(true);
  });

  it('never replaces a configured SMTP server', () => {
    expect(devOutboxEnabled(environmentWith({ NODE_ENV: 'development', MAIL_HOST: 'smtp.example.com' }))).toBe(false);
  });

  it('never applies to a deployment: it has a server, or it does not start', () => {
    const deployment = environmentWith({ NODE_ENV: 'production' });
    expect(devOutboxEnabled(deployment)).toBe(false);
    expect(() => deployment.get('MAIL_HOST')).toThrow(/MAIL_HOST/);
  });

  it('writes the rendered message, so the code in it can be read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'outbox-'));
    try {
      const info = {
        message: JSON.stringify({ subject: 'Confirma tu correo', html: '<p>Código: 948071</p>', to: [{ address: 'a@b.do' }] }),
      };
      const file = saveToDevOutbox(info, dir, new Date('2026-10-11T01:00:00Z'));
      expect(file).toMatch(/confirma-tu-correo\.html$/);
      expect(readFileSync(file as string, 'utf8')).toContain('948071');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
