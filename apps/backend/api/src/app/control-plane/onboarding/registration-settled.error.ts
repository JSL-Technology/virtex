import { ConflictError } from '../../i18n/localized.exception';

/**
 * A paid signup that is already settled: completed, or failed and its charge undone. Completing it
 * again has nothing to do and nothing to undo.
 *
 * The payment webhook acknowledges it (`RegistrationPaymentListener`): retrying would change
 * nothing. The browser's confirm call answers it as a conflict, with what the person can do.
 */
export class RegistrationAlreadySettledError extends ConflictError {
  constructor(messageKey: 'auth.registration_already_completed' | 'auth.registration_already_failed') {
    super(messageKey);
  }
}
