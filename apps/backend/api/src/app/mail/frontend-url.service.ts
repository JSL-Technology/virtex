import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEFAULT_LANGUAGE, destinationAddress, matchLanguage } from '@virtex/shared/types';
import type { Destination } from '@virtex/shared/types';

/**
 * Builds links into the web client.
 *
 * Every transactional link the product sent used to be constructed inline at its call site, and
 * every one of them was wrong. The client routes public pages under `/:lang/auth/*` and the
 * signup wizard under `/:lang/:country/auth/register`, but the backend emitted:
 *
 *   FRONTEND_URL + /auth/reset-password#token=…          (no :lang)
 *   FRONTEND_URL + /auth/set-password?token=…            (no :lang, and the page reads #token=)
 *   FRONTEND_URL + /es/auth/register?email_token=…       (no :country)
 *   FRONTEND_URL + /auth/register?social_registration…   (neither)
 *   FRONTEND_URL + /auth/login?error=…                   (no :lang)
 *
 * None of those paths match a route. They fall through to the authenticated shell, whose guard
 * redirects to the login page and discards the query string on the way — so password recovery,
 * user invitations and email confirmation all led nowhere, and OAuth errors were never shown.
 *
 * Routes are declared here once, as data, and `LinkBuilderSpec` in the client's route tests
 * asserts that each one resolves. A link that stops matching becomes a failing test rather than
 * a support ticket.
 */
@Injectable()
export class FrontendUrlService {

  constructor(private readonly configService: ConfigService) {}

  private get origin(): string {
    return this.configService.getOrThrow<string>('FRONTEND_URL').replace(/\/+$/, '');
  }

  /**
   * A screen of the signed-in application, from the catalogue the client opens it with.
   *
   * A settings section is a fragment there and a path here: whoever arrives without a session goes
   * through sign-in first, and a fragment of our own has to stay free for what the link carries.
   */
  private screen(destination: Destination): string {
    return `${this.origin}/${destinationAddress(destination).replace(/^[/#]/, '')}`;
  }

  /**
   * The language segment of a link.
   *
   * Resolved through the shared catalogue rather than a private copy of the language list: this
   * service and the client's router must agree on which prefixes exist, and they used to agree
   * only by coincidence — a language added to one was a link pointing at a route that does not
   * match in the other.
   */
  private language(preferred?: string | null): string {
    return matchLanguage(preferred) ?? DEFAULT_LANGUAGE;
  }

  /**
   * The signup path for a country, or the country picker when there is none.
   *
   * There used to be a default country — the Dominican Republic — written in here, so every link
   * built without one (an abandoned checkout, a failed signup) sent a visitor from anywhere to a
   * Dominican form (QA C-06). Without a country the link now lands on `/:lang/auth/register`,
   * which ASKS for it.
   */
  private signupPath(language?: string | null, country?: string | null): string {
    const candidate = (country ?? '').slice(0, 2).toLowerCase();
    const lang = this.language(language);
    return /^[a-z]{2}$/.test(candidate) ? `/${lang}/${candidate}/auth/register` : `/${lang}/auth/register`;
  }

  /**
   * Password reset.
   *
   * The token travels in the URL fragment, not the query string: fragments are never sent to a
   * server, so the token stays out of proxy logs, CDN logs and `Referer` headers
   * (RFC 3986 §3.5; OWASP ASVS 2.1.7; CWE-598).
   */
  passwordReset(token: string, language?: string | null): string {
    return `${this.origin}/${this.language(language)}/auth/reset-password#token=${encodeURIComponent(token)}`;
  }

  /**
   * Lift a sign-in lockout (QA C-09). A fragment, like the reset link, so the token never reaches
   * a server log or a `Referer` header.
   */
  unlockAccount(token: string, language?: string | null): string {
    return `${this.origin}/${this.language(language)}/auth/unlock#token=${encodeURIComponent(token)}`;
  }

  /**
   * Invitation acceptance.
   *
   * Also a fragment. This link used to carry `?token=` while the page read only `#token=`, so
   * even a correctly-routed invitation arrived with no token at all.
   */
  setPasswordFromInvitation(token: string, language?: string | null): string {
    return `${this.origin}/${this.language(language)}/auth/set-password#token=${encodeURIComponent(token)}`;
  }

  /** Registration email confirmation ("magic link"). Requires both segments. */
  confirmRegistrationEmail(token: string, language?: string | null, country?: string | null): string {
    return `${this.origin}${this.signupPath(language, country)}?email_token=${encodeURIComponent(token)}`;
  }

  /** Where a social sign-in lands when the account does not exist yet. */
  socialRegistration(language?: string | null, country?: string | null): string {
    return `${this.origin}${this.signupPath(language, country)}?social_registration=true`;
  }

  /** Login page, optionally carrying an error code for the banner. */
  login(errorCode?: string, language?: string | null): string {
    const base = `${this.origin}/${this.language(language)}/auth/login`;
    return errorCode ? `${base}?error=${encodeURIComponent(errorCode)}` : base;
  }

  /**
   * The login page, opened at the second-factor step: a federated sign-in succeeded at the
   * provider and the account's own second factor is still owed.
   */
  loginSecondFactor(language?: string | null): string {
    return `${this.origin}/${this.language(language)}/auth/login?step=2fa`;
  }

  /** Password-recovery request page. */
  forgotPassword(language?: string | null): string {
    return `${this.origin}/${this.language(language)}/auth/forgot-password`;
  }

  /**
   * Landing page after a successful sign-in: the workspace home.
   *
   * It was `/dashboard`, a second home page the client has since folded into `/overview`. The
   * client still redirects the old address, but the link the server mints should name the page.
   */
  workspaceHome(): string {
    return this.screen({ type: 'home' });
  }

  /** The person's own security: their open sessions, to close the one they do not know. */
  accountSecurity(): string {
    return this.screen({ type: 'settings_account_security' });
  }

  /**
   * Confirm an email-address change.
   *
   * Lands on the profile screen — where the change was requested — which reads the token from the
   * fragment and calls the confirm endpoint. The previous target,
   * `/settings/email-change/confirm`, is not a route: the change could be requested but never
   * applied, and the pending record simply expired.
   *
   * The confirm endpoint requires an authenticated session, so an unauthenticated visitor is
   * routed to sign in first and returns here afterwards.
   */
  confirmEmailChange(token: string): string {
    return `${this.screen({ type: 'settings_my_profile' })}#email_change_token=${encodeURIComponent(token)}`;
  }

  /** The billing section. */
  billing(): string {
    return this.screen({ type: 'settings_billing' });
  }

  /** Where the payment provider sends the browser back to, after buying a plan or changing it. */
  billingReturn(): { successUrl: string; cancelUrl: string; planChangedUrl: string } {
    const billing = this.billing();
    return {
      // The placeholder must stay literal — Stripe expands it when it redirects.
      successUrl: `${billing}?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: billing,
      planChangedUrl: `${billing}?plan_change=confirmed`,
    };
  }

  /** What an external agent proposed, for the person to confirm: the agent hands them this link. */
  aiProposal(id: string): string {
    return this.screen({ type: 'ai_proposal', id });
  }

  /** Where the person answers an external agent's request, which travels as the agent wrote it. */
  agentConsent(request: URLSearchParams): string {
    return `${this.screen({ type: 'agent_consent' })}?${request.toString()}`;
  }

  /** Post-payment landing for the payment-first signup. */
  checkoutComplete(): string {
    return `${this.origin}/auth/checkout-complete?session_id={CHECKOUT_SESSION_ID}`;
  }

  /**
   * Where the IdP re-authentication lands once a step-up proof has been issued.
   *
   * The cookie carrying the proof is already set by then; the page's job is to resume whatever
   * the user was doing. The scope travels so the client knows which pending action to retry.
   */
  stepUpComplete(scope: string, returnTo?: string | null): string {
    return this.stepUpReturn(returnTo, { step_up: 'ok', scope });
  }

  /** Where it lands when the provider refused or the identity did not match. */
  stepUpFailed(returnTo?: string | null): string {
    return this.stepUpReturn(returnTo, { step_up: 'failed' });
  }

  /**
   * The page the user was on when they were sent to the provider, when the flow carried one; their
   * own security section otherwise. It arrives already validated as a relative path by
   * `OauthStateService.safeReturnPath`; the check is repeated because this is reachable from anywhere.
   *
   * The outcome goes in the query and BEFORE the fragment. Glued to the end of an address whose
   * settings section is its fragment, nobody read it, and the person came back to an ordinary page.
   */
  private stepUpReturn(returnTo: string | null | undefined, outcome: Readonly<Record<string, string>>): string {
    const own = typeof returnTo === 'string' && /^\/(?![/\\])/.test(returnTo);
    const page = new URL(own ? `${this.origin}${returnTo}` : this.screen({ type: 'settings_account_security' }));
    for (const [name, value] of Object.entries(outcome)) page.searchParams.set(name, value);
    return page.toString();
  }

  /** The signup wizard. */
  register(language?: string | null, country?: string | null): string {
    return `${this.origin}${this.signupPath(language, country)}`;
  }

  /** Where Checkout returns when the visitor abandons signup. */
  registerCancelled(language?: string | null, country?: string | null): string {
    return `${this.origin}${this.signupPath(language, country)}`;
  }

  /** The product's own front door, for the logotype in an email header. */
  home(): string {
    return this.origin;
  }

  /**
   * The brand tile, for the logotype in an email header.
   *
   * A remote image and not an inline one: `data:` URIs are stripped by Gmail and by Outlook on
   * the web, so an embedded logo is a broken image in the two clients that matter most. The
   * header pairs it with the product name as live text, which is what the recipient reads when
   * their client blocks remote images — the brand survives either way.
   */
  brandTile(): string {
    return `${this.origin}/icons/icon-192x192.png`;
  }
}
