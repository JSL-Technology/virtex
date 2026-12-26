import { ApiProperty, ApiPropertyOptional, IntersectionType, PartialType } from '@nestjs/swagger';
import { IsEmail, IsIn, IsInt, IsISO31661Alpha2, IsNotEmpty, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { BlankToUndefined, IsPhoneLike } from '../../common/transformers/blank-to-undefined.transformer';
import { CursorPage, CursorQueryDto } from '../../common/public-api/cursor-page';
import { DescribesIntegrationEvent } from '../../contracts/integration-events/integration-events.contract';
import type { PaymentTerms } from '../../contracts/payment-terms/payment-terms.contract';
import { BadRequestError } from '../../i18n/localized.exception';
import { Customer, CustomerStatus } from '../entities/customer.entity';

const text = (max: number) => ({ maxLength: max });
const nullableText = { type: String, nullable: true } as const;

/**
 * A customer, as other programs see it. Its own shape, not the entity's: a column added or renamed
 * inside must not change what integrations read.
 */
@DescribesIntegrationEvent('customer.created', 'A customer was created.')
@DescribesIntegrationEvent('customer.updated', 'Something of what is shown here changed. It carries the customer as it is now.')
export class PublicCustomer {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ ...nullableText, description: 'Legal or commercial name.' })
  name: string | null;

  @ApiProperty({ enum: CustomerStatus, enumName: 'CustomerStatus' })
  status: CustomerStatus;

  @ApiProperty({ ...nullableText, description: 'Tax identifier, without separators.' })
  taxId: string | null;

  @ApiProperty({ ...nullableText, example: 'NIT', description: 'Which identifier `taxId` is, by the code of its country.' })
  taxIdType: string | null;

  @ApiProperty({ ...nullableText, example: 'DO', description: 'The country that issued `taxId`.' })
  taxIdCountry: string | null;

  @ApiProperty(nullableText)
  contactPerson: string | null;

  @ApiProperty(nullableText)
  email: string | null;

  @ApiProperty(nullableText)
  phone: string | null;

  @ApiProperty(nullableText)
  address: string | null;

  @ApiProperty(nullableText)
  city: string | null;

  @ApiProperty(nullableText)
  stateOrProvince: string | null;

  @ApiProperty(nullableText)
  postalCode: string | null;

  @ApiProperty({ ...nullableText, example: 'DO', description: 'ISO 3166-1 alpha-2.' })
  country: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description:
      'Days after issue its invoices fall due, when the customer has a single-installment payment term; null when the company’s own term applies or the customer’s term has several installments.',
  })
  paymentTermDays: number | null;

  @ApiProperty({ description: 'The company’s «final consumer», the buyer of a sale that names nobody. There is one.' })
  isFinalConsumer: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

@DescribesIntegrationEvent('customer.deleted', 'A customer without documents was deleted. One that has them is never deleted: it becomes `INACTIVE`.')
export class DeletedPublicCustomer {
  @ApiProperty({ format: 'uuid' })
  id: string;
}

export class PublicCustomerPage extends CursorPage {
  @ApiProperty({ type: [PublicCustomer] })
  data: PublicCustomer[];
}

export class ListPublicCustomersQuery extends CursorQueryDto {
  @ApiPropertyOptional({ maxLength: 120, description: 'Part of the name, the tax identifier or the e-mail address.' })
  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  search?: string;
}

class CustomerIdentity {
  @ApiProperty(text(255))
  @BlankToUndefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  name: string;

  @ApiProperty({ example: 'DO', description: 'ISO 3166-1 alpha-2.' })
  @IsISO31661Alpha2()
  country: string;
}

class CustomerDetails {
  @ApiPropertyOptional({ ...text(64), description: 'Tax identifier. Checked, check digit included, by the rule of its country, and unique in the company.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  taxId?: string;

  @ApiPropertyOptional({ ...text(32), example: 'NIT', description: 'Which identifier `taxId` is. Required where the country has several and the value does not tell.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @Length(1, 32, { message: 'validation.constraints.length|{"min":1,"max":32}' })
  taxIdType?: string;

  @ApiPropertyOptional({ example: 'DO', description: 'The country that issued `taxId`; the company’s when left out.' })
  @BlankToUndefined()
  @IsOptional()
  @IsISO31661Alpha2()
  taxIdCountry?: string;

  @ApiPropertyOptional(text(255))
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  contactPerson?: string;

  @ApiPropertyOptional({ format: 'email', maxLength: 254 })
  @BlankToUndefined()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: '809-555-0100' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @IsPhoneLike()
  phone?: string;

  @ApiPropertyOptional(text(255))
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  address?: string;

  @ApiPropertyOptional(text(255))
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  city?: string;

  @ApiPropertyOptional(text(255))
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  stateOrProvince?: string;

  @ApiPropertyOptional(text(255))
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  postalCode?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: 365 })
  @IsOptional()
  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(365, { message: 'validation.constraints.max|{"max":365}' })
  paymentTermDays?: number;
}

export class CreatePublicCustomer extends IntersectionType(CustomerIdentity, CustomerDetails) {}

export class UpdatePublicCustomer extends PartialType(CreatePublicCustomer) {
  @ApiPropertyOptional({ enum: [CustomerStatus.ACTIVE, CustomerStatus.INACTIVE] })
  @IsOptional()
  @IsIn([CustomerStatus.ACTIVE, CustomerStatus.INACTIVE], { message: 'validation.constraints.is_in' })
  status?: CustomerStatus;
}

/**
 * A customer as other programs see it. `paymentTermDays` is what version 1 of the API has always
 * said: the days of the customer's term. A term lives in the payment-terms master since ARQ-11, so
 * the caller reads them there (`publicCustomersOf`) and passes them in.
 */
export function toPublicCustomer(customer: Customer, paymentTermDays: number | null): PublicCustomer {
  return {
    id: customer.id,
    name: customer.companyName ?? null,
    status: customer.status,
    taxId: customer.taxId ?? null,
    taxIdType: customer.identityDocumentTypeCode ?? null,
    taxIdCountry: customer.identityDocumentCountry ?? null,
    contactPerson: customer.contactPerson ?? null,
    email: customer.email ?? null,
    phone: customer.phone ?? null,
    address: customer.address ?? null,
    city: customer.city ?? null,
    stateOrProvince: customer.stateOrProvince ?? null,
    postalCode: customer.postalCode ?? null,
    country: customer.country ?? null,
    paymentTermDays: customer.paymentTermId ? paymentTermDays : null,
    isFinalConsumer: customer.isFinalConsumer,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

/** Customers as other programs see them, with their terms' days read from the payment-terms master. */
export async function publicCustomersOf(customers: readonly Customer[], organizationId: string, terms: PaymentTerms): Promise<PublicCustomer[]> {
  const described = await terms.describe(
    organizationId,
    customers.map((customer) => customer.paymentTermId).filter((id): id is string => Boolean(id)),
  );
  return customers.map((customer) => toPublicCustomer(customer, described.get(customer.paymentTermId ?? '')?.creditDays ?? null));
}

/**
 * What the customers service calls the same fields. A field left out stays out, so an update leaves
 * it alone. A number of days names the company's active single-installment term of those days —
 * how the master understands days arriving from an older client (ARQ-11); none is a 422 that says so.
 */
export async function fromPublicCustomer<T extends Partial<CreatePublicCustomer>>(body: T, organizationId: string, terms: PaymentTerms) {
  const { name, taxIdType, taxIdCountry, paymentTermDays, ...same } = body;
  let paymentTermId: string | undefined;
  if (paymentTermDays !== undefined && paymentTermDays !== null) {
    paymentTermId = (await terms.singleInstallmentTermOf(organizationId, paymentTermDays)) ?? undefined;
    if (!paymentTermId) throw new BadRequestError('payment_terms.days_without_term', { days: paymentTermDays });
  }
  return {
    ...same,
    ...(paymentTermId === undefined ? {} : { paymentTermId }),
    ...(name === undefined ? {} : { companyName: name }),
    ...(taxIdType === undefined ? {} : { identityDocumentTypeCode: taxIdType }),
    ...(taxIdCountry === undefined ? {} : { identityDocumentCountry: taxIdCountry }),
  };
}
