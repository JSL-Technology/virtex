import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { effectiveProductTaxRate } from '../contracts/sellable-product.contract';
import { ProductKind, ProductStatus, TaxTreatment } from '@virtex/shared/types';
import { CursorPage, CursorQueryDto } from '../../common/public-api/cursor-page';
import { Product } from '../entities/product.entity';

const nullableText = { type: String, nullable: true } as const;

/**
 * An item of the catalogue, as other programs see it. What it cost the company is left out on
 * purpose: `products:view` shows a price list, not a margin.
 */
export class PublicProduct {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty(nullableText)
  sku: string | null;

  @ApiProperty(nullableText)
  barcode: string | null;

  @ApiProperty(nullableText)
  description: string | null;

  @ApiProperty({ enum: ProductKind })
  kind: ProductKind;

  @ApiProperty({ enum: ['ACTIVE', 'INACTIVE'] })
  status: 'ACTIVE' | 'INACTIVE';

  @ApiProperty({ example: 'UND' })
  unitOfMeasure: string;

  @ApiProperty({ description: 'Price before tax, in the company’s currency.' })
  price: number;

  @ApiProperty({ enum: Object.values(TaxTreatment) })
  taxTreatment: string;

  @ApiProperty({ example: 0.18, description: 'The sales tax rate it is charged today, as a fraction. Zero when it is not taxed.' })
  taxRate: number;

  @ApiProperty({ type: Number, nullable: true, description: 'Units in all the company’s warehouses; null for a service, which has none.' })
  stock: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class PublicProductPage extends CursorPage {
  @ApiProperty({ type: [PublicProduct] })
  data: PublicProduct[];
}

export class ListPublicProductsQuery extends CursorQueryDto {
  @ApiPropertyOptional({ maxLength: 120, description: 'Part of the name, the SKU or the barcode.' })
  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  search?: string;
}

/** `standardRate`: the company's of today, for a product with no rate of its own. */
export function toPublicProduct(product: Product, standardRate: number): PublicProduct {
  return {
    id: product.id,
    name: product.name,
    sku: product.sku ?? null,
    barcode: product.barcode ?? null,
    description: product.description ?? null,
    kind: product.kind,
    status: product.status === ProductStatus.ACTIVE ? 'ACTIVE' : 'INACTIVE',
    unitOfMeasure: product.unitOfMeasure,
    price: Number(product.price),
    taxTreatment: product.taxTreatment,
    taxRate: effectiveProductTaxRate(product, standardRate),
    stock: product.kind === ProductKind.SERVICE ? null : Number(product.stock),
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}
