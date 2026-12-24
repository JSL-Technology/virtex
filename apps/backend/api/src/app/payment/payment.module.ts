import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { stripeProvider } from './stripe/stripe.provider';
import { Organization } from '../organizations/entities/organization.entity';
import { WebhookEvent } from './entities/webhook-event.entity';
import { StripePaymentAdapter } from './adapters/stripe-payment.adapter';
import { SimulatedPaymentAdapter } from './adapters/simulated-payment.adapter';
import { choosePaymentGateway } from './payment-provider';
import { MetricsModule } from '../metrics/metrics.module';
import { MetricsService } from '../metrics/metrics.service';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { RegistrationPaymentPort } from '../auth/ports/registration-payment.port';
import { BillingStateService } from './billing-state.service';
import { MailModule } from '../mail/mail.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { PaymentGateway } from './payment-gateway.port';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([Organization, WebhookEvent]),
    forwardRef(() => AuthModule),
    forwardRef(() => AuditModule),
    MetricsModule,
    // The subscriptions billing state is recorded on (`SubscriptionsService`).
    ControlPlaneModule,
    // The one place that builds addresses of the client (`FrontendUrlService`).
    MailModule,
  ],
  controllers: [PaymentController],
  providers: [
    PaymentService,
    // Bind the port token so AuthModule consumers can inject RegistrationPaymentPort without
    // knowing about PaymentService or causing a reverse dependency.
    { provide: RegistrationPaymentPort, useExisting: PaymentService },
    stripeProvider,
    StripePaymentAdapter,
    SimulatedPaymentAdapter,
    // The one writer of billing state, shared by both adapters.
    BillingStateService,
    // One gateway per process, chosen once at boot. `resolvePaymentProvider` only ever answers
    // `stripe` outside development and test.
    {
      provide: PaymentGateway,
      inject: [ConfigService, StripePaymentAdapter, SimulatedPaymentAdapter, MetricsService],
      useFactory: (
        config: ConfigService,
        stripe: StripePaymentAdapter,
        simulated: SimulatedPaymentAdapter,
        metrics: MetricsService,
      ) => choosePaymentGateway<PaymentGateway>(config, { stripe, simulated }, metrics.paymentProviderInfo),
    }
  ],
  exports: [PaymentService, RegistrationPaymentPort]
})
export class PaymentModule {}
