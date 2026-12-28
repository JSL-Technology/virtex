import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ChoicePage, ProductChoice, ProductPurpose } from '@virtex/shared/types';
import { Repository } from 'typeorm';
import { ProductKind, ProductStatus, TaxTreatmentValue } from '@virtex/shared/types';

import { choicePage } from '../common/database/choices';
import { effectiveProductTaxRate } from './contracts/sellable-product.contract';
import { standardSalesTaxRate } from '../taxes/contracts/document-tax-rates.contract';
import type { ProductChoicesQueryDto } from './dto/product-choices.dto';
import { Product } from './entities/product.entity';
import { PRODUCT_MATCHES } from './product-matches';

/** For each purpose, the condition a product meets. */
const SERVES: Record<ProductPurpose, string> = {
  any: 'TRUE',
  sale: `product."status" = '${ProductStatus.ACTIVE}'`,
  purchase: `product."status" = '${ProductStatus.ACTIVE}'`,
  // Withdrawn from the catalogue and still on the shelf: it is counted, moved and written off.
  stock: `product."kind" <> '${ProductKind.SERVICE}'`,
};

/** The products a field offers for what they are wanted for, by name. */
@Injectable()
export class ProductChoicesService {
  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  async page(organizationId: string, asked: ProductChoicesQueryDto): Promise<ChoicePage<ProductChoice>> {
    const standardRate = await standardSalesTaxRate(this.products.manager, organizationId);
    return choicePage(
      this.products.createQueryBuilder('product').where('product.organizationId = :organizationId', { organizationId }),
      asked,
      {
        serves: SERVES[asked.purpose],
        matches: PRODUCT_MATCHES,
        order: ['product.name'],
      },
      (product) => ({
        id: product.id,
        sku: product.sku ?? null,
        name: product.name,
        kind: product.kind,
        price: Number(product.price),
        cost: Number(product.cost),
        taxTreatment: (product.taxTreatment ?? 'TAXED') as TaxTreatmentValue,
        taxRate: effectiveProductTaxRate(product, standardRate),
        stock: product.kind === ProductKind.SERVICE ? 0 : Number(product.stock ?? 0),
        unitOfMeasure: product.unitOfMeasure,
        purchaseUnitOfMeasure: product.purchaseUnitOfMeasure ?? null,
        salesUnitOfMeasure: product.salesUnitOfMeasure ?? null,
        trackingMethod: product.trackingMethod,
        tracksExpiry: product.tracksExpiry,
        withdrawn: product.status !== ProductStatus.ACTIVE,
      }),
    );
  }
}
