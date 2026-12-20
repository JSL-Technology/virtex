
import { Organization } from '../../organizations/entities/organization.entity';
import { ProductCategory } from './product-category.entity';
import { blankToNullTransformer } from '../../common/database/blank-to-null.transformer';
import { scalePluTransformer } from '../contracts/scale-plu';
import {
  numericTransformer,
  numericTransformerNotNull,
} from '../../common/database/numeric.transformer';
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, Index, OneToMany, Check } from 'typeorm';
import type { ProductUnitConversion } from './product-unit-conversion.entity';

export enum ProductStatus {
  ACTIVE = 'Active',
  INACTIVE = 'Inactive',
}


export enum TrackingMethod {
  NONE = 'NONE',
  LOT = 'LOT',
  SERIAL_NUMBER = 'SERIAL_NUMBER',
}

/**
 * Whether the item is a good or a service.
 *
 * Every fiscal regime the product targets asks for this per line — the DGII's
 * `IndicadorBienoServicio`, the 606/607 split between "monto facturado en bienes" and "en
 * servicios", Mexico's CFDI `ClaveProdServ`. The catalogue had no such attribute, so every e-CF was
 * transmitted declaring goods, including a consultancy hour.
 */
export enum ProductKind {
  GOOD = 'GOOD',
  SERVICE = 'SERVICE',
}

export enum CostingMethod {
  FIFO = 'FIFO',
  LIFO = 'LIFO',
  WEIGHTED_AVERAGE = 'WEIGHTED_AVERAGE',
  STANDARD = 'STANDARD',
}

@Entity({ name: 'products' })
@Check('CHK_products_tracks_expiry', `"tracks_expiry" = false OR "trackingMethod" <> 'NONE'`)
@Index(['organizationId', 'sku'], { unique: true, where: '"sku" IS NOT NULL' })
@Index(['organizationId', 'name'], { unique: true })
@Index('UQ_products_organization_barcode', ['organizationId', 'barcode'], {
  unique: true,
  where: '"barcode" IS NOT NULL',
})
@Index('UQ_products_organization_scale_plu', ['organizationId', 'scalePlu'], {
  unique: true,
  where: '"scale_plu" IS NOT NULL',
})
@Check('CHK_products_scale_plu', `"scale_plu" IS NULL OR "scale_plu" ~ '^(0|[1-9][0-9]{0,5})$'`)
// Filing the register by category is the first thing anybody does with one.
@Index('IDX_products_category_id', ['categoryId'])
@Index('IDX_products_excise_tax', ['exciseTaxId'], { where: '"excise_tax_id" IS NOT NULL' })
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  /**
   * The tenant's own code for this product, unique among theirs when given.
   *
   * `blankToNullTransformer` because the unique index exempts NULL and not `''`: a form sends an
   * untouched field as the empty string, so the first product saved without a SKU took `''` and
   * the second was refused with "a record with that data already exists".
   */
  @Column({ length: 50, nullable: true, transformer: blankToNullTransformer })
  sku?: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  /**
   * The code printed on the packaging (EAN-13, UPC-A, GTIN-14…), unique among the tenant's
   * products when given — two products answering to the same scan is a till that rings up the
   * wrong one. Blank is stored as NULL for the same reason as the SKU.
   */
  @Column({ type: 'varchar', length: 64, nullable: true, transformer: blankToNullTransformer })
  barcode?: string | null;

  /**
   * The item's code in the shop's scales — its PLU — when it is weighed or priced at a
   * label-printing scale (doc 15, V6). The till reads it back from the label's EAN-13
   * (`readScaleLabel`). Digits only, kept without leading zeros, unique among the company's
   * products: `00123` on a label and `123` here are the same item.
   */
  @Column({ name: 'scale_plu', type: 'varchar', length: 6, nullable: true, transformer: scalePluTransformer })
  scalePlu?: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true, transformer: blankToNullTransformer })
  brand?: string | null;

  /**
   * Descriptive attributes that differ by kind of product — size, colour, weight, volume,
   * material. Free keys rather than columns: a shoe shop and a hardware store do not describe their
   * stock with the same words, and neither drives any calculation.
   */
  @Column({ type: 'jsonb', nullable: true })
  attributes?: Record<string, string> | null;

  /**
   * The tenant's own category, by reference.
   *
   * This was `category: string` — free text, fed by a `<select>` with three options written into
   * the template (`Electrónica`, `Accesorios`, `Monitores`). Renaming a category was impossible,
   * two spellings of the same category were two categories, and nothing could aggregate on it.
   *
   * Nullable because filing is not a precondition for selling: a product with no category is a
   * product nobody has got round to filing, which is a normal state and not an error.
   */
  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId: string | null;

  @ManyToOne(() => ProductCategory, { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'category_id', foreignKeyConstraintName: 'FK_products_category' })
  category: ProductCategory | null;

  @Column({
    type: 'decimal',
    precision: 18,
    scale: 6,
    default: 0.0,
    transformer: numericTransformerNotNull,
  })
  price: number;

  @Column({
    type: 'decimal',
    precision: 18,
    scale: 6,
    default: 0.0,
    transformer: numericTransformerNotNull,
  })
  cost: number;

  /**
   * On-hand quantity, at six decimals.
   *
   * It was an integer while the invoice line now bills fractional quantities: selling 1.5 kg of a
   * stocked good failed with `invalid input syntax for type integer`. Weight, volume and time are
   * ordinary units of sale.
   */
  @Column({
    type: 'decimal',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  stock: number;

  /**
   * Good or service. Services are not stocked: the invoice does not move inventory for them and
   * does not post cost of goods sold.
   */
  @Column({ type: 'enum', enum: ProductKind, default: ProductKind.GOOD })
  kind: ProductKind;

  /** Unit of measure code (`UND`, `KG`, `HR`, `LT`…), mapped to the authority's catalogue on send. */
  @Column({ name: 'unit_of_measure', type: 'varchar', length: 16, default: 'UND' })
  unitOfMeasure: string;

  /**
   * The unit a purchase line takes unless it says otherwise — a box bought from the supplier of
   * a product stocked by the piece (INV-14). `null`: the stock unit. Always convertible to it.
   */
  @Column({ name: 'purchase_unit_of_measure', type: 'varchar', length: 16, nullable: true })
  purchaseUnitOfMeasure?: string | null;

  /** The unit a sales line takes unless it says otherwise; `null`: the stock unit. */
  @Column({ name: 'sales_unit_of_measure', type: 'varchar', length: 16, nullable: true })
  salesUnitOfMeasure?: string | null;

  /** What its own packagings hold of the stock unit — «CJ = 24» (INV-14). Read with the product. */
  @OneToMany('ProductUnitConversion', 'product')
  unitConversions?: ProductUnitConversion[];

  /**
   * How this item is treated for consumption tax, and at what rate.
   *
   * Until now the rate came from the client on every request and the server could only check it
   * against the country's list of legal rates — which cannot tell an exempt book from an evasive
   * zero on a taxable good. Holding the classification on the catalogue makes the invoice derive
   * the rate instead of trusting it, and gives the 606/607 the exempt/taxed split they require.
   */
  @Column({ name: 'tax_treatment', type: 'varchar', length: 16, default: 'TAXED' })
  taxTreatment: string;

  /** Consumption-tax rate as a fraction (0.18 = 18 %). Ignored when the treatment is not TAXED. */
  @Column({
    name: 'tax_rate',
    type: 'decimal',
    precision: 9,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxRate: number;

  /** Excise duty (ISC) rate as a fraction, where the item is subject to one. */
  @Column({
    name: 'excise_rate',
    type: 'decimal',
    precision: 9,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  exciseRate: number;

  /**
   * A fixed-amount tax of the tenant's catalogue the item carries per unit (audit 2026-11-07,
   * FAC-TX-01): a specific excise per bottle, per litre, per pack. Charged as excise, quantity ×
   * amount, inside the consumption-tax base. Named by target string, not by import: the catalogue
   * belongs to configuration, and inventory only points at a row of it.
   */
  @Column({ name: 'excise_tax_id', type: 'uuid', nullable: true })
  exciseTaxId?: string | null;

  @ManyToOne('Tax', { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'excise_tax_id', foreignKeyConstraintName: 'FK_products_excise_tax' })
  exciseTax?: unknown;

  /** Item code as declared to the fiscal authority, where a catalogue applies (CFDI ClaveProdServ). */
  @Column({ name: 'fiscal_item_code', type: 'varchar', length: 32, nullable: true })
  fiscalItemCode?: string | null;

  /**
   * The rest of the catalogue values this product's market requires on a document line.
   *
   * `claveProdServ` and `claveUnidad` in Mexico, `codigoProducto` and the UNSPSC unit in Colombia,
   * the `codigoTipoItem` in Peru, `NCM` and `CFOP` in Brazil. Every one of these is drawn from a
   * catalogue the authority publishes and none of them can be inferred from the product's name: a
   * value invented here produces a document that is accepted and misdescribes what was sold, which
   * is worse than one that refuses to be built.
   *
   * A map rather than a column per market, because the set differs per country and a tenant sells
   * in one of them: columns for all seven would be six empty columns on every product row.
   */
  @Column({ name: 'fiscal_codes', type: 'jsonb', nullable: true })
  fiscalCodes?: Record<string, string> | null;

  @Column({
    name: 'reorder_level',
    type: 'decimal',
    precision: 18,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  reorderLevel?: number | null;

  @Column({ name: 'image_url', type: 'text', nullable: true })
  imageUrl?: string;

  @Column({
    type: 'enum',
    enum: ProductStatus,
    default: ProductStatus.ACTIVE,
  })
  status: ProductStatus;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({ name: 'organization_id' })
  organizationId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({
    type: 'enum',
    enum: TrackingMethod,
    default: TrackingMethod.NONE,
    comment:
      'Define si el producto se traza por lote, número de serie o ninguno.',
  })
  trackingMethod: TrackingMethod;

  /**
   * Whether its lots carry an expiry date (V4): a lot received without one is refused, goods leave
   * first-expired-first-out, and an expired lot is never sold. Only for a product tracked by lot or
   * serial — a product without lots has nowhere to keep the date.
   */
  @Column({ name: 'tracks_expiry', type: 'boolean', default: false })
  tracksExpiry: boolean;

  @Column({
    type: 'enum',
    enum: CostingMethod,
    default: CostingMethod.WEIGHTED_AVERAGE,
    comment: 'Método de costeo para el producto.',
  })
  costingMethod: CostingMethod;
}
