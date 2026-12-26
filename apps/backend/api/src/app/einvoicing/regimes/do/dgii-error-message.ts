/**
 * What the DGII said, whatever shape it said it in.
 *
 * Its services do not answer errors one way. Seen in production, and collected by the issuers who
 * met them (the `dgii-ecf` SDK's `extractDgiiErrorMessage`, v1.8.5, documents the same set):
 *
 * - a bare string, sometimes a JSON document served as `text/plain`: «El RNC … del certificado no
 *   está delegado para realizar transacciones.»;
 * - `{ mensaje }`, `{ message }`, `{ error }`, `{ estado }` with nothing else;
 * - `{ mensajes: [{ valor, codigo }] }`, or `mensajes` as plain strings;
 * - ASP.NET `ProblemDetails` (`title`, `detail`) and ModelState (`errors: { campo: [mensajes] }`);
 * - a buffered body, and an HTML error page from a gateway in front of the service.
 *
 * Reading only `mensajes` turned the first of those — the one that tells the taxpayer exactly what
 * to fix — into an empty list and a log line that said `HTTP 400`.
 */

import { FiscalCredentialsRefusedError } from '../fiscal-regime.types';

/**
 * The DGII refused the taxpayer's credentials — a certificate not delegated for the RNC, not valid
 * for it, an RNC not authorized as an electronic issuer. A configuration to fix, never an outage to
 * wait out and never a verdict on a document: the outbox shows it to the tenant as configuration.
 */
export class DgiiCredentialsRefusedError extends FiscalCredentialsRefusedError {
  constructor(messages: readonly string[]) {
    super('einvoicing.do.authority_refused_credentials', messages, 'DO');
  }
}

/** Longest message kept from a body that is not one: an HTML page, a dump. */
const MAX_LENGTH = 500;

export function dgiiMessages(body: unknown): string[] {
  const out: string[] = [];
  collect(body, out, new Set());
  return [...new Set(out.map(clean).filter((text) => text.length > 0))];
}

/**
 * The code the DGII sent beside each of its messages, by the message's text as `dgiiMessages` reads
 * it: `mensajes: [{ valor, codigo }]` in the answers of reception and of the result of a trackId
 * (*Descripción Técnica Servicios DGII*, pág. 16 and 24). The DGII publishes no catalogue of those
 * codes — its examples show `"codigo": "string"` and `0` — so they are kept as evidence, as they
 * came, and never read for a meaning.
 */
export function dgiiMessageCodes(body: unknown): Record<string, string> {
  const codes: Record<string, string> = {};
  collectCodes(body, codes, new Set());
  return codes;
}

/**
 * True when the DGII refused the CREDENTIALS rather than the document: the certificate's holder is
 * not delegated for the RNC, the certificate is not valid for it, or the RNC is not an authorized
 * electronic issuer. Nothing about the document can fix it and retrying will not either; it is the
 * tenant's configuration, and it has to be told as such.
 */
export function isCredentialRefusal(messages: readonly string[]): boolean {
  return messages.some((message) =>
    /no\s+est[aá]\s+delegado|certificado\s+(?:no\s+(?:es\s+)?v[aá]lido|vencido|revocado|no\s+corresponde|no\s+admitido)|no\s+(?:est[aá]\s+)?autorizado\s+(?:como|a\s+(?:emitir|realizar))|no\s+es\s+(?:un\s+)?(?:emisor|contribuyente)\s+electr[oó]nico/i.test(
      message,
    ),
  );
}

/**
 * True when the DGII refused a document because it already holds one for the same e-NCF — «envío
 * duplicado», «ya fue recibido», «secuencia ya utilizada» (audit 2026-12-13, H-02).
 *
 * Such an answer says nothing about the FIRST document: it may have been accepted, rejected or still
 * be in process, and it may be this very document sent before a timeout. Recorded as a rejection it
 * invited the tenant to reissue a sale the DGII holds as valid; it is reconciled instead.
 */
export function isDuplicateSubmission(messages: readonly string[]): boolean {
  return messages.some((message) =>
    /duplicad|ya\s+(?:fue|ha\s+sido|hab[ií]a\s+sido|se\s+encuentra)\s+(?:recibid|registrad|enviad|utilizad|aceptad|presentad)|ya\s+existe|previamente\s+(?:recibid|registrad|enviad)|secuencia\s+ya\s+(?:fue\s+)?utilizada/i.test(
      message,
    ),
  );
}

/** True when the body is a gateway's HTML page, which is never the DGII's verdict on a document. */
export function isHtmlBody(body: unknown): boolean {
  const text = typeof body === 'string' ? body : Buffer.isBuffer(body) ? body.toString('utf8') : null;
  return text !== null && /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text);
}

function collect(value: unknown, out: string[], seen: Set<unknown>): void {
  if (value === null || value === undefined) return;
  if (Buffer.isBuffer(value)) return collect(value.toString('utf8'), out, seen);
  if (typeof value === 'string') return collectText(value, out, seen);
  if (typeof value === 'number' || typeof value === 'boolean') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) collect(entry, out, seen);
    return;
  }
  if (typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const field = (name: string): unknown => {
    const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === name);
    return key === undefined ? undefined : record[key];
  };

  const mensajes = field('mensajes');
  if (Array.isArray(mensajes)) {
    for (const entry of mensajes) {
      if (typeof entry === 'string') collectText(entry, out, seen);
      else if (entry && typeof entry === 'object') {
        const item = entry as Record<string, unknown>;
        const text = item['valor'] ?? item['Valor'] ?? item['mensaje'] ?? item['Mensaje'] ?? item['message'];
        if (typeof text === 'string') collectText(text, out, seen);
      }
    }
  }
  for (const name of ['mensaje', 'message', 'error', 'error_description', 'detail', 'title']) {
    const text = field(name);
    if (typeof text === 'string') collectText(text, out, seen);
    else if (text && typeof text === 'object') collect(text, out, seen);
  }
  // ModelState: `errors: { campo: ['mensaje', …] }`.
  const errors = field('errors');
  if (errors && typeof errors === 'object' && !Array.isArray(errors)) {
    for (const [name, list] of Object.entries(errors as Record<string, unknown>)) {
      for (const text of Array.isArray(list) ? list : [list]) {
        if (typeof text === 'string') out.push(name && name !== '$' ? `${name}: ${text}` : text);
      }
    }
  } else if (Array.isArray(errors)) {
    collect(errors, out, seen);
  }
  // A verdict with no message of its own still says something: `{ estado: 'TrackId no encontrado.' }`.
  if (out.length === 0) {
    const estado = field('estado');
    if (typeof estado === 'string' && /no\s+encontrad|error|inv[aá]lid|no\s+v[aá]lid/i.test(estado)) out.push(estado);
  }
}

function collectCodes(value: unknown, codes: Record<string, string>, seen: Set<unknown>): void {
  if (value === null || value === undefined || typeof value !== 'object' || Buffer.isBuffer(value) || seen.has(value)) {
    // JSON served as text/plain carries its codes too.
    const text = typeof value === 'string' ? value.trim() : Buffer.isBuffer(value) ? value.toString('utf8').trim() : null;
    if (text && /^[[{]/.test(text)) {
      try {
        collectCodes(JSON.parse(text) as unknown, codes, seen);
      } catch {
        // Not JSON: a message carries no code.
      }
    }
    return;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) collectCodes(entry, codes, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === 'mensajes');
  const mensajes = key === undefined ? undefined : record[key];
  if (!Array.isArray(mensajes)) return;
  for (const entry of mensajes) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const text = item['valor'] ?? item['Valor'] ?? item['mensaje'] ?? item['Mensaje'] ?? item['message'];
    const code = item['codigo'] ?? item['Codigo'] ?? item['code'];
    if (typeof text !== 'string' || (typeof code !== 'string' && typeof code !== 'number')) continue;
    const said = clean(text);
    const written = String(code).trim();
    if (said && written && !(said in codes)) codes[said] = written;
  }
}

function collectText(text: string, out: string[], seen: Set<unknown>): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  // JSON served as text/plain, or JSON quoted inside a string.
  if (/^[[{"]/.test(trimmed)) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === 'string') return collectText(parsed, out, seen);
      const before = out.length;
      collect(parsed, out, seen);
      if (out.length > before) return;
    } catch {
      // Not JSON: it is the message.
    }
  }
  if (isHtmlBody(trimmed)) {
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(trimmed)?.[1];
    const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(trimmed)?.[1];
    const summary = (title || heading || trimmed.replace(/<[^>]+>/g, ' ')).trim();
    out.push(summary);
    return;
  }
  out.push(trimmed);
}

function clean(text: string): string {
  const collapsed = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return collapsed.length > MAX_LENGTH ? `${collapsed.slice(0, MAX_LENGTH)}…` : collapsed;
}
