import { Injectable } from '@nestjs/common';

/** What was asked for, as SQL a source filters its own tables with. */
export interface SalesScopeSql {
  readonly organizationId: string;
  readonly branches: string;
  /** Keeps what was sold in the range, by a `date` column. */
  soldOn(column: string): string;
  /** The same by a `timestamptz` column, and the company's day that instant fell in. */
  soldAt(column: string): string;
  dayOf(column: string): string;
}

/** One row per document. Amounts are signed: what a customer got back is negative. */
export interface SaleDocumentColumns {
  /** `date`, in the company's calendar. */
  soldOn: string;
  /** What the customer was charged, taxes included, in the books' currency. */
  amount: string;
  /** Whether it is a sale of its own, or corrects another one: a note, a return. */
  isSale: string;
}

/** One row per line, signed like its document. */
export interface SaleLineColumns {
  productId: string;
  productCode: string;
  /** The product's name, or what the line says when it names none. */
  productName: string;
  customerId: string;
  /** Their tax id, as printed. */
  customerCode: string;
  customerName: string;
  quantity: string;
  /** Before tax and net of every discount, in the books' currency. */
  revenue: string;
  /** In the books' currency. Null when nobody recorded what it cost. */
  cost: string;
}

export interface SalesRows<Columns> {
  columns: Columns;
  /** From `FROM` on: the tables, and which of their rows count. */
  from: string;
}

/**
 * One module's sales. It says which of its documents count, with what sign and in which currency:
 * nobody else decides that for them.
 */
export interface SalesSource {
  readonly sourceName: string;
  documents(scope: SalesScopeSql): SalesRows<SaleDocumentColumns>[];
  lines(scope: SalesScopeSql): SalesRows<SaleLineColumns>[];
}

/** Every module that sells registers here. `SalesFigures` reads them all (`sales-figures`). */
@Injectable()
export class SalesSourceRegistry {
  private readonly sources = new Map<string, SalesSource>();

  register(source: SalesSource): void {
    this.sources.set(source.sourceName, source);
  }

  all(): SalesSource[] {
    return [...this.sources.values()];
  }
}
