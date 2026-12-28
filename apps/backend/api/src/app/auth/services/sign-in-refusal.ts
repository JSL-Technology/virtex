import type { SignInRefusal } from '@virtex/shared/types';
import { isLocalizedError } from '../../i18n/localized.exception';

/**
 * The reason the person reads for each way a federated sign-in can be refused.
 *
 * Decided by the message's key. It was decided by looking for words in the message —
 * `/email.*not.*verified/` — which no key contained in that order, so «your provider has not verified
 * your email» was never shown, and the person retried something that could not work.
 *
 * Every key the flow throws is here, the general ones too: `sign-in-refusal.spec` reads the sources and
 * fails when a new refusal has no reason decided.
 */
export const SIGN_IN_REFUSAL_OF: Readonly<Record<string, SignInRefusal>> = {
  'auth.invalid_oauth_state': 'expired',
  'auth.invalid_or_tampered_oauth_state': 'expired',
  'auth.missing_oauth_state_parameter': 'expired',
  'auth.oauth_flow_mismatch': 'expired',
  'auth.oauth_state_expired_start_process_again': 'expired',
  'auth.oauth_state_mismatch_possible_csrf': 'expired',
  'auth.oauth_state_missing_start_process_again': 'expired',
  'auth.sso_flow_mismatch': 'expired',

  'auth.identity_provider_has_no_authorization_endpoint': 'unavailable',
  'auth.identity_provider_metadata_incomplete': 'unavailable',
  'auth.identity_provider_temporarily_unavailable': 'unavailable',
  'auth.provider_not_configured_missing': 'unavailable',
  'auth.sso_connection_not_found_or_disabled': 'unavailable',
  'auth.unsupported_social_provider': 'unavailable',

  'auth.identity_provider_did_not_verify_email_address': 'email_not_verified',
  'auth.provider_has_not_verified_your_email': 'email_not_verified',

  'auth.account_already_exists_email_sign_with': 'account_exists',
  'auth.federated_identity_does_not_match_account': 'other_identity',
  'auth.user_inactive_blocked': 'account_inactive',
  'auth.user_inactive_or_blocked': 'account_inactive',
  'auth.this_account_belongs_different_organization': 'other_company',
  'auth.email_domain_not_authorized_for_this_sso': 'domain_not_allowed',
  'auth.organization_has_no_roles_assign_sso_users': 'company_not_ready',
  'auth.organization_has_no_safe_default_role_sso': 'company_not_ready',

  'auth.failed_complete_sign_in_with_identity_provider': 'failed',
  'auth.identity_provider_did_not_return_email_address': 'failed',
  'auth.identity_provider_did_not_return_id_token': 'failed',
  'auth.identity_provider_refused': 'failed',
  'auth.identity_token_nonce_mismatch': 'failed',
  'auth.identity_token_validation_failed': 'failed',
  'auth.missing_authorization_code': 'failed',
  'auth.newly_created_user_could_not_loaded': 'failed',
  'auth.untrusted_token_issuer': 'failed',
};

/** OAuth 2.0 §4.1.2.1: what a provider answers when the person says no. */
const PERSON_SAID_NO = 'access_denied';

export function signInRefusalOf(error: unknown): SignInRefusal {
  if (!isLocalizedError(error)) return 'failed';
  if (error.messageKey === 'auth.identity_provider_refused' && error.params['reason'] === PERSON_SAID_NO) return 'cancelled';
  return SIGN_IN_REFUSAL_OF[error.messageKey] ?? 'failed';
}
