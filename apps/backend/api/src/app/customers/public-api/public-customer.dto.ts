import { ApiProperty, ApiPropertyOptional, IntersectionType, PartialType } from '@nestjs/swagger';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { CustomerStatus } from '@virtex/shared/types';
import { IsCountryCode, IsEmailAddress, IsPhoneLike } from '../../common/validators/formats';
import { BlankToUndefined } from '../../common/transformers/blank-to-undefined.transformer';
import { CursorPage, CursorQueryDto } from '../../common/public-api/cursor-page';
import { DescribesIntegrationEvent } from '../../contracts/integration-events/integration-events.contract';
import { Customer } from '../entities/customer.entity';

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

  @ApiProperty({ type: 'integer', nullable: true, description: 'Days after issue its invoices fall due; null when the company’s own term applies.' })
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
  @IsCountryCode()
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
  @IsCountryCode()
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
  @IsEmailAddress()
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

export function toPublicCustomer(customer: Customer): PublicCustomer {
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
    paymentTermDays: customer.paymentTermDays ?? null,
    isFinalConsumer: customer.isFinalConsumer,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

/** What the customers service calls the same fields. A field left out stays out, so an update leaves it alone. */
export function fromPublicCustomer<T extends Partial<CreatePublicCustomer>>(body: T) {
  const { name, taxIdType, taxIdCountry, ...same } = body;
  return {
    ...same,
    ...(name === undefined ? {} : { companyName: name }),
    ...(taxIdType === undefined ? {} : { identityDocumentTypeCode: taxIdType }),
    ...(taxIdCountry === undefined ? {} : { identityDocumentCountry: taxIdCountry }),
  };
}
