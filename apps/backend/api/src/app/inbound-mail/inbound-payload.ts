import { createHmac, timingSafeEqual } from 'crypto';
import { fileNameOf } from '@virtex/shared/formats';
import type { SkippedInboundAttachment } from './entities/inbound-message.entity';

/**
 * The webhook's wire format, and how it is authenticated.
 *
 * Whatever receives the mail (an SES rule with a small function, Postmark, SendGrid's inbound
 * parse, a self-hosted Postfix pipe) posts one JSON document per message:
 *
 *   { "to": ["bills+TOKEN@in.example.com"], "from": "Ana <ana@supplier.com>", "subject": "…",
 *     "messageId": "<…@mail>", "text": "…", "html": "…",
 *     "authentication": { "spf": "pass", "dkim": "pass" },
 *     "attachments": [{ "fileName": "…", "contentType": "application/pdf", "contentBase64": "…" }] }
 *
 * signed in the `x-virtex-signature` header as `t=<unix seconds>,v1=<hex HMAC-SHA256 of
 * "<t>.<raw body>">` with INBOUND_MAIL_WEBHOOK_SECRET. The timestamp makes a captured request
 * useless five minutes later; the HMAC over the exact bytes makes it impossible to alter.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
/** Attachments a message keeps: the first ones its mailbox accepts (`UPLOAD_POLICIES.inboundMail`). */
export const MAX_ATTACHMENTS = 10;
/**
 * Attachments of one message that are decoded and judged at all. Beyond them a message is not a
 * supplier or a customer writing to a company, and the rest are only named, as not kept.
 */
export const MAX_EXAMINED_ATTACHMENTS = 30;
export const MAX_TEXT_CHARS = 20_000;

export function signPayload(secret: string, timestamp: number, rawBody: Buffer | string): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

/** Whether the header proves the body came from our receiver, now. */
export function verifySignature(secret: string, header: string | undefined, rawBody: Buffer, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((part) => part.trim().split('=', 2) as [string, string]));
  const timestamp = Number(parts['t']);
  const given = parts['v1'];
  if (!Number.isFinite(timestamp) || !given || !/^[0-9a-f]{64}$/i.test(given)) return false;
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signPayload(secret, timestamp, rawBody), 'hex');
  const actual = Buffer.from(given, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * An attachment as it arrived. The type the sender declared is not carried at all: what the
 * attachment is, and whether it is kept, is decided by its bytes (`InboundMailService.receive`).
 * A PDF declared as `application/octet-stream` — as many mail programs send one — is a PDF.
 */
export interface ParsedAttachment {
  fileName: string;
  buffer: Buffer;
}

export interface ParsedInboundMail {
  recipients: string[];
  from: string;
  fromName: string | null;
  subject: string;
  messageId: string;
  text: string;
  /** The first `MAX_EXAMINED_ATTACHMENTS` attachments, to be judged. */
  attachments: ParsedAttachment[];
  /** Attachments beyond those, named only: never decoded, never kept. */
  skipped: SkippedInboundAttachment[];
  /** The receiver's own SPF/DKIM verdicts, when it gives them. A failing one means a forged sender. */
  authenticated: boolean | null;
}

/** The address and display name of a `From` header: `Ana Pérez <ana@x.com>` or `ana@x.com`. */
export function parseAddress(raw: string): { address: string; name: string | null } {
  const text = (raw ?? '').trim();
  const angle = text.match(/^(.*)<([^>]+)>\s*$/);
  const address = (angle ? angle[2] : text).trim().toLowerCase();
  const name = angle ? angle[1].trim().replace(/^"|"$/g, '').trim() || null : null;
  return { address, name };
}

/** The token in `bills+TOKEN@domain`, if the address is on our domain. */
export function tokenOf(recipient: string, domain: string | null): string | null {
  const { address } = parseAddress(recipient);
  const match = address.match(/^[a-z]+\+([a-z0-9_-]{16,64})@(.+)$/i);
  if (!match) return null;
  if (domain && match[2].toLowerCase() !== domain.toLowerCase()) return null;
  return match[1];
}

/**
 * HTML reduced to readable text, for a body that came only as HTML. Text to read — shown escaped,
 * handed to a reader — never markup to render, so it is not a sanitizer.
 */
export function htmlToText(html: string): string {
  const text = html
    // An end tag may carry whitespace before its `>` (`</script >`), and a browser still ends there.
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeCharacterReferences(text)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/** The named references a mail body uses for text; any other name is left as written. */
const NAMED_REFERENCES: Readonly<Record<string, string>> = { nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Character references decoded in ONE pass, so what one produces is never decoded again:
 * `&amp;lt;` is how a writer shows the text `&lt;`, and reads `&lt;` — decoding `&amp;` first and
 * then `&lt;` turned it into `<`.
 */
function decodeCharacterReferences(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_REFERENCES[name] ?? whole;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? '', 16);
    const scalar = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return scalar ? String.fromCodePoint(code) : whole;
  });
}

/** Validates and normalises the posted document. Throws on a document that is not a message. */
export function parseInboundMail(body: unknown): ParsedInboundMail {
  if (!body || typeof body !== 'object') throw new Error('not an object');
  const raw = body as Record<string, unknown>;
  const recipients = (Array.isArray(raw['to']) ? raw['to'] : [raw['to']]).filter((value): value is string => typeof value === 'string' && value.length < 400);
  const from = typeof raw['from'] === 'string' ? parseAddress(raw['from']) : null;
  if (!recipients.length || !from?.address.includes('@')) throw new Error('missing to/from');
  const messageId = typeof raw['messageId'] === 'string' && raw['messageId'].trim() ? raw['messageId'].trim().slice(0, 255) : null;
  if (!messageId) throw new Error('missing messageId');
  const text = typeof raw['text'] === 'string' && raw['text'].trim() ? raw['text'] : typeof raw['html'] === 'string' ? htmlToText(raw['html']) : '';
  const auth = raw['authentication'] as Record<string, unknown> | undefined;
  const verdicts = auth ? [auth['spf'], auth['dkim']].filter((value): value is string => typeof value === 'string').map((value) => value.toLowerCase()) : [];
  const attachments: ParsedAttachment[] = [];
  const skipped: ParsedInboundMail['skipped'] = [];
  const entries = (Array.isArray(raw['attachments']) ? raw['attachments'] : []).filter(
    (item): item is Record<string, unknown> => !!item && typeof item === 'object',
  );
  for (const entry of entries.slice(0, MAX_EXAMINED_ATTACHMENTS)) {
    const fileName = fileNameOf(typeof entry['fileName'] === 'string' ? entry['fileName'] : undefined, 'last');
    const content = typeof entry['contentBase64'] === 'string' ? entry['contentBase64'] : '';
    attachments.push({ fileName, buffer: Buffer.from(content, 'base64') });
  }
  // Named, as far as a list a person reads goes; never decoded.
  for (const entry of entries.slice(MAX_EXAMINED_ATTACHMENTS, 2 * MAX_EXAMINED_ATTACHMENTS)) {
    skipped.push({ fileName: fileNameOf(typeof entry['fileName'] === 'string' ? entry['fileName'] : undefined, 'last'), reason: 'count' });
  }
  return {
    recipients,
    from: from.address.slice(0, 320),
    fromName: from.name?.slice(0, 200) ?? null,
    subject: typeof raw['subject'] === 'string' ? raw['subject'].replace(/[\r\n]+/g, ' ').slice(0, 500) : '',
    messageId,
    text: text.slice(0, MAX_TEXT_CHARS),
    attachments,
    skipped,
    authenticated: verdicts.length ? verdicts.every((verdict) => verdict === 'pass') : null,
  };
}

/** Whether a sender may write to a mailbox: any, or one listed (an address, or `@domain`). */
export function senderAllowed(sender: string, allowed: string[]): boolean {
  if (!allowed.length) return true;
  const address = sender.toLowerCase();
  return allowed.some((rule) => {
    const value = rule.trim().toLowerCase();
    return value.startsWith('@') ? address.endsWith(value) : address === value;
  });
}
