/**
 * Asking before an action with consequences, for both browser applications (auditoría V-31).
 *
 * The level of each action is in `shared/types` (`CONSEQUENCES`). This is the other half: the proof
 * that the person was asked, which the method that calls the server requires. The ERP makes most of
 * them from its `ConsequencesService`, with the catalogue's sentence; a window of its own —the entry
 * an invoice will post, the count of a till— makes it from its button, here.
 */
export * from './lib/consent';
export * from './lib/consent.directive';
