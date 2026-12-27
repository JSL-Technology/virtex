import type { AccountTypeCode } from '../accounting/account-classification.contract';

/**
 * What a field offers when a person has to choose one record of many — an account, a product, a
 * customer, a supplier — for the server and the web client.
 *
 * The server answers with the ones that fit what the choice is for, in order. Thirty-three fields
 * asked for a fixed number of accounts and threw away the ones that did not fit afterwards, so a
 * supplier's bill offered eight of the thirteen accounts it could be charged to, and which eight was
 * not even stable (audit 2026-12-27, FU-47).
 */

/** The first of the records that match. `more`: others match too, and the field says so. */
export interface ChoicePage<TChoice> {
  readonly rows: readonly TChoice[];
  readonly more: boolean;
}

/** The most records one page of a field brings. */
export const CHOICES_LIMIT = 50;

/**
 * What an account is wanted for. Which accounts serve each one is decided in one place of the server
 * (`contracts/accounting/account-purposes.ts`), and both what a field offers and what a save accepts
 * ask it.
 */
export const ACCOUNT_PURPOSES = [
  /** Any account of the chart: to read its ledger, or to merge it. */
  'any',
  /** A line of an entry somebody writes, or a plan of it: the account takes entries. */
  'posting',
  /** What a purchase is charged to. */
  'purchase',
  /** What a supplier's credit is taken off. */
  'supplier_credit',
  /** The other side of what was owed to a supplier in the system the company comes from. */
  'supplier_opening',
  /** Where a cost of importing waits until it is spread over the goods. */
  'landed_cost',
  /** Money: a bank account, or the cash. */
  'money',
  /** What a subsidiary's shares are carried on. */
  'investment',
  'asset_cost',
  'asset_accumulated_depreciation',
  'asset_depreciation_expense',
  'asset_revaluation_surplus',
  /** Where an asset registered by itself was paid from. */
  'asset_acquisition',
  'asset_disposal_proceeds',
  'asset_gain',
  'asset_loss',
] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];

export interface AccountChoice {
  readonly id: string;
  readonly code: string;
  /** By language, as the chart keeps it. */
  readonly name: string | Record<string, string>;
  readonly type: AccountTypeCode;
  /** The only currency it takes entries in; null when it takes any. */
  readonly currency: string | null;
}

/** How a sale of it is taxed. */
export const TAX_TREATMENTS = ['TAXED', 'ZERO_RATED', 'EXEMPT'] as const;
export type TaxTreatmentCode = (typeof TAX_TREATMENTS)[number];

/** How a product is followed through the warehouse: by quantity alone, by lot, or piece by piece. */
export const TRACKING_METHODS = ['NONE', 'LOT', 'SERIAL_NUMBER'] as const;
export type TrackingMethodCode = (typeof TRACKING_METHODS)[number];

/** What a product is wanted for: `any` includes the ones withdrawn from the catalogue. */
export const PRODUCT_PURPOSES = ['any', 'sale', 'purchase', 'stock'] as const;
export type ProductPurpose = (typeof PRODUCT_PURPOSES)[number];

/** A product with what a line of a document takes from it. */
export interface ProductChoice {
  readonly id: string;
  readonly sku: string | null;
  readonly name: string;
  readonly kind: 'GOOD' | 'SERVICE';
  readonly price: number;
  readonly cost: number;
  readonly taxTreatment: TaxTreatmentCode;
  /** The rate a line of it is taxed at, as a fraction: 0 when it is not taxed. */
  readonly taxRate: number;
  readonly stock: number;
  readonly unitOfMeasure: string;
  readonly purchaseUnitOfMeasure: string | null;
  readonly salesUnitOfMeasure: string | null;
  readonly trackingMethod: TrackingMethodCode;
  readonly tracksExpiry: boolean;
  /** No longer in the catalogue. New documents are not offered it; one that names it still reads it. */
  readonly withdrawn: boolean;
}

/** What a customer or a supplier is wanted for: `document`, one that new documents may name. */
export const PARTY_PURPOSES = ['any', 'document'] as const;
export type PartyPurpose = (typeof PARTY_PURPOSES)[number];

/** Somebody of the company. */
export interface PersonChoice {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** Whether they may answer a task of a process. */
  readonly canAct: boolean;
}

export interface PartyChoice {
  readonly id: string;
  readonly name: string;
  readonly taxId: string | null;
  /** The days it is given, or gives, to pay; null when nothing was agreed. */
  readonly paymentTermDays: number | null;
}
