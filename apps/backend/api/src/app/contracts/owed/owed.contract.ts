import { Injectable } from '@nestjs/common';

import type { OwedDocuments } from '../../shared/database/owed-documents';

/** Who owes: customers to the company, or the company to its suppliers. */
type Side = 'receivables' | 'payables';

/**
 * What is owed, answered by the module that owns the documents.
 *
 * Sales and Purchasing register theirs; the home page, the agenda and the spreadsheets, which may
 * not know either of them, ask here. A module that knows them asks its contract directly.
 */
@Injectable()
export class OwedRegistry {
  private readonly sides = new Map<Side, OwedDocuments>();

  register(side: Side, documents: OwedDocuments): void {
    this.sides.set(side, documents);
  }

  /** What customers owe the company. */
  get receivables(): OwedDocuments {
    return this.of('receivables');
  }

  /** What the company owes its suppliers. */
  get payables(): OwedDocuments {
    return this.of('payables');
  }

  /** Zero would read as «nobody owes anything»: without its module there is no answer. */
  private of(side: Side): OwedDocuments {
    const documents = this.sides.get(side);
    if (!documents) throw new Error(`Nobody registered what is owed as «${side}».`);
    return documents;
  }
}
