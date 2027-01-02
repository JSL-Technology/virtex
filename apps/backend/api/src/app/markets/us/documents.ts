// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketDocuments } from '../contracts';
import { NO_FISCAL_NUMBERING } from '../kit/documents';

/** United States: the sales documents the authority defines, and how an issued one is undone. */
export const documents: MarketDocuments = {
  fiscalNumbering: false,
  types: [],
  cancellation: null,
  // The documents carry no authority reason code: there is no authority behind them.
  adjustmentCodes: null,
  // The authority asks the receiver of a document for no verdict of its own here.
  counterpartyVerdictCodes: null,
  debitNotes: true,
  defaultCustomer: {
    nameKey: 'ledger.provisioning.walk_in_customer',
    fiscalProfile: {},
  },
  // The product issues no fiscal number here: the commercial number is the document's only one.
  numbering: NO_FISCAL_NUMBERING,
};
