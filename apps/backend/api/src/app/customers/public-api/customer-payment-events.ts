import { ApiProperty } from '@nestjs/swagger';
import type { EntityManager } from 'typeorm';
import { RECEIPT_SETTLEMENT_KINDS, type ReceiptSettlementKind, CustomerPaymentStatus } from '@virtex/shared/types';
import { toIsoDate } from '../../common/dates';
import { DescribesIntegrationEvent } from '../../contracts/integration-events/integration-events.contract';
import { publishIntegrationEvent } from '../../shared/integration-events/publish-integration-event';
import { CustomerPaymentLine } from '../entities/customer-payment-line.entity';
import { CustomerPayment } from '../entities/customer-payment.entity';

const nullableText = { type: String, nullable: true } as const;

export class PublicPaymentApplication {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty({ description: 'How much the invoice’s balance went down.' })
  amount: number;

  @ApiProperty({ description: 'Of it, the sales tax the customer withheld.' })
  taxWithheld: number;

  @ApiProperty({ description: 'Of it, the income tax the customer withheld.' })
  incomeTaxWithheld: number;

  @ApiProperty({ description: 'Of it, the discount for paying early.' })
  discount: number;
}

/** Money received from a customer, as other programs see it. */
@DescribesIntegrationEvent('customer_payment.received', 'A payment was recorded and posted.')
@DescribesIntegrationEvent('customer_payment.voided', 'A payment was reversed: its invoices owe again what it had settled.')
export class PublicCustomerPayment {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CustomerPaymentStatus, enumName: 'CustomerPaymentStatus' })
  status: CustomerPaymentStatus;

  @ApiProperty({ ...nullableText, description: 'The receipt’s number.' })
  receiptNumber: string | null;

  @ApiProperty({ format: 'uuid' })
  customerId: string;

  @ApiProperty({ type: String, format: 'date', example: '2027-01-15' })
  paymentDate: string;

  @ApiProperty({ enum: RECEIPT_SETTLEMENT_KINDS, enumName: 'CustomerPaymentMethod', description: 'How it settled.' })
  method: ReceiptSettlementKind;

  @ApiProperty({ ...nullableText, description: 'Which of the company’s own payment methods it was, by its code, where the company named it.' })
  methodCode: string | null;

  @ApiProperty({ ...nullableText, description: 'The transfer’s or cheque’s own number.' })
  reference: string | null;

  @ApiProperty({ example: 'DOP', description: 'ISO 4217. Every amount of the payment is in it.' })
  currency: string;

  @ApiProperty({ description: 'What was received.' })
  amount: number;

  @ApiProperty({ description: 'Of it, what settles no invoice yet and stays on the customer’s account.' })
  unappliedAmount: number;

  @ApiProperty({ type: [PublicPaymentApplication] })
  applications: PublicPaymentApplication[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Tells the company's other programs of a payment, in the caller's transaction. */
export function publishPaymentEvent(manager: EntityManager, type: 'customer_payment.received' | 'customer_payment.voided', payment: CustomerPayment): Promise<void> {
  return publishIntegrationEvent(manager, payment.organizationId, type, async (): Promise<PublicCustomerPayment> => {
    const lines = await manager.find(CustomerPaymentLine, { where: { paymentId: payment.id }, order: { id: 'ASC' } });
    return {
      id: payment.id,
      status: payment.status,
      receiptNumber: payment.receiptNumber ?? null,
      customerId: payment.customerId,
      paymentDate: toIsoDate(payment.paymentDate),
      method: payment.paymentMethod,
      methodCode: payment.paymentMethodCode ?? null,
      reference: payment.reference ?? null,
      currency: payment.currencyCode,
      amount: Number(payment.totalAmount),
      unappliedAmount: Number(payment.unappliedAmount),
      applications: lines.map(({ invoiceId, amount, taxWithheld, incomeTaxWithheld, discount }) => ({ invoiceId, amount, taxWithheld, incomeTaxWithheld, discount })),
      createdAt: payment.createdAt.toISOString(),
    };
  });
}
