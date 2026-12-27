import type { Destination } from './destinations.contract';

/** A notice of the bell, as the server sends it —in the list and live— and the client shows it. */
export interface NoticeView {
  id: string;
  /** Already in the reader's language. */
  title: string;
  body: string;
  read: boolean;
  /** ISO 8601. */
  createdAt: string;
  /** The company it is about; null for a notice about the person themselves. */
  organizationId: string | null;
  /** What it is about, for the client to open. Null when there is nothing to open. */
  destination: Destination | null;
}

/** What a short message says of what just happened: it went well, it failed, careful, or simply so. */
export const MESSAGE_KINDS = ['success', 'error', 'warning', 'info'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
