import { Signal, computed, inject, signal } from '@angular/core';
import { map } from 'rxjs/operators';
import { answersByKey } from '../../../core/http/reads/answers-by-key';
import { DocumentLot, StockService } from './stock.service';

/** What a line asks the register: a product in a warehouse, or one lot of it there. */
export interface StockQuestion {
  readonly productId: string;
  readonly warehouseId: string;
  /** A line of one lot is about what that lot holds (V4); a new lot holds nothing yet. */
  readonly lot?: DocumentLot | null;
}

/** What the warehouse holds of what each line of a document names. */
export interface StockOfLines {
  /** By line, in their order; `null` while it is not known, or the line names nothing yet. */
  readonly held: Signal<ReadonlyArray<number | null>>;
  /** The lines moved, or one went. */
  follow(): void;
  /** A line, or the warehouse, changed: asks for that line, or for all of them. */
  refresh(index?: number): void;
  /** What the document itself says it held. */
  state(held: ReadonlyArray<number | null | undefined>): void;
}

/**
 * The stock beside each line of an adjustment or a transfer. Call from an injection context.
 * `questionsOf` reads the form as it is; a line without product or warehouse asks nothing.
 */
export function stockOfLines(questionsOf: () => ReadonlyArray<StockQuestion>): StockOfLines {
  const stock = inject(StockService);
  const asked = signal<ReadonlyArray<StockQuestion>>([]);
  const answers = answersByKey(
    ({ productId, warehouseId, lot }: StockQuestion) =>
      lot
        ? stock.availableLots(productId, { warehouseId, sellableOnly: false }).pipe(
            map((rows) => {
              const found = rows.find((row) => (lot.lotId ? row.id === lot.lotId : row.code.toUpperCase() === codeOf(lot)));
              return Number(found?.quantityOnHand ?? 0);
            }),
          )
        : stock
            .onHand({ productId, warehouseId, includeZero: true, limit: 1 })
            .pipe(map((result) => Number(result.items[0]?.quantityOnHand ?? 0))),
    ({ productId, warehouseId, lot }) => [warehouseId, productId, lot?.lotId ?? codeOf(lot)].join('|'),
  );
  const complete = (question: StockQuestion) => !!question.productId && !!question.warehouseId;
  const follow = () => asked.set([...questionsOf()]);

  return {
    held: computed(() => asked().map((question) => (complete(question) ? (answers.of(question) ?? null) : null))),
    follow,
    refresh: (index) => {
      follow();
      const lines = asked();
      (index === undefined ? lines : lines.slice(index, index + 1)).filter(complete).forEach((question) => answers.ask(question));
    },
    state: (held) => {
      follow();
      asked().forEach((question, index) => {
        const value = held[index];
        if (value !== null && value !== undefined && complete(question)) answers.set(question, value);
      });
    },
  };
}

function codeOf(lot: DocumentLot | null | undefined): string {
  return lot?.code?.trim().toUpperCase() ?? '';
}
