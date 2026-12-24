/**
 * A sale the till will not issue a document for: the authority would refuse it, or there is nothing
 * valid to issue it on. Said to the cashier before the customer is handed anything.
 */
export class DocumentRefused extends Error {
  constructor(
    readonly messageKey: string,
    readonly params: Record<string, unknown> = {},
  ) {
    super(messageKey);
    this.name = 'DocumentRefused';
  }
}
