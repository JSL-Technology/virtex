import { Injectable } from '@nestjs/common';
import { GoogleRecaptchaGuard, GoogleRecaptchaValidator } from '@nestlab/google-recaptcha';

/**
 * Proof that a request comes from a person, behind a port of our own.
 *
 * Authentication used Google's reCAPTCHA library directly in five files — three controllers, the
 * module and the registration service — so changing provider (hCaptcha, Turnstile, an enterprise
 * key) meant hunting it through the login flow. This is the one adapter that knows the vendor
 * (`vendor-sdk-outside-adapter`, ARQ-18); `AppModule` configures it.
 */

/** The guard for endpoints a bot must not reach: sign-in, sign-up, MFA recovery. */
export { GoogleRecaptchaGuard as HumanVerificationGuard };

export interface HumanVerificationRequest {
  /** The token the client obtained from the widget. */
  readonly token: string | undefined;
  /** The action the token was issued for; a token for another action is refused. */
  readonly action: string;
  /** Lowest acceptable score, 0–1, for providers that score instead of pass/fail. */
  readonly minimumScore: number;
}

export interface HumanVerificationResult {
  readonly success: boolean;
  /** Provider error codes, for the log — never shown to the user. */
  readonly errors: readonly string[];
}

/** The port: what the authentication flow needs, without naming a provider. */
export abstract class HumanVerifier {
  abstract verify(request: HumanVerificationRequest): Promise<HumanVerificationResult>;
}

/** The reCAPTCHA implementation of the port. */
@Injectable()
export class RecaptchaHumanVerifier extends HumanVerifier {
  constructor(private readonly validator: GoogleRecaptchaValidator) {
    super();
  }

  async verify({ token, action, minimumScore }: HumanVerificationRequest): Promise<HumanVerificationResult> {
    const result = await this.validator.validate({ response: token as string, score: minimumScore, action });
    return { success: result.success, errors: (result.errors ?? []).map(String) };
  }
}

/** Providers for the module that uses the port. */
export const HUMAN_VERIFICATION_PROVIDERS = [
  GoogleRecaptchaGuard,
  { provide: HumanVerifier, useClass: RecaptchaHumanVerifier },
];
