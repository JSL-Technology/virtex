import type { PaymentSettlementKind } from '@virtex/shared/types';

/**
 * `FormaPago` of each way a payment settles (*Formato e-CF*, Tabla de formas de pago). Not the
 * codes of the 606, which are others from the fifth on.
 *
 * For the server's documents and the ones a till signs by itself: the server rebuilds the till's
 * and compares them byte for byte, so the two must read one table.
 */
export const ECF_PAYMENT_FORMS: Readonly<Record<PaymentSettlementKind, string>> = Object.freeze({
  CASH: '01',
  CHECK: '02',
  BANK_TRANSFER: '02',
  CREDIT_CARD: '03',
  DEBIT_CARD: '03',
  CREDIT: '04',
  GIFT_CARD: '05',
  SWAP: '06',
  OTHER: '08',
});
