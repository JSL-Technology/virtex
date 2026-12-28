/**
 * Why a file was refused, for a caller that reports it instead of failing a request: a mail
 * attachment is skipped and named in the inbox, while the rest of the message is still read.
 */
export const UPLOAD_REFUSALS = [
  /** No bytes at all. */
  'empty',
  /** Larger than its purpose takes. */
  'too_large',
  /** Not one of the kinds its purpose takes: an executable, a page, an archive, a format not listed. */
  'not_allowed',
  /** An office document carrying macros or ActiveX controls. */
  'macros',
  /** A password-protected office document, which nothing — a malware scan included — can read. */
  'encrypted',
  /** An archive that declares more content than any document needs. */
  'unpacks_too_large',
  /** An image its purpose rewrites, which does not decode. */
  'unreadable_image',
  /** Malware: the scanner recognised a signature in the bytes (`MalwareScanner`). */
  'infected',
  /** Too large or complex for the scanner to judge whole: it reached one of its limits first. */
  'unscannable',
] as const;

export type UploadRefusal = (typeof UPLOAD_REFUSALS)[number];

/** Why the mailbox did not keep an attachment: its bytes, or being beyond the most one message is read for. */
export const MAILBOX_REFUSALS = [...UPLOAD_REFUSALS, 'count'] as const;
export type MailboxRefusal = (typeof MAILBOX_REFUSALS)[number];

/**
 * Why an attachment was not kept, or not read: the above, and one only a model could read, where the
 * plan has none (`not_in_plan`) or it did not answer (`reader_unavailable`).
 */
export const ATTACHMENT_REFUSALS = [...MAILBOX_REFUSALS, 'not_in_plan', 'reader_unavailable'] as const;
export type AttachmentRefusal = (typeof ATTACHMENT_REFUSALS)[number];
