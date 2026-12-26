import { testDouble } from '../../common/testing/test-double';
import { InvoicesService } from '../invoices.service';

type Parameter<I extends number> = ConstructorParameters<typeof InvoicesService>[I];

/** What `InvoicesService` is built with, by the name it gives each in its constructor. */
export interface InvoicesServiceCollaborators {
  invoicesRepository: Parameter<0>;
  orgSettings: Parameter<1>;
  exchangeRates: Parameter<2>;
  customersService: Parameter<3>;
  goods: Parameter<4>;
  db: Parameter<5>;
  eventEmitter: Parameter<6>;
  numberSeries: Parameter<7>;
  paymentTerms: Parameter<8>;
  fiscalAdapterFactory: Parameter<9>;
  saasService: Parameter<10>;
  signing: Parameter<11>;
  posting: Parameter<12>;
  i18n: Parameter<13>;
  bookkeeping: Parameter<14>;
  withholdingResolver: Parameter<15>;
  taxDetermination: Parameter<16>;
  prices: Parameter<17>;
  fiscalSubmissions: Parameter<18>;
  taxCalculation: Parameter<19>;
  invoicingSettings: Parameter<20>;
  contingencies: Parameter<21>;
}

/** For each collaborator a test gives, the members it gives: a double, or the real object. */
export type InvoicesServiceDoubles = {
  [K in keyof InvoicesServiceCollaborators]?: Partial<{ [M in keyof InvoicesServiceCollaborators[K]]: unknown }>;
};

/**
 * Test fixture: an `InvoicesService` built by its own constructor, with what the test gives it.
 *
 * Every collaborator the test does not give is a `testDouble` with no members: the scenario that
 * reaches it fails naming it (`fiscalAdapterFactory.getAdapter was used, but the test did not
 * provide it`). A collaborator the constructor adds, drops or retypes changes this file, and the
 * compiler then points at each test that gave it something it no longer is.
 *
 * The service's own methods are never replaced: a test reaches a behaviour through the
 * collaborators the service reads, so what it checks is the code that runs in production.
 */
export function invoicesServiceWith(given: InvoicesServiceDoubles = {}): InvoicesService {
  const collaborator = <K extends keyof InvoicesServiceCollaborators>(name: K): InvoicesServiceCollaborators[K] =>
    testDouble<InvoicesServiceCollaborators[K]>(name, given[name] ?? {});
  return new InvoicesService(
    collaborator('invoicesRepository'),
    collaborator('orgSettings'),
    collaborator('exchangeRates'),
    collaborator('customersService'),
    collaborator('goods'),
    collaborator('db'),
    collaborator('eventEmitter'),
    collaborator('numberSeries'),
    collaborator('paymentTerms'),
    collaborator('fiscalAdapterFactory'),
    collaborator('saasService'),
    collaborator('signing'),
    collaborator('posting'),
    collaborator('i18n'),
    collaborator('bookkeeping'),
    collaborator('withholdingResolver'),
    collaborator('taxDetermination'),
    collaborator('prices'),
    collaborator('fiscalSubmissions'),
    collaborator('taxCalculation'),
    collaborator('invoicingSettings'),
    collaborator('contingencies'),
  );
}
