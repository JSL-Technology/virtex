import { Injectable, OnModuleInit } from '@nestjs/common';
import { PaidSignupRegistry, type PaidSignupSettler, type PaidSubscription } from '../../contracts/registration/paid-signup.contract';
import { RegistrationService } from './registration.service';

/** Identity's answer to the payment side: a paid signup becomes an account here. */
@Injectable()
export class PaidSignupProvider implements OnModuleInit, PaidSignupSettler {
  constructor(
    private readonly registry: PaidSignupRegistry,
    private readonly registrations: RegistrationService,
  ) {}

  onModuleInit(): void {
    this.registry.provide(this);
  }

  settlePaidSignup(signupId: string, subscription: PaidSubscription): Promise<'created' | 'refunded'> {
    return this.registrations.settlePaidSignup(signupId, subscription);
  }
}
