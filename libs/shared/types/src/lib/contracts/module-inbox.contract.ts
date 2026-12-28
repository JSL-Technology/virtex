import type { Destination } from './destinations.contract';

/**
 * What waits for somebody in each module, as the server counts it and the client shows it.
 *
 * One declaration for both sides: the rail's badge, the inbox and the home page read this shape,
 * and it used to be written twice, once in the port and once in the client's service.
 */
export interface InboxItem {
  /** The document, not the row: it is what opens. */
  id: string;
  /** Translation key and its parameters: the server does not choose the reader's language. */
  titleKey: string;
  titleParams?: Record<string, string | number>;
  /** What it is, for the client to open it. */
  destination: Destination;
  /** Since when it waits. The inbox's order: what has waited longest comes first. */
  blockedSince: string;
  /** Who it is with, when the document names somebody. */
  counterparty?: string | null;
  amount?: number | null;
  currencyCode?: string | null;
  /**
   * The act that settles it, when another screen does it: collecting an overdue invoice.
   * The client offers it only to who may open that screen.
   */
  action?: { labelKey: string; destination: Destination };
}

/** What a module answers about its own pending work. */
export interface ModuleInbox {
  /** The id the client's manifest uses, so the rail knows whose the number is. */
  moduleId: string;
  count: number;
  /** The first ones, already in order. */
  items: InboxItem[];
  /**
   * False when one of its queues could not be read. The count is then a floor, not the count, and
   * the reader is told so instead of being told there is nothing.
   */
  complete: boolean;
}
