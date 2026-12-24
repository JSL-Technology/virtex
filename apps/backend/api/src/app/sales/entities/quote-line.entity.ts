import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Check } from 'typeorm';
import { numericTransformer, numericTransformerNotNull, numericTransformerWithDefault } from '../../common/database/numeric.transformer';
import type { Quote } from './quote.entity';
import { Product } from '../../inventory/entities/product.entity';

@Entity({ name: 'quote_lines' })
@Check('CHK_quote_lines_stock_factor', '"stock_factor" > 0')
export class QuoteLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne('Quote', 'lines', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quote_id' })
  quote: Quote;

  /**
   * `SET NULL`, explicitly.
   *
   * A quote line carries its own description and price, so it stays readable once the catalogue
   * entry is gone — and the default `NO ACTION` blocked tenant deletion.
   */
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Product, { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column()
  description: string;

  /** Position on the document: lines read back in the order they were written. */
  @Column({ name: 'line_order', type: 'int', default: 0 })
  lineOrder: number;

  /** Fractional: hours of service and kilograms are quoted too. It was an integer. */
  @Column('decimal', { precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantity: number;

  /** The unit the line is quoted in; `null` on lines written before units converted — the stock unit. */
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

  @Column('decimal', { precision: 18, scale: 6, transformer: numericTransformerNotNull })
  unitPrice: number;

  /**
   * The list that priced the line, and the price it gave. A unit price that differs from
   * `listPrice` was typed over the list; `null` when no list applied (catalogue or free text).
   */
  @Column({ name: 'price_list_id', type: 'uuid', nullable: true })
  priceListId?: string | null;

  @Column('decimal', { name: 'list_price', precision: 18, scale: 6, nullable: true, transformer: numericTransformer })
  listPrice?: number | null;

  @Column('decimal', { name: 'discount_rate', precision: 7, scale: 6, default: 0, transformer: numericTransformerNotNull })
  discountRate: number;

  @Column('decimal', { name: 'tax_rate', precision: 7, scale: 6, default: 0, transformer: numericTransformerNotNull })
  taxRate: number;

  @Column('decimal', { name: 'tax_amount', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  taxAmount: number;

  /** quantity × unitPrice less the line discount, before tax. */
  @Column('decimal', { precision: 18, scale: 2, transformer: numericTransformerNotNull })
  lineTotal: number;
}