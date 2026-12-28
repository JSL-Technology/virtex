import * as Joi from 'joi';
import { byEnvironment, developmentDefault, flag, given, optionalInDevelopment, perhaps } from '../variable';

/** Outgoing and incoming mail. */
export const MAIL_VARIABLES = {
  MAIL_HOST: perhaps(
    'The outgoing mail server. Required in a deployment: signing up asks for a code sent by e-mail. Unset in ' +
      'development: the messages are written to a folder.',
    optionalInDevelopment(),
    'smtp.example.com',
  ),
  MAIL_PORT: given('The port of the SMTP server.', Joi.number().port().default(587)),
  MAIL_SECURE: given('Encrypt the mail connection from the first byte (port 465). Port 587 encrypts after greeting and leaves this off.', flag(false)),
  MAIL_USER: perhaps('The user of the SMTP server.', optionalInDevelopment()),
  MAIL_PASSWORD: perhaps('The password of MAIL_USER.', optionalInDevelopment()),
  MAIL_FROM_ADDRESS: given(
    'The address the product writes from.',
    // The product is Virtex: the sender read «no-reply@virtex.local» to every recipient (CG-30).
    byEnvironment(Joi.string().email({ tlds: false }).default('no-reply@virtex.local'), Joi.string().email().required()),
  ),
  MAIL_FROM_NAME: given('The name the product writes with.', developmentDefault('Virtex')),
  SUPPORT_EMAIL: perhaps('Where customers write for help, on the Contact page and in the legal texts. Unset: MAIL_FROM_ADDRESS.', Joi.string().email()),
  MAIL_OUTBOX_DIR: given('Where development writes the e-mails when MAIL_HOST is unset.', Joi.string().default('tmp/mail-outbox')),
  INBOUND_MAIL_DOMAIN: perhaps(
    'The domain that receives supplier bills and customer orders by e-mail (`bills+…@domain`). Unset: those addresses are not shown.',
    Joi.string().hostname(),
    'mail.example.com',
  ),
  INBOUND_MAIL_WEBHOOK_SECRET: perhaps('What the mail receiver signs what it posts with, 32 characters at least. Without it everything is refused.', Joi.string().min(32)),
  VAPID_PUBLIC_KEY: perhaps('The public key of the notices the browser shows with the product closed (VAPID): the three together or none. `npx web-push generate-vapid-keys`.', Joi.string()),
  VAPID_PRIVATE_KEY: perhaps('The private key of the browser notices (VAPID).', Joi.string()),
  VAPID_SUBJECT: perhaps(
    'Who the browser companies write to about those notices: `mailto:` and an address, or an https page.',
    Joi.string().pattern(/^(mailto:.+@.+\..+|https:\/\/.+)$/),
    'mailto:operations@example.com',
  ),
};
