import { Signal, computed, effect, inject } from '@angular/core';
import { PAYMENT_SETTLEMENT_KINDS, type PaymentMethodRow, type PaymentSettlementKind, type PaymentStatement } from '@virtex/shared/types';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { refreshable } from '../../../core/http/reads/refreshable';

/** One line of the field: a method of the company's, or a kind of payment where it keeps no list. */
export interface PaymentOption extends PaymentStatement {
  method: Pick<PaymentMethodRow, 'name' | 'nameTranslations'> | null;
}

/** What a form can say its document was paid with, for the field that asks and the form that sends it. */
export interface PaymentChoices {
  readonly options: Signal<readonly PaymentOption[]>;
  /**
   * A statement as it will be recorded, which is as the field shows it: one that says only how it
   * settled («cash») is the company's first method of that kind, where the company keeps its own.
   */
  stated(statement: PaymentStatement): PaymentStatement;
}

/**
 * Whose the list is depends on the market. Where the company keeps its payment methods (ACH, Zelle)
 * it is them; where the authority fixes the codes (the DGII's 606) a sale is told apart by how it
 * settled, because one code there covers a cheque and a transfer and the 623 asks which.
 *
 * Call from an injection context. If the company's methods could not be read, the kinds are offered:
 * they are always a true answer, and the window's notice says what is missing.
 */
export function paymentChoices(kinds: readonly PaymentSettlementKind[] = PAYMENT_SETTLEMENT_KINDS): PaymentChoices {
  const pack = inject(CountryPackService).pack;
  const api = inject(PaymentMethodsService);
  const methods = refreshable(() => api.active());
  const keepsItsOwn = computed(() => pack()?.paymentMethods.catalogue === 'EDITABLE');
  effect(() => {
    if (keepsItsOwn()) methods.ensure();
  });

  const own = computed(() => (keepsItsOwn() ? (methods.value() ?? []) : []).filter((method) => kinds.includes(method.kind)));
  return {
    options: computed(() =>
      own().length
        ? own().map((method): PaymentOption => ({ kind: method.kind, code: method.code, method }))
        : kinds.map((kind): PaymentOption => ({ kind, code: null, method: null })),
    ),
    stated: (statement) => {
      if (statement.code) return statement;
      const method = own().find((candidate) => candidate.kind === statement.kind);
      return method ? { kind: method.kind, code: method.code } : { kind: statement.kind, code: null };
    },
  };
}
