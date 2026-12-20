import type { DocumentLot } from '../../inventory/contracts/stock-lots.contract';
import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Index, Check } from 'typeorm';
import type { Invoice } from './invoice.entity';
import { Product } from '../../inventory/entities/product.entity';
import { numericTransformer, numericTransformerNotNull, numericTransformerWithDefault } from '../../common/database/numeric.transformer';

/**
 * How a line is treated for consumption tax. The distinction is not cosmetic: the DGII's
 * `IndicadorFacturacion` has separate codes for "taxed at the standard rate", "taxed at the reduced
 * rate", "zero-rated" (exports, which carry the right to deduct input tax) and "exempt" (which does
 * not), and the 606/607 reports separate them too. Collapsing all of them onto a 0 % rate — which
 * is what a single `taxRate` field forces — misstates the return.
 */
export enum TaxTreatment {
  /** Levied at the market's standard or reduced rate; the rate is on the line. */
  TAXED = 'TAXED',
  /** Rate of zero WITH right to deduct input tax: exports, certain basic goods. */
  ZERO_RATED = 'ZERO_RATED',
  /** Outside the scope of the tax: no output tax, no right to deduct. */
  EXEMPT = 'EXEMPT',
}

@Entity({ name: 'invoice_line_item' })
@Check('CHK_invoice_line_item_excise_unit_amount', '"excise_unit_amount" >= 0')
@Check('CHK_invoice_line_item_stock_factor', '"stock_factor" > 0')
@Check(
  'CHK_invoice_line_item_excise_details',
  `"excise_details" IS NULL OR (jsonb_typeof("excise_details") = 'object' AND jsonb_typeof("excise_details" -> 'excises') = 'array')`,
)
@Index('IDX_invoice_line_item_invoice', ['invoiceId'])
export class InvoiceLineItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne('Invoice', 'lineItems', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invoiceId' })
  invoice: Invoice;

  @Column({ name: 'invoiceId', type: 'uuid', nullable: true })
  invoiceId?: string | null;

  /**
   * Optional: a line may bill a free-text concept — a service, a shipping charge, a rebate — that
   * is not an inventory item. Requiring a `productId` made it impossible to invoice anything that
   * is not stocked, which rules out every services business the product is sold to.
   */
  /**
   * `SET NULL`, not `RESTRICT`.
   *
   * A line is part of a fiscal document and has to outlive the catalogue: it carries its own
   * description, price, quantity, unit of measure and unit cost, so it stays completely readable
   * once the product is gone. `RESTRICT` was standing in for a business rule — "you may not delete
   * a product you have sold" — that belongs in the product service, where it can explain itself,
   * rather than in a constraint whose other effect was that a tenant which had issued one invoice
   * for one stocked product could never be deleted.
   */
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Product, { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'productId' })
  product?: Product | null;

  @Column({ name: 'productId', type: 'uuid', nullable: true })
  productId?: string | null;

  @Column()
  description: string;

  /** Order the line is printed and transmitted in; the DGII numbers items from 1. */
  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  /**
   * Six decimal places, because a quantity is not an integer.
   *
   * This was `int`, while the DTO accepted any number: a line for 1.5 hours computed its total from
   * 1.5 and stored 2, so the document's own detail contradicted its total. Weight, time, volume and
   * fractional packs are the ordinary case in most of the sectors this product serves.
   */
  @Column('decimal', {
    precision: 18,
    scale: 6,
    transformer: numericTransformerNotNull,
  })
  quantity: number;

  /** Unit of measure, as a code. Mapped to the fiscal authority's catalogue when transmitting. */
  @Column({ name: 'unit_of_measure', type: 'varchar', length: 16, nullable: true })
  unitOfMeasure?: string | null;

  /**
   * Stock units one unit of this line holds — 24 for a box of 24 of a product stocked by the piece
   * (INV-14). Resolved when the line is written and frozen: a packaging changed later does not
   * change what the document moves. 1 for a line in the stock unit, and for every line written
   * before conversions existed, which moved one-for-one.
   */
  @Column('decimal', { name: 'stock_factor', precision: 24, scale: 12, default: 1, transformer: numericTransformerWithDefault })
  stockFactor: number;

  /**
   * The lots or serial numbers the line sells, in its unit, as the draft named them (V4). Null, the
   * lots that expire first left at issuance; the kardex records the ones that did, in any case.
   */
  @Column({ type: 'jsonb', nullable: true })
  lots?: DocumentLot[] | null;

  /** Unit price before discount, at six decimals: fuel and pharma routinely need more than two. */
  @Column('decimal', {
    precision: 18,
    scale: 6,
    transformer: numericTransformerNotNull,
  })
  price: number;

  /**
   * The list that priced the line, and the price it gave. A unit price that differs from
   * `listPrice` was typed over the list; `null` when no list applied (catalogue or free text).
   */
  @Column({ name: 'price_list_id', type: 'uuid', nullable: true })
  priceListId?: string | null;

  @Column('decimal', { name: 'list_price', precision: 18, scale: 6, nullable: true, transformer: numericTransformer })
  listPrice?: number | null;

  /** Discount granted on this line, as a fraction (0.10 = 10 %). */
  @Column('decimal', {
    name: 'discount_rate',
    precision: 9,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  discountRate: number;

  @Column('decimal', {
    name: 'discount_amount',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  discountAmount: number;

  /** quantity × price − line discount. Not the tax base: the document discount comes off it. */
  @Column('decimal', {
    name: 'line_subtotal',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  lineSubtotal: number;

  /**
   * This line's share of the document-level discount.
   *
   * Stored per line because the discount reduces the taxable base and the base has to be
   * reconstructible line by line: the e-CF carries `MontoItem` net of it, the DGII recomputes the
   * ITBIS from it, and a credit note against one line has to know how much discount that line
   * carried. Allocated by largest remainder so the shares sum to the document discount exactly.
   */
  @Column('decimal', {
    name: 'document_discount_amount',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  documentDiscountAmount: number;

  /** `lineSubtotal − documentDiscountAmount`: what tax and excise were actually charged on. */
  @Column('decimal', {
    name: 'taxable_base',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxableBase: number;

  /** Consumption-tax rate as a fraction (0.18 = 18 %). Zero when exempt or zero-rated. */
  @Column('decimal', {
    precision: 9,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxRate: number;

  @Column('decimal', {
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxAmount: number;

  @Column({
    name: 'tax_treatment',
    type: 'enum',
    enum: TaxTreatment,
    default: TaxTreatment.TAXED,
  })
  taxTreatment: TaxTreatment;

  /**
   * Whether the line bills a service rather than a good.
   *
   * The e-CF carries `IndicadorBienoServicio` per line and the 606/607 split the amount invoiced in
   * goods from the amount invoiced in services. Every line used to be transmitted as a good.
   */
  @Column({ name: 'is_service', default: false })
  isService: boolean;

  /** Excise duty (ISC in the Dominican Republic) charged on the line, if any. */
  @Column('decimal', {
    name: 'excise_amount',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  exciseAmount: number;

  /**
   * The fixed tax charged per unit, in the document's currency (FAC-TX-01): part of `exciseAmount`.
   * Recorded so the document says what it charged, whatever the catalogue says later.
   */
  @Column('decimal', {
    name: 'excise_unit_amount',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  exciseUnitAmount: number;

  /**
   * The line's excises by the authority's code, where the market computes them (the Dominican ISC
   * of Table I: audit 2026-12-12, N-03), and the item fields the e-invoice states for the authority
   * to recompute them. A snapshot of the sale. Null where the excise is the tenant's own.
   */
  @Column({ name: 'excise_details', type: 'jsonb', nullable: true })
  exciseDetails?: LineExciseDetails | null;

  /**
   * The catalogue values the line was issued with, copied from the product at that moment.
   *
   * A snapshot, like `taxRate` beside it and for the same reason: a document is a record of what
   * was declared, and re-reading the product's current codes to rebuild a document issued two
   * years ago would reconstruct a different declaration from the one filed.
   */
  @Column({ name: 'fiscal_codes', type: 'jsonb', nullable: true })
  fiscalCodes?: Record<string, string> | null;

  /** Unit cost at the moment of sale, used to post cost of goods sold. */
  @Column('decimal', {
    name: 'unit_cost',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  unitCost: number;

  /** Quantity already returned by credit notes, so a line cannot be credited twice. */
  @Column('decimal', {
    name: 'credited_quantity',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  creditedQuantity: number;

  /** On a credit-note line: the invoice line it credits. */
  @Column({ name: 'source_line_id', type: 'uuid', nullable: true })
  sourceLineId?: string | null;
}

/** One excise of a line, by the authority's code, as it was charged. */
export interface LineExcise {
  code: string;
  /** As the authority prints it: a percentage, or the amount in force of a specific excise. */
  printedRate: number;
  /** In the document's currency. */
  amount: number;
  /** True when the consumption tax was charged on it. */
  inConsumptionTaxBase: boolean;
}

export interface LineExciseDetails {
  excises: LineExcise[];
  /** The item fields the e-invoice states (degrees of alcohol, reference quantity, retail price…). */
  attributes: Record<string, string | number>;
}
