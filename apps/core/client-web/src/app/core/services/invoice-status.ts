import type { InvoiceStatusValue, UnreceivedCauseValue } from '@virtex/shared/types';
import { DocumentTone } from '../../shared/components/gestures';

/**
 * How an invoice's stored status is shown: its catalogue key, its badge class and its tone.
 *
 * ## Why this is one table and not three
 *
 * The ledger stores the status as an English phrase — `Partially Paid`, `Credit Note` — and every
 * screen that had to show it wrote its own translation of that phrase into a catalogue key. There
 * were three such maps, and they had already diverged: the list's fell back to
 * `invoices.list.status_filter` for anything it did not recognise, which is the word "Estado" itself, so
 * every DRAFT invoice in the register carried a badge reading **Status**. The catalogue had the
 * right entry, `invoices.status.draft`, the whole time; nothing pointed at it.
 *
 * A status the client has not been taught about now shows as itself rather than as a label that
 * looks deliberate, because an unknown value must be visible, not disguised.
 */
const STATUS: Record<InvoiceStatusValue, { key: string; badge: string; tone: DocumentTone }> = {
  Draft: { key: 'invoices.status.draft', badge: 'draft', tone: 'draft' },
  Pending: { key: 'invoices.status.pending', badge: 'pending', tone: 'warning' },
  Paid: { key: 'invoices.status.paid', badge: 'paid', tone: 'ok' },
  'Partially Paid': {
    key: 'invoices.status.partially_paid',
    badge: 'partially-paid',
    tone: 'warning',
  },
  Void: { key: 'invoices.status.void', badge: 'void', tone: 'danger' },
  'Credit Note': { key: 'invoices.status.credit_note', badge: 'credit-note', tone: 'neutral' },
};

/** The catalogue key for a stored status, or the status itself when it is not one we know. */
export function invoiceStatusKey(status: InvoiceStatusValue | string | null | undefined): string {
  if (!status) return 'common.not_recorded';
  return STATUS[status as InvoiceStatusValue]?.key ?? status;
}

/** The badge modifier, so the same status is the same colour in every list. */
export function invoiceStatusClass(status: InvoiceStatusValue | string | null | undefined): string {
  if (!status) return 'unknown';
  return STATUS[status as InvoiceStatusValue]?.badge ?? 'unknown';
}

/** Semantic, never decorative: the tone says whether the document still admits work. */
export function invoiceStatusTone(status: InvoiceStatusValue | string | null | undefined): DocumentTone {
  if (!status) return 'neutral';
  return STATUS[status as InvoiceStatusValue]?.tone ?? 'neutral';
}

/**
 * The stored statuses under which a document the authority holds nothing valid for still shows as
 * its status: a draft has no number, and an annulled document already left every book the
 * authority reads. The server filters by the same rule (`STATUSES_WITHOUT_STANDING`).
 */
const STANDLESS: readonly string[] = ['Draft', 'Void'];

/** The register's filter value for the documents without fiscal validity (QA-20). */
export const WITHOUT_FISCAL_VALIDITY = 'WithoutFiscalValidity' as const;

/** How a document stands, as a screen shows it: its label, its tone, and why, when it is not its status. */
export interface InvoiceStanding {
  key: string;
  tone: DocumentTone;
  /** The catalogue key of why, where the label is not the stored status; it takes `{{authority}}`. */
  reasonKey: string | null;
}

/**
 * Where a document stands: its stored status, unless the authority holds no valid document for it
 * (QA-20).
 *
 * In the QA run the authority rejected E310000000004, and its header and the register still read
 * «Por cobrar», the badge of any sale on the books, beside a card that said it had to be reissued
 * or annulled. A rejected document, or one the authority never received, is not a valid
 * comprobante, whatever is owed on it: that is what a reader has to see first, because it governs
 * what can be done with it. What it still owes is in its balance, unchanged.
 */
export function invoiceStanding(invoice: {
  status: InvoiceStatusValue | string | null | undefined;
  fiscalCause?: UnreceivedCauseValue | null;
}): InvoiceStanding {
  const cause = invoice.fiscalCause ?? null;
  if (cause && invoice.status && !STANDLESS.includes(invoice.status)) {
    return {
      key: 'invoices.status.no_fiscal_validity',
      tone: 'danger',
      reasonKey: cause === 'REJECTED' ? 'invoices.status.no_fiscal_validity_rejected' : 'invoices.status.no_fiscal_validity_never_delivered',
    };
  }
  return { key: invoiceStatusKey(invoice.status), tone: invoiceStatusTone(invoice.status), reasonKey: null };
}
