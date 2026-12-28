/**
 * What of a payment card may be kept (doc 15, V6b), and the checks that keep the rest out.
 *
 * The till never sees a card: the customer inserts, taps or swipes it on the payment terminal,
 * which talks to the acquirer and hands the till back an approval. What the till, the server and
 * the receipt keep is what PCI DSS lets a merchant keep without holding card data: the last four
 * digits, the card's scheme, the approval code and the terminal's reference. A full card number
 * (PAN), a track or a security code must never be written anywhere — not in a field, a log, a note
 * or a reference a cashier types.
 *
 * These checks run on the till (before anything is sent) and on the server (on every free-text field
 * of a till request), so a number keyed into the wrong box is refused, never stored.
 */

/** The Luhn (mod 10) check every payment card number passes. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Thirteen digits or more, with a space or a hyphen between any two: how cards print their number. */
const LONG_NUMBER = /\d(?:[ -]?\d){12,}/g;

/**
 * Whether `text` holds what looks like a full card number: 13–19 digits, together or grouped by
 * spaces or hyphens the way cards print them, that pass the Luhn check. A shorter run — an approval
 * code, a ticket number, the last four digits — does not count.
 */
export function containsCardNumber(text: string | null | undefined): boolean {
  if (!text) return false;
  // Runs of digits with single spaces or hyphens between them. A run is a card number when it is
  // one whole: 13–19 digits, a card's leading digit (1–6; 7–9 are not issued to payment cards) and
  // the Luhn check. A longer run is some other reference, not a card number.
  const runs = text.match(LONG_NUMBER) ?? [];
  for (const run of runs) {
    const digits = run.replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && /^[1-6]/.test(digits) && luhnValid(digits)) return true;
  }
  return false;
}

/** Whether `text` holds a magnetic-stripe track (ISO 7813): `%B<pan>^…` or `;<pan>=…`. */
export function containsTrackData(text: string | null | undefined): boolean {
  if (!text) return false;
  return /%B\d{12,19}\^/.test(text) || /;\d{12,19}=\d{4}/.test(text);
}

/** Whether `text` must not be kept: it holds a card number or a track. */
export function containsCardData(text: string | null | undefined): boolean {
  return containsCardNumber(text) || containsTrackData(text);
}

/**
 * The last four digits of a card number as a terminal reports it — whole (`4111111111111111`),
 * masked (`411111******1111`, `************1111`, `XXXX1111`) or as the four alone. Null when
 * there are not four digits at the end. The rest of the number is discarded here, at the edge.
 */
export function lastFourDigits(reported: string | null | undefined): string | null {
  if (!reported) return null;
  const match = /(\d{4})\s*$/.exec(reported.trim());
  return match ? match[1] : null;
}

/** How a receipt and a screen show the card: `•••• 1111`. */
export function maskedCard(last4: string): string {
  return `•••• ${last4}`;
}

/**
 * A text from a terminal or a cashier made safe to keep: any card number or track in it is replaced
 * by its last four digits behind a mask, and control characters are dropped. For the messages a
 * terminal prints ("APROBADA", "TARJETA VENCIDA"), which the till shows and may log.
 */
export function withoutCardData(text: string | null | undefined, maxLength = 120): string {
  if (!text) return '';
  let clean = Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : char;
  }).join('');
  clean = clean.replace(/%B\d{12,19}\^[^?]*\??/g, '[track]').replace(/;\d{12,19}=[^?]*\??/g, '[track]');
  clean = clean.replace(LONG_NUMBER, (run) => {
    const digits = run.replace(/[ -]/g, '');
    return containsCardNumber(digits) ? maskedCard(digits.slice(-4)) : run;
  });
  return clean.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}
