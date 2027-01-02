import { IdentityDocumentType } from '../../localization/contracts/identity-document-catalogue.contract';
import { Audited } from '../../audit/audited.decorator';
import type { EarlyPaymentDiscountOffer, PaymentScheduleLine } from '@virtex/shared/types';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  VersionColumn,
  Index,
  Check,
} from 'typeorm';
import { InvoiceLineItem } from './invoice-line-item.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Currency } from '../../currencies/entities/currency.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { numericTransformer, numericTransformerNotNull, numericTransformerWithDefault } from '../../common/database/numeric.transformer';
import { roundToCurrency } from '../../common/money';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';
import { ADJUSTMENT_REASONS, type AdjustmentReason, type TaxpayerKindValue } from '../../markets';
import { addressDivisionCheck, addressMarketCheck, INVOICE_BUYER_ADDRESS } from '../../shared/database/address-checks';

export enum InvoiceStatus {
  /** Prepared but not issued. Carries NO fiscal number and is not posted to the ledger. */
  DRAFT = 'Draft',
  /** Issued: fiscal number assigned, posted, awaiting collection. */
  PENDING = 'Pending',
  PAID = 'Paid',
  PARTIALLY_PAID = 'Partially Paid',
  /** Annulled by a full credit note, or voided before issuance. */
  VOID = 'Void',
  /** The document itself is a credit note. */
  CREDIT_NOTE = 'Credit Note',
}

/**
 * What the customer gives for what the document delivers.
 *
 * `GRATUITOUS` is a delivery free of charge — a sample, a gift — that the market's law still treats
 * as a transfer (`MarketDocuments.gratuitousTransfer`): the document states the goods' value and
 * the consumption tax owed on it, the company bears both, and nobody owes it anything. Not a sale
 * at price zero: a zero price states no value, and the tax the law charges on that value would be
 * left undeclared (audit 2026-12-13, F-07).
 */
export const INVOICE_CONSIDERATIONS = ['ONEROUS', 'GRATUITOUS'] as const;
export type InvoiceConsideration = (typeof INVOICE_CONSIDERATIONS)[number];

/** How a VOID document came to be void. */
export enum CancellationMode {
  /** A commercial document the authority never saw, voided because nothing had touched it. */
  VOID = 'VOID',
  /** Annulled by the issuer and declared to the authority (the Dominican 608). */
  REPORTED = 'REPORTED',
  /** Reversed in full by a credit note: still the sale it was, corrected by the note. */
  CREDIT_NOTE = 'CREDIT_NOTE',
  /**
   * Annulled because the authority rejected its electronic document: it never existed fiscally, so
   * it leaves the sales report and its number, where the authority did not spend it, is reissued.
   */
  REJECTED = 'REJECTED',
  /**
   * Annulled before its authority ever received its electronic document (QA-05): withdrawn, never
   * sent. It never existed fiscally either: it leaves every report, and its number goes back to its
   * range for the next document.
   */
  WITHDRAWN = 'WITHDRAWN',
}

/** The ways out of a document the authority holds no valid electronic document for: it never existed fiscally. */
export const NEVER_FILED_CANCELLATIONS: readonly CancellationMode[] = [CancellationMode.REJECTED, CancellationMode.WITHDRAWN];

/** Whether a document was annulled because the authority holds no valid document for it. */
export function neverFiled(mode: CancellationMode | null | undefined): boolean {
  return !!mode && NEVER_FILED_CANCELLATIONS.includes(mode);
}

export enum InvoiceType {
  INVOICE = 'INVOICE',
  CREDIT_NOTE = 'CREDIT_NOTE',
  DEBIT_NOTE = 'DEBIT_NOTE',
}

/**
 * How the document is settled. The two-letter values are the product's own; the DGII code they map
 * to lives in `einvoicing/regimes/do/dgii-catalogues.ts`, because the same commercial concept carries
 * different codes in different regimes.
 */
export enum PaymentMethod {
  CASH = 'CASH',
  CHECK = 'CHECK',
  CREDIT_CARD = 'CREDIT_CARD',
  DEBIT_CARD = 'DEBIT_CARD',
  CREDIT = 'CREDIT',
  BANK_TRANSFER = 'BANK_TRANSFER',
  GIFT_CARD = 'GIFT_CARD',
  SWAP = 'SWAP',
  OTHER = 'OTHER',
}

@Index('IDX_invoices_org_branch', ['organizationId', 'branchId'])
@Index('IDX_invoices_payment_term', ['paymentTermId'], { where: '"payment_term_id" IS NOT NULL' })
@Check('CHK_invoices_payment_schedule', `"payment_schedule" IS NULL OR (jsonb_typeof("payment_schedule") = 'array' AND jsonb_array_length("payment_schedule") >= 1)`)
@Audited()
@Check('CHK_invoices_currency_code', `"currency_code" ~ '^[A-Z]{3}$'`)
@Entity({ name: 'invoices' })
@Check('CHK_invoices_fiscal_attributes', `jsonb_typeof("fiscal_attributes") = 'object'`)
@Check(
  'CK_invoices_customer_fiscal_profile',
  `jsonb_typeof(customer_fiscal_profile) = 'object' AND NOT jsonb_path_exists(customer_fiscal_profile, '$.* ? (@.type() != "string")')`,
)
@Check(
  'CHK_invoices_adjustment_reason',
  `"adjustment_reason" IS NULL OR "adjustment_reason" IN (${ADJUSTMENT_REASONS.map((reason) => `'${reason}'`).join(', ')})`,
)
@Check('CHK_invoices_document_discount_rate', `"document_discount_rate" >= 0 AND "document_discount_rate" < 1`)
@Check('CHK_invoices_service_charge_rate', `"service_charge_rate" >= 0 AND "service_charge_rate" <= 0.5`)
@Check(
  'CHK_invoices_withholding_override_rates',
  `("withholding_override_tax_rate" IS NULL OR "withholding_override_tax_rate" BETWEEN 0 AND 1) AND ("withholding_override_income_tax_rate" IS NULL OR "withholding_override_income_tax_rate" BETWEEN 0 AND 1)`,
)
@Check('CHK_invoices_consideration', `"consideration" IN ('ONEROUS', 'GRATUITOUS')`)
// A delivery free of charge is owed by nobody and paid by nobody: no receivable, no withholding (no
// payment to withhold from) and no service charge (no service billed). Enforced here so no path —
// a migration, an import, a future screen — can record one that is half a sale.
@Check(
  'CHK_invoices_gratuitous_owes_nothing',
  `"consideration" <> 'GRATUITOUS' OR ("net_receivable" = 0 AND "balance" = 0 AND "service_charge" = 0 AND "tax_withheld" = 0 AND "income_tax_withheld" = 0)`,
)
@Check('CHK_invoices_cancellation_mode', `"cancellation_mode" IS NULL OR "cancellation_mode" IN ('VOID', 'REPORTED', 'CREDIT_NOTE', 'REJECTED', 'WITHDRAWN')`)
// The buyer's number and the document it is, by both halves of the catalogue's key, or neither
// (migrations InvoiceBuyerDocument1790131800000, QA-04, and DocumentBuyersStateTheirDocument
// 1790203770000, L-8b: a number no longer travels without its document).
@Check(
  'CK_invoices_customer_tax_id_document',
  `("customer_tax_id" IS NULL AND "customer_tax_id_type" IS NULL AND "customer_tax_id_country" IS NULL)
    OR ("customer_tax_id" IS NOT NULL AND btrim("customer_tax_id") <> '' AND "customer_tax_id_type" IS NOT NULL AND "customer_tax_id_country" IS NOT NULL)`,
)
@Check('CK_invoices_customer_country', `"customer_country" IS NULL OR "customer_country" ~ '^[A-Z]{2}$'`)
// A buyer named by a number says whether it is a company or a natural person (BuyersStateTheirKind
// 1790203780000, L-8b2); a document issued to one kind says it for them (`virtex_party_kind_serves_document`).
@Check(
  'CK_invoices_customer_taxpayer_kind',
  `(customer_taxpayer_kind IS NULL OR customer_taxpayer_kind IN ('company', 'individual')) AND (customer_tax_id IS NULL OR customer_taxpayer_kind IS NOT NULL)`,
)
@Index('IDX_invoices_org_issue_date', ['organizationId', 'issueDate'])
// What was issued on paper during a contingency is found by its moment, not its calendar date (R-03).
@Index('IDX_invoices_org_issued_at', ['organizationId', 'issuedAt'])
@Index('IDX_invoices_org_created', ['organizationId', 'createdAt', 'id'])
@Index('IDX_invoices_org_external_reference', ['organizationId', 'externalReference'], { where: '"external_reference" IS NOT NULL' })
@Index('IDX_invoices_org_status', ['organizationId', 'status'])
@Index('IDX_invoices_org_customer', ['organizationId', 'customerId'])
// One fiscal number per tenant, enforced by the database rather than by hope. Re-provisioning a
// range used to reset the counter and silently reissue numbers already on customers' invoices; the
// overlap check in FiscalRangeService.register prevents it, and this index is what makes the
// guarantee hold even if a future path forgets to ask. A document annulled because the authority
// rejected it, or withdrawn before it ever received it, never existed fiscally: the number it
// carried, where the authority did not spend it, goes to the next document (audit 2026-12-12,
// N-02; QA-05).
@Index('UQ_invoices_org_fiscal_number', ['organizationId', 'fiscalNumber'], {
  unique: true,
  where: `"fiscal_number" IS NOT NULL AND "cancellation_mode" IS DISTINCT FROM 'REJECTED' AND "cancellation_mode" IS DISTINCT FROM 'WITHDRAWN'`,
})
@Index('UQ_invoices_org_number', ['organizationId', 'invoiceNumber'], { unique: true })
// The numbers already drawn from a range, for registering a new range that must not overlap them
// and for matching a document to the range it came from.
@Index('IDX_invoices_fiscal_sequence', ['organizationId', 'fiscalDocumentType', 'fiscalSeries', 'fiscalSequence'], {
  where: '"fiscal_sequence" IS NOT NULL',
})
// The buyer's address as frozen holds to the model of its country, as the customer's did
// (`AddressesStateTheirParts1790204500000`).
@Check('CHK_invoices_customer_address_market', addressMarketCheck(INVOICE_BUYER_ADDRESS))
@Check('CHK_invoices_customer_division_coded', addressDivisionCheck(INVOICE_BUYER_ADDRESS))
export class Invoice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id' })
  organizationId: string;

  /** The branch this was issued from — see `IssuedAtBranch`. Null for a company without branches, and for documents that predate them. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId: string | null;

  @IssuedAtBranch('FK_invoices_branch')
  branch?: BranchRef | null;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  /** Internal, always-present document number from its number series (`number_series`). */
  @Column({ name: 'invoiceNumber' })
  invoiceNumber: string;

  /**
   * The number the tax authority's series assigned to this document.
   *
   * Called `ncf_number` until now — "Número de Comprobante Fiscal", a DGII term — on a column that
   * holds the folio of a Mexican CFDI, the número of a Chilean DTE and the chave de acesso of a
   * Brazilian NF-e just as readily. The comment already conceded the point ("NCF / e-NCF **in the
   * Dominican Republic**"): the semantics had generalised and the name had not.
   *
   * Null while the document is a draft, and in regimes that issue no fiscal number at all.
   */
  @Column({ name: 'fiscal_number', type: 'varchar', nullable: true })
  fiscalNumber?: string | null;

  /** The fiscal document type the number was drawn from (`E31`, `E32`, `B01`…). */
  @Column({ name: 'fiscal_document_type', type: 'varchar', length: 8, nullable: true })
  fiscalDocumentType?: string | null;

  /** Expiry of the authorization that covers `fiscalNumber`, stamped at issuance. */
  @Column({ name: 'fiscal_number_expires_at', type: 'date', nullable: true })
  fiscalNumberExpiresAt?: string | null;

  /**
   * The consecutive the number was drawn as, from the tenant's authorised range, and that range's
   * series (`''` where the market numbers without one).
   *
   * Recorded at issuance so nothing reads them back out of the formatted number: the authority's
   * mask decides how `fiscalNumber` is written, and a prefix that carries a digit (`FE2` + `1001`)
   * cannot be parsed back into its parts. A range is checked against the numbers already issued
   * from it, and an e-invoicing builder writes the consecutive, from these two columns. Null where
   * the number was not drawn from a range — a stamp, the authority's own counter, no fiscal number.
   */
  @Column({ name: 'fiscal_sequence', type: 'bigint', nullable: true, transformer: numericTransformer })
  fiscalSequence?: number | null;

  @Column({ name: 'fiscal_series', type: 'varchar', length: 16, nullable: true })
  fiscalSeries?: string | null;

  /**
   * What the market's authority asks of THIS document beyond its figures, by the keys the market
   * declares document-level (`FiscalFieldSpec.documentLevel`): the Dominican `TipoIngresos`.
   *
   * A draft holds only what was stated for it. Issuing freezes every answer the document declares —
   * the stated one, else the one of the document it modifies, else the company's — so the e-CF and
   * every return that lists the document read one value, whatever the company's profile says later
   * (audit 2026-12-13, F-06). Validated against the market's catalogue before it is written.
   */
  @Column({ name: 'fiscal_attributes', type: 'jsonb', default: () => `'{}'` })
  fiscalAttributes!: Record<string, string>;

  /**
   * One customer column, with a foreign key.
   *
   * The table used to carry BOTH `"customerId" varchar NOT NULL` (from a bare `@Column()`) and
   * `customer_id uuid` (from the relation's join column): two columns holding the same fact, only
   * one of them constrained, free to diverge.
   */
  /**
   * `CASCADE`, not `RESTRICT`.
   *
   * `RESTRICT` made the tenant undeletable: `organizations` cascades to the parent and PostgreSQL
   * does not promise to clear this child first, so `DELETE FROM organizations` aborted on any
   * tenant that had ever used the feature. Refusing to delete a parent still in use belongs in the
   * owning service, which can say why.
   */
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Customer, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'customer_id' })
  customer: Customer;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  /** Buyer identity as printed on the document, frozen at issuance. */
  @Column()
  customerName: string;

  @Column({ type: 'text', nullable: true })
  customerAddress?: string | null;

  @Column({ name: 'customer_tax_id', type: 'varchar', nullable: true })
  customerTaxId?: string | null;

  /**
   * Which document `customerTaxId` is, by the identity-document catalogue's key, frozen with it
   * (QA-04). A Dominican RNC and a passport are both "the buyer's identifier", and the e-CF sends
   * them in different elements; reading the kind from the customer at send time would describe the
   * old number by a newer record. Present exactly when the number is
   * (`CK_invoices_customer_tax_id_document`), and one the catalogue declares
   * (`FK_invoices_customer_tax_id_document`): no reader judges a number by its shape (L-8b).
   */
  @Column({ name: 'customer_tax_id_type', type: 'varchar', length: 32, nullable: true })
  customerTaxIdType?: string | null;

  /** The country that issued that document: `XX` for a passport, as the catalogue files it. */
  @Column({ name: 'customer_tax_id_country', type: 'char', length: 2, nullable: true })
  customerTaxIdCountry?: string | null;

  /** The catalogue entry the buyer's document is; declared for its foreign key. */
  @ManyToOne(() => IdentityDocumentType, { nullable: true })
  @JoinColumn([
    { name: 'customer_tax_id_country', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_invoices_customer_tax_id_document' },
    { name: 'customer_tax_id_type', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_invoices_customer_tax_id_document' },
  ])
  customerTaxIdDocument?: IdentityDocumentType | null;

  /** Where the buyer is, ISO 3166-1 alpha-2, frozen at issuance (`PaisComprador` of an export). */
  @Column({ name: 'customer_country', type: 'char', length: 2, nullable: true })
  customerCountry?: string | null;

  /**
   * Whether the buyer is a juridical or a natural person, frozen with the document: what the DIAN
   * reads as `AdditionalAccountID`. Stated whenever there is a number
   * (`CK_invoices_customer_taxpayer_kind`).
   */
  @Column({ name: 'customer_taxpayer_kind', type: 'varchar', length: 16, nullable: true })
  customerTaxpayerKind?: TaxpayerKindValue | null;

  /**
   * What the buyer answered of its company's market's buyer fields, frozen with the document
   * (L-8b3b): AFIP's receiver VAT condition, which the document states and which decides its class.
   * Required ones are checked when the document is issued, and a document is not issued without
   * them.
   */
  @Column({ name: 'customer_fiscal_profile', type: 'jsonb', default: () => `'{}'` })
  customerFiscalProfile: Record<string, string>;

  /**
   * The buyer's city, state and postal code, frozen at issuance like the street (L-8b2). The NF-e
   * and the CFDI carry them; read from the live customer, a document re-sent after a contingency
   * named the buyer as they were the day it was re-sent.
   */
  @Column({ name: 'customer_city', type: 'varchar', nullable: true })
  customerCity?: string | null;

  /** The parts of the buyer's street line and its locality's code, frozen with the rest (F-53a). */
  @Column({ name: 'customer_address_number', type: 'varchar', length: 60, nullable: true })
  customerAddressNumber?: string | null;

  @Column({ name: 'customer_address_complement', type: 'varchar', length: 60, nullable: true })
  customerAddressComplement?: string | null;

  @Column({ name: 'customer_address_district', type: 'varchar', length: 60, nullable: true })
  customerAddressDistrict?: string | null;

  @Column({ name: 'customer_locality_code', type: 'varchar', length: 12, nullable: true })
  customerLocalityCode?: string | null;

  @Column({ name: 'customer_state_or_province', type: 'varchar', nullable: true })
  customerStateOrProvince?: string | null;

  @Column({ name: 'customer_postal_code', type: 'varchar', nullable: true })
  customerPostalCode?: string | null;

  @Column('date')
  issueDate: string;

  @Column('date')
  dueDate: string;

  /**
   * The payment term the document was issued under, and what it gave (ARQ-11). The schedule is a
   * snapshot — one line per installment, the amounts summing to the total — so editing the term
   * later does not move the dates of a document already issued; `dueDate` is its last line. Null on
   * documents issued before terms existed: those are one installment on `dueDate`.
   */
  @Column({ name: 'payment_term_id', type: 'uuid', nullable: true })
  paymentTermId?: string | null;

  // By name: the term is the payment-terms module's (verify:boundaries).
  @ManyToOne('PaymentTerm', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'payment_term_id', foreignKeyConstraintName: 'FK_invoices_payment_term' })
  paymentTerm?: unknown;

  @Column({ name: 'payment_schedule', type: 'jsonb', nullable: true })
  paymentSchedule?: PaymentScheduleLine[] | null;

  /** The discount for paying early the term offered on this document, if any. */
  @Column({ name: 'early_payment_discount', type: 'jsonb', nullable: true })
  earlyPaymentDiscount?: EarlyPaymentDiscountOffer | null;

  /** When the document left draft and consumed its fiscal number. */
  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true })
  issuedAt?: Date | null;

  // ── Amounts, all in the transaction currency ──────────────────────────────
  //
  // Every one of these is derived server-side from the line items and is never taken from the
  // client. They are stored rather than recomputed because a fiscal document is a historical record:
  // a price list or tax rate changing tomorrow must not restate what was invoiced yesterday.

  /** Sum of line amounts net of line discounts, before document discount and tax. */
  @Column('decimal', {
    precision: 18,
    scale: 2,
    transformer: numericTransformerNotNull,
    comment: 'Subtotal in transaction currency, net of line discounts',
  })
  subtotal: number;

  /** Document-level discount. Line discounts are already reflected in `subtotal`. */
  @Column('decimal', {
    name: 'discount_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  discountTotal: number;

  /** Taxable base, split out because every fiscal report asks for it separately. */
  @Column('decimal', {
    name: 'taxed_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxedTotal: number;

  @Column('decimal', {
    name: 'exempt_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  exemptTotal: number;

  /** Amount invoiced as goods, and as services. The DGII 606/607 report the two separately. */
  @Column('decimal', {
    name: 'goods_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  goodsTotal: number;

  @Column('decimal', {
    name: 'services_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  servicesTotal: number;

  @Column('decimal', {
    precision: 18,
    scale: 2,
    transformer: numericTransformerNotNull,
    comment: 'Consumption tax in transaction currency',
  })
  tax: number;

  /**
   * Legally mandated service charge — the 10 % propina legal in the Dominican Republic. Collected
   * on behalf of staff, so it is a liability, never revenue, and it is NOT part of the taxable base.
   */
  @Column('decimal', {
    name: 'service_charge',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  serviceCharge: number;

  /** Consumption tax the buyer withholds and remits on our behalf (ITBIS retenido). */
  @Column('decimal', {
    name: 'tax_withheld',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxWithheld: number;

  /** Income tax the buyer withholds (ISR retenido). */
  @Column('decimal', {
    name: 'income_tax_withheld',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  incomeTaxWithheld: number;

  /**
   * Which withholding regimes produced the two figures above.
   *
   * Recorded so a filing can be traced back to the rule that generated it. Nothing did: the rates
   * arrived on the request and the document kept only their result, so a return that reported a
   * withholding could not say on what authority it had been taken.
   *
   * Empty when nothing was withheld, and also when the tenant overrode the regime — in which case
   * `withholdingOverrideReason` carries the justification instead.
   */
  @Column({ name: 'withholding_regime_codes', type: 'text', array: true, default: '{}' })
  withholdingRegimeCodes: string[];

  /**
   * Why this document withheld something other than what its regime produces.
   *
   * Null on an ordinary document. Non-null is not an error — a market this product does not model,
   * a designation that changed this week — but it is a decision somebody made, and it is on the
   * document rather than in a log that rotates.
   */
  @Column({ name: 'withholding_override_reason', type: 'text', nullable: true })
  withholdingOverrideReason: string | null;

  /**
   * The withholding rates the person stated against the regime, kept with the reason above.
   *
   * Null unless there is an override. A draft is rebuilt from what was stated each time it is
   * edited; without these the edit screen could only send the regime's rates back, and the
   * override would vanish on the first save.
   */
  @Column('decimal', { name: 'withholding_override_tax_rate', precision: 7, scale: 6, nullable: true, transformer: numericTransformer })
  withholdingOverrideTaxRate: number | null;

  @Column('decimal', { name: 'withholding_override_income_tax_rate', precision: 7, scale: 6, nullable: true, transformer: numericTransformer })
  withholdingOverrideIncomeTaxRate: number | null;

  /**
   * The document discount as stated, a fraction of the subtotal; `discountTotal` is its result.
   *
   * Stored for the same reason as the rates above: a draft is rebuilt from what was stated, and an
   * amount cannot be turned back into the rate that produced it exactly.
   */
  @Column('decimal', { name: 'document_discount_rate', precision: 7, scale: 6, default: 0, transformer: numericTransformerNotNull })
  documentDiscountRate: number;

  /** The statutory service charge as stated (the 10 % propina legal in RD); `serviceCharge` is its result. */
  @Column('decimal', { name: 'service_charge_rate', precision: 7, scale: 6, default: 0, transformer: numericTransformerNotNull })
  serviceChargeRate: number;

  /**
   * How the tax rate was determined, in a market that has no national rate.
   *
   * The United States and Brazil levy sub-nationally: what a buyer pays is the sum of a state,
   * county, city and special-district rate at the delivery address, and a seller collects nothing
   * at all in a state it is not registered in. Until now the client sent a rate and nothing
   * checked it.
   *
   * Recorded per document because a return is filed per jurisdiction: without it, "which of these
   * sales was Dallas and which was Houston" is unanswerable, and `NO_NEXUS` — a sale correctly
   * untaxed — is indistinguishable from a sale somebody forgot to tax.
   *
   * Null in every market whose rate comes from a table.
   */
  @Column({ name: 'tax_determination', type: 'jsonb', nullable: true })
  taxDetermination: {
    outcome: string;
    rate: number;
    source: string;
    components?: { level: string; name: string; rate: number }[];
    reasonKey?: string;
  } | null;

  /**
   * Excise duty (ISC / IEPS / ICE) charged on the document.
   *
   * Part of `total` and, until now, stored nowhere — so the ledger entry could not name the
   * liability and the 607's `MontoISC` column had nothing to read.
   */
  @Column('decimal', {
    name: 'excise',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  excise: number;

  /** Face value of the document: subtotal − discount + tax + excise + service charge. */
  @Column('decimal', {
    precision: 18,
    scale: 2,
    transformer: numericTransformerNotNull,
    comment: 'Document total in transaction currency',
  })
  total: number;

  /** What the customer actually owes: `total` less anything they withhold at source. */
  @Column('decimal', {
    name: 'net_receivable',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  netReceivable: number;

  /** Outstanding part of `netReceivable`. */
  @Column('decimal', {
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
    comment: 'Remaining balance in transaction currency',
  })
  balance: number;

  /**
   * Total already credited against this invoice by credit notes.
   *
   * Without it, each partial credit note validated its quantities against the ORIGINAL line and
   * nothing stopped ten notes from crediting the full amount ten times.
   */
  @Column('decimal', {
    name: 'credited_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  creditedTotal: number;

  @Column({ type: 'enum', enum: InvoiceStatus, default: InvoiceStatus.DRAFT })
  status: InvoiceStatus;

  @Column({ type: 'enum', enum: InvoiceType, default: InvoiceType.INVOICE })
  type: InvoiceType;

  /** See `InvoiceConsideration`. A note follows the document it modifies. */
  @Column({ type: 'varchar', length: 16, default: 'ONEROUS' })
  consideration: InvoiceConsideration;

  @Column({
    name: 'payment_method',
    type: 'enum',
    enum: PaymentMethod,
    default: PaymentMethod.CASH,
  })
  paymentMethod: PaymentMethod;

  /**
   * Which of the company's payment methods (`payment_methods.code`) it was paid with — «ZELLE»,
   * «ACH» — where `payment_method` only says how it settles. Null on documents that named only the
   * kind, which is every document before country packs (QA C-06) and every Dominican one, whose
   * e-CF form of payment is the kind.
   */
  @Column({ name: 'payment_method_code', type: 'varchar', length: 20, nullable: true })
  paymentMethodCode?: string | null;

  @OneToMany(() => InvoiceLineItem, (line) => line.invoice, { cascade: true, eager: true })
  lineItems: InvoiceLineItem[];

  @Column({ type: 'text', nullable: true })
  notes?: string;

  /** What another system calls this invoice — its order number — when one created it (audit R-16). */
  @Column({ name: 'external_reference', type: 'varchar', length: 64, nullable: true })
  externalReference?: string | null;

  /** Set on a credit/debit note: the invoice it modifies. */
  @Column({ name: 'original_invoice_id', type: 'uuid', nullable: true })
  originalInvoiceId?: string | null;

  /**
   * `SET NULL`, not `RESTRICT`.
   *
   * Deleting an invoice must never delete the credit note that corrects it — between the two, the
   * correction is the record that matters more. And as `RESTRICT` it blocked tenant deletion.
   */
  @ManyToOne(() => Invoice, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'original_invoice_id' })
  originalInvoice?: Invoice | null;

  /** The journal entry this document posted. Null only while the document is a draft. */
  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId?: string | null;

  /**
   * The cost-of-sale entry, posted separately because it lives in the functional currency and has
   * no foreign-exchange exposure, unlike the revenue side.
   */
  @Column({ name: 'cost_journal_entry_id', type: 'uuid', nullable: true })
  costJournalEntryId?: string | null;

  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt?: Date | null;

  @Column({ name: 'void_reason', type: 'text', nullable: true })
  voidReason?: string | null;

  /**
   * Why this note modifies the document it names, in the product's own terms — a credit note's
   * reason and a debit note's alike (FAC-INV-05). Each market writes its authority's code for it
   * (`adjustmentCodeFor`); the core never stores one market's code, as it did while this was the
   * DGII's `CodigoModificacion` on every invoice of every market.
   */
  @Column({ name: 'adjustment_reason', type: 'varchar', length: 32, nullable: true })
  adjustmentReason?: AdjustmentReason | null;

  /**
   * How a VOID document came to be void (FAC-INV-05): voided as a commercial document, annulled and
   * declared to the authority, or reversed in full by a credit note. A fiscal return reads it — an
   * invoice reversed by a credit note is still a sale of its month; an annulled one is not.
   */
  @Column({ name: 'cancellation_mode', type: 'varchar', length: 16, nullable: true })
  cancellationMode?: CancellationMode | null;

  /**
   * The authority's reason code, where its catalogue has one (`fiscal_reason_codes`): the
   * Dominican 608 codes. Checked by the database against the tenant's country.
   */
  @Column({ name: 'cancellation_reason_code', type: 'varchar', length: 16, nullable: true })
  cancellationReasonCode?: string | null;

  /** The entries that reversed it when it was cancelled without a credit note. */
  @Column({ name: 'cancellation_journal_entry_id', type: 'uuid', nullable: true })
  cancellationJournalEntryId?: string | null;

  @Column({ name: 'cancellation_cost_journal_entry_id', type: 'uuid', nullable: true })
  cancellationCostJournalEntryId?: string | null;

  // Stated by every writer, never assumed (migration DocumentCurrencyWithoutDefault).
  @Column({ length: 3, name: 'currency_code' })
  currencyCode: string;

  @ManyToOne(() => Currency)
  @JoinColumn({ name: 'currency_code', referencedColumnName: 'code' })
  currency: Currency;

  @Column('decimal', {
    precision: 18,
    scale: 6,
    default: 1.0,
    name: 'exchange_rate',
    transformer: numericTransformerWithDefault,
    comment: 'Rate to convert from transaction currency to base currency',
  })
  exchangeRate: number;

  @Column('decimal', {
    precision: 18,
    scale: 2,
    name: 'total_in_base_currency',
    transformer: numericTransformerNotNull,
    comment: "Total amount converted to the organization's base currency",
  })
  totalInBaseCurrency: number;

  /** Cost of the goods that left inventory, in base currency — the other half of the margin. */
  @Column('decimal', {
    name: 'cost_of_sale',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  costOfSale: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn()
  version: number;

  /**
   * The transaction that took the document out of draft. Written only by the database
   * (`trg_invoices_snapshot_immutable`): once it commits, the amounts and lines of the document are
   * frozen there, whatever code path writes (IssuedInvoiceSnapshotImmutable1790131200000). Never
   * read or written by the application; mapped so the schema and the entities describe one table.
   */
  @Column({
    type: 'bigint',
    name: 'sealed_by_transaction',
    nullable: true,
    select: false,
    insert: false,
    update: false,
    comment:
      'Transaction that took the document out of draft (pg_current_xact_id). Written only by trg_invoices_snapshot_immutable; NULL on a draft and on documents issued before the guard existed.',
  })
  readonly sealedByTransaction?: string | null;

  /** Amount still creditable by a credit note, in transaction currency. */
  get creditableRemaining(): number {
    return roundToCurrency(this.total - this.creditedTotal, this.currencyCode);
  }
}

/** Nullable numeric helper kept beside the entity so callers can reuse the same rounding rule. */
export { numericTransformer };
