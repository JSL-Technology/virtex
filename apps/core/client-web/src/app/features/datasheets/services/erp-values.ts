import { Observable, Subscription } from 'rxjs';

/** A figure of the ERP as a sheet names it: `PRODUCT_COST("SKU-1")`. */
export interface ErpReference {
  name: string;
  params: string[];
}

export type ErpAnswer = { value: string | number } | { error: string; params?: Record<string, unknown> };

/** The key the server answers under. */
export const referenceKey = ({ name, params }: ErpReference): string => (params.length ? `${name}(${params.join(',')})` : name);

/** As many as the server takes in one request. */
const BATCH = 200;

/**
 * What the ERP has answered to one sheet.
 *
 * A formula cannot wait, and an answer takes a request. So a formula reads what is here: if there is
 * nothing yet, the question joins the ones asked in the same calculation, they go together, and when
 * the answers arrive the sheet calculates again. The formulas themselves say what they need — nested,
 * or with a parameter taken from another cell — instead of somebody looking for names in their text.
 */
export class ErpValues {
  private answers = new Map<string, ErpAnswer>();
  private queued = new Map<string, ErpReference>();
  private readonly travelling = new Set<string>();
  private requests = new Subscription();
  private scheduled = false;
  private closed = false;

  constructor(
    private readonly ask: (references: ErpReference[]) => Observable<Record<string, ErpAnswer>>,
    private readonly arrived: () => void,
  ) {}

  /** What is known of it; `null` while the answer is on its way. */
  answerTo(reference: ErpReference): ErpAnswer | null {
    const key = referenceKey(reference);
    const known = this.answers.get(key);
    if (known) return known;
    if (!this.travelling.has(key)) this.queued.set(key, reference);
    this.schedule();
    return null;
  }

  /** The figures, for a sheet that keeps them as they are now. */
  values(): Record<string, string | number> {
    return Object.fromEntries([...this.answers].flatMap(([key, answer]) => ('value' in answer ? [[key, answer.value]] : [])));
  }

  /** The figures of a sheet that kept them. */
  restore(values: Record<string, string | number>): void {
    this.answers = new Map(Object.entries(values).map(([key, value]) => [key, { value }]));
  }

  /** Whatever is needed is asked again, and an answer still on its way no longer counts. */
  forget(): void {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.travelling.clear();
    this.queued.clear();
    this.answers.clear();
  }

  close(): void {
    this.closed = true;
    this.forget();
  }

  private schedule(): void {
    if (this.scheduled || this.closed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.send();
    });
  }

  private send(): void {
    const references = [...this.queued];
    this.queued = new Map();
    for (let from = 0; from < references.length; from += BATCH) {
      const batch = references.slice(from, from + BATCH);
      batch.forEach(([key]) => this.travelling.add(key));
      const settle = (answers: Record<string, ErpAnswer>) => {
        for (const [key] of batch) {
          this.travelling.delete(key);
          this.answers.set(key, answers[key] ?? { error: 'datasheets.value_unavailable' });
        }
        this.arrived();
      };
      this.requests.add(this.ask(batch.map(([, reference]) => reference)).subscribe({ next: settle, error: () => settle({}) }));
    }
  }
}
