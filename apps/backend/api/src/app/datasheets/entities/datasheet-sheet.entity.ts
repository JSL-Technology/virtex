
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn
} from 'typeorm';
import { DatasheetBook } from './datasheet-book.entity';

/** What a cell shows its content as; without one, as text. */
export const CELL_TYPES = ['number', 'currency', 'date'] as const;

export interface SheetCell {
  /** What the person typed: a value or a formula. */
  v: string | number | boolean | null;
  t?: (typeof CELL_TYPES)[number];
}

export type SheetCells = Record<string, SheetCell>;

export interface SheetSnapshot {
  takenAt: string;
  /** By the reference as the sheet asked it: `TOTAL_SALES`, `PRODUCT_COST(SKU-1)`. */
  values: Record<string, string | number>;
}

@Entity('datasheet_sheets')
export class DatasheetSheet {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column()
  index: number;

  @Column({ default: false })
  protected: boolean;

  /** By address, and only the cells that hold something: `{ A1: { v: '=TOTAL_SALES()', t: 'currency' } }`. */
  @Column({ type: 'jsonb', default: {} })
  cells: SheetCells;

  /**
   * In a «snapshot» book, what the ERP answered when it was saved: the sheet keeps showing that.
   * `null` in a live one, which asks again every time it opens.
   */
  @Column({ type: 'jsonb', nullable: true })
  snapshot: SheetSnapshot | null;

  @Column({ type: 'jsonb', default: [] })
  conditionalFormats: any[];

  @Column({ type: 'jsonb', default: [] })
  charts: any[];

  @Column({ type: 'jsonb', default: [] })
  namedRanges: any[];

  @ManyToOne(() => DatasheetBook, (book) => book.sheets, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bookId' })
  book: DatasheetBook;

  @Column()
  bookId: string;
}
