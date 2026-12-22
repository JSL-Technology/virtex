import { ConfigService } from '@nestjs/config';
import { MailTransport } from './mail-transport';

/** The message as nodemailer would hand it to a server: the development transport serialises it. */
describe('MailTransport', () => {
  const config = (values: Record<string, unknown> = {}) =>
    ({
      get: (key: string, fallback?: unknown) => ({ MAIL_FROM_ADDRESS: 'no-reply@virtex.test', ...values })[key] ?? fallback,
    }) as unknown as ConfigService;
  const sent = async (transport: MailTransport, message: Parameters<MailTransport['send']>[0]) => {
    const info = (await transport.send(message)) as { message: string };
    return JSON.parse(info.message) as Record<string, unknown>;
  };
  const MESSAGE = { to: 'cliente@x.test', subject: 'Factura', html: '<p>Hola</p>' };

  it('sends from the platform when the message names no sender, and from the one it names otherwise', async () => {
    const transport = new MailTransport(config({ MAIL_FROM_NAME: 'Virtex' }));
    await expect(sent(transport, MESSAGE)).resolves.toMatchObject({ from: { address: 'no-reply@virtex.test', name: 'Virtex' }, html: MESSAGE.html });
    await expect(sent(transport, { ...MESSAGE, from: '"Caribe SRL" <no-reply@virtex.test>' })).resolves.toMatchObject({
      from: { address: 'no-reply@virtex.test', name: 'Caribe SRL' },
    });
  });

  it('attaches the bytes it is given', async () => {
    const message = await sent(new MailTransport(config()), {
      ...MESSAGE,
      attachments: [{ filename: 'E310000000001.pdf', content: Buffer.from('%PDF'), contentType: 'application/pdf' }],
    });
    expect(message['attachments']).toEqual([expect.objectContaining({ filename: 'E310000000001.pdf', content: Buffer.from('%PDF').toString('base64') })]);
  });

  /** Whoever writes to the queue does not get to mail out a file of the server. */
  it('never reads an attachment from a path or a URL', async () => {
    const transport = new MailTransport(config());
    const attachments = [{ filename: 'x', path: __filename, contentType: 'text/plain' }] as never;
    await expect(transport.send({ ...MESSAGE, attachments })).rejects.toThrow(/File access rejected/);
  });
});
