import { PaymentTerms } from '../../contracts/payment-terms/payment-terms.contract';
import { PaymentTerm, PaymentTermMigrationException } from '../entities/payment-term.entity';
import { PaymentTermsService } from '../payment-terms.service';
import type { UpdatePaymentTermDto } from '../dto/payment-term.dto';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * For suites that build their services by hand (ARQ-11). The module's public surface for tests:
 * another module's spec imports this, never the service.
 */

/** The real `PaymentTerms` contract over the database the suite runs against: not a stub. */
export function paymentTermsFor(db: TenantUnitOfWork): PaymentTerms {
  return serviceFor(db);
}

/**
 * A term of the company, created through the master's own rules, or the existing one with this
 * code. Returns its id.
 */
export async function paymentTermFixture(
  db: TenantUnitOfWork,
  organizationId: string,
  code: string,
  installments: Array<{ percentage: number; dueDays: number }>,
  earlyPaymentDiscount?: { percentage: number; withinDays: number },
): Promise<string> {
  const service = serviceFor(db);
  const existing = (await service.findAll(organizationId, { includeInactive: true })).find((term) => term.code === code);
  if (existing) return existing.id;
  const dto = { code, name: code, installments, earlyPaymentDiscount } as UpdatePaymentTermDto;
  return (await service.create(dto, organizationId)).id;
}

function serviceFor(db: TenantUnitOfWork): PaymentTermsService {
  return new PaymentTermsService(db.getRepository(PaymentTerm), db.getRepository(PaymentTermMigrationException), db);
}

/** The master's own service over the database the suite runs against, for the module's own suites. */
export function paymentTermsServiceFor(db: TenantUnitOfWork): PaymentTermsService {
  return serviceFor(db);
}
