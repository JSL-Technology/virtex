import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

type Ref = { id: string };

/** What happened to an asset's value after it was registered (audit 2026-11-07, FINB-16). */
export enum FixedAssetEventType {
  /** A later cost that is part of the asset (IAS 16.13), depreciated from the next month. */
  ADDITION = 'ADDITION',
  /** Written down to its recoverable amount (IAS 36.59). */
  IMPAIRMENT = 'IMPAIRMENT',
  /** Written back up, never above its carrying amount had it never been impaired (IAS 36.117). */
  IMPAIRMENT_REVERSAL = 'IMPAIRMENT_REVERSAL',
  /**
   * Carried at its fair value on the day, for an asset of a class under the revaluation model (IAS
   * 16.31): its depreciation and impairment eliminated against its cost (16.35(b)), the change of
   * value to its surplus and to the result (16.39-40).
   */
  REVALUATION = 'REVALUATION',
}

/** How an addition's cost entered the ledger: as an acquisition's does (FINB-15). */
export enum FixedAssetEventCapitalization {
  VENDOR_BILL = 'VENDOR_BILL',
  JOURNAL_ENTRY = 'JOURNAL_ENTRY',
  POSTED = 'POSTED',
}

// The constraints, word for word as migration 1789870000000 states them.

const EVENT_TYPES = `"type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION')`;

const EVENT_AMOUNTS = `"amount" >= 0 AND ("amount" > 0 OR "type" = 'REVALUATION') AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0) AND ("fair_value" IS NULL OR "fair_value" >= 0) AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND "life_after" > 0 AND "surplus_before" >= 0 AND "deficit_before" >= 0 AND length(btrim("reason")) > 0`;

/**
 * What each type carries: an addition its capitalization, and an entry only when the register
 * posted it; an impairment and its reversal their recoverable amount and their entry; a
 * revaluation its fair value, and an entry unless nothing moved. What the result took is balanced
 * against `counter_account_id`, present exactly when it took something.
 */
const EVENT_SHAPE = `("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL) AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED')) AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL)) AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL)) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL) WHEN 'REVALUATION' THEN ("journal_entry_id" IS NULL) = ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0) ELSE "journal_entry_id" IS NOT NULL END) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL) ELSE ("result_change" <> 0) = ("counter_account_id" IS NOT NULL) END) AND (("type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL')) = ("recoverable_amount" IS NOT NULL)) AND (("type" = 'REVALUATION') = ("fair_value" IS NOT NULL)) AND ("type" = 'REVALUATION' OR ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0 AND "valuer" IS NULL AND "valuer_independent" IS NULL)) AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0)) AND ("type" <> 'ADDITION' OR "life_after" = "life_before" + "life_extension_months") AND ("type" IN ('ADDITION', 'REVALUATION') OR "life_after" = "life_before")`;

/**
 * What the surplus and the result took: an addition neither; an impairment's loss, split between
 * them; a reversal's write-back, too; a revaluation's change of value — in one direction — with the
 * cost moved to the fair value and the depreciation and impairment eliminated against it (16.35(b)).
 */
const EVENT_ALLOCATION = `("surplus_change" = 0 OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'REVALUATION' OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'ADDITION' OR ("surplus_change" = 0 AND "result_change" = 0 AND "surplus_account_id" IS NULL)) AND ("type" <> 'IMPAIRMENT' OR ("surplus_change" <= 0 AND "result_change" <= 0 AND "surplus_change" + "result_change" = -"amount")) AND ("type" <> 'IMPAIRMENT_REVERSAL' OR ("surplus_change" >= 0 AND "result_change" >= 0 AND "surplus_change" + "result_change" = "amount")) AND ("type" <> 'REVALUATION' OR (abs("surplus_change" + "result_change") = "amount" AND "surplus_change" * "result_change" >= 0 AND "fair_value" = "cost_before" - "accumulated_before" - "impairment_before" + "surplus_change" + "result_change" AND "carrying_after" = "fair_value" AND "cost_change" = "fair_value" - "cost_before" AND "accumulated_eliminated" = "accumulated_before" AND "impairment_eliminated" = "impairment_before"))`;

/**
 * An event of an asset: a document of the register, with the entry it posted and the asset as it
 * stood before it. Never edited: the latest one is voided while nothing was charged after it.
 */
@Entity({ name: 'fixed_asset_events' })
@Index('IDX_fixed_asset_events_asset', ['organizationId', 'fixedAssetId', 'date'])
@Index('IDX_fixed_asset_events_source_entry', ['sourceEntryId'], { where: `"source_entry_id" IS NOT NULL` })
@Index('IDX_fixed_asset_events_vendor_bill', ['vendorBillId'], { where: `"vendor_bill_id" IS NOT NULL` })
@Index('IDX_fixed_asset_events_entry', ['journalEntryId'], { where: `"journal_entry_id" IS NOT NULL` })
@Index('IDX_fixed_asset_events_revaluations', ['organizationId', 'fixedAssetId', 'date'], { where: `"type" = 'REVALUATION' AND "voided_at" IS NULL` })
@Check('CHK_fixed_asset_events_type', EVENT_TYPES)
@Check('CHK_fixed_asset_events_amounts', EVENT_AMOUNTS)
@Check('CHK_fixed_asset_events_shape', EVENT_SHAPE)
@Check('CHK_fixed_asset_events_allocation', EVENT_ALLOCATION)
@Check(
  'CHK_fixed_asset_events_void',
  `("voided_at" IS NULL) = ("void_reason" IS NULL)
          AND ("voided_at" IS NOT NULL OR ("voided_by_user_id" IS NULL AND "void_journal_entry_id" IS NULL))`,
)
export class FixedAssetEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_fixed_asset_events_organization')
  organization?: TenantRef;

  @Column({ name: 'fixed_asset_id', type: 'uuid' })
  fixedAssetId: string;

  // History: the asset is not deleted from under its events.
  @ManyToOne('FixedAsset', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'fixed_asset_id', foreignKeyConstraintName: 'FK_fixed_asset_events_asset' })
  fixedAsset?: Ref;

  @Column({ type: 'varchar', length: 30 })
  type: FixedAssetEventType;

  /** The day it happened: in a month not yet charged. */
  @Column({ type: 'date' })
  date: string;

  /**
   * The addition's cost, the impairment loss, what the reversal wrote back, or by how much a
   * revaluation moved the carrying amount — up or down, as `surplusChange + resultChange` says.
   */
  @Column('decimal', { precision: 18, scale: 2, transformer: numericTransformerNotNull })
  amount: number;

  /** What an impairment or its reversal was measured against (IAS 36.18). */
  @Column('decimal', { name: 'recoverable_amount', precision: 18, scale: 2, nullable: true, transformer: numericTransformer })
  recoverableAmount: number | null;

  /** Months an addition extends the useful life by. */
  @Column({ name: 'life_extension_months', type: 'int', default: 0 })
  lifeExtensionMonths: number;

  /** The useful life it left the asset with: an addition's extended, a revaluation's as revised. */
  @Column({ name: 'life_after', type: 'int' })
  lifeAfter: number;

  // ── A revaluation (IAS 16.31-42) ────────────────────────────────────────────────────────────

  /** The fair value it was carried at on the day (IFRS 13). */
  @Column('decimal', { name: 'fair_value', precision: 18, scale: 2, nullable: true, transformer: numericTransformer })
  fairValue: number | null;

  /** What the cost moved by: to the fair value, from the gross amount it had. */
  @Column('decimal', { name: 'cost_change', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  costChange: number;

  /** The depreciation and the impairment eliminated against the cost (16.35(b)). */
  @Column('decimal', { name: 'accumulated_eliminated', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  accumulatedEliminated: number;

  @Column('decimal', { name: 'impairment_eliminated', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  impairmentEliminated: number;

  /** Who measured the fair value, and whether independent of the company (IAS 16.77(b)). */
  @Column({ type: 'varchar', length: 200, nullable: true })
  valuer: string | null;

  @Column({ name: 'valuer_independent', type: 'boolean', nullable: true })
  valuerIndependent: boolean | null;

  // ── What the surplus and the result took (every event but an addition) ──────────────────────

  /**
   * What the asset's revaluation surplus took — a credit positive: a revaluation's increase, the
   * part of a reversal that is not the result's; a debit negative: a decrease, an impairment, up to
   * the surplus the asset had (IAS 16.39-40, IAS 36.61, 36.120).
   */
  @Column('decimal', { name: 'surplus_change', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  surplusChange: number;

  /** What the result took — an income positive, a loss negative —, against `counterAccountId`. */
  @Column('decimal', { name: 'result_change', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  resultChange: number;

  /** The surplus account it moved: its class's. */
  @Column({ name: 'surplus_account_id', type: 'uuid', nullable: true })
  surplusAccountId: string | null;

  @ManyToOne('Account', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'surplus_account_id', foreignKeyConstraintName: 'FK_fixed_asset_events_surplus_account' })
  surplusAccount?: Ref | null;

  /** What an addition adds to the tax book's basis. */
  @Column('decimal', { name: 'tax_basis_increase', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  taxBasisIncrease: number;

  /**
   * The register's account it moves: the asset account for an addition and a revaluation, the
   * impairment one for an impairment and its reversal.
   */
  @Column({ name: 'account_id', type: 'uuid' })
  accountId: string;

  @ManyToOne('Account', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'account_id', foreignKeyConstraintName: 'FK_fixed_asset_events_account' })
  account?: Ref;

  @Column({ name: 'capitalization_method', type: 'varchar', length: 20, nullable: true })
  capitalizationMethod: FixedAssetEventCapitalization | null;

  @Column({ name: 'vendor_bill_id', type: 'uuid', nullable: true })
  vendorBillId: string | null;

  @ManyToOne('VendorBill', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'vendor_bill_id', foreignKeyConstraintName: 'FK_fixed_asset_events_vendor_bill' })
  vendorBill?: Ref | null;

  /** The entry already in the books an addition came in by. */
  @Column({ name: 'source_entry_id', type: 'uuid', nullable: true })
  sourceEntryId: string | null;

  @ManyToOne('JournalEntry', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'source_entry_id', foreignKeyConstraintName: 'FK_fixed_asset_events_source_entry' })
  sourceEntry?: Ref | null;

  /** What the entry this posts is balanced against: an addition's offset; the result's loss or income. */
  @Column({ name: 'counter_account_id', type: 'uuid', nullable: true })
  counterAccountId: string | null;

  @ManyToOne('Account', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'counter_account_id', foreignKeyConstraintName: 'FK_fixed_asset_events_counter_account' })
  counterAccount?: Ref | null;

  /** The entry the register posted for it. */
  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId: string | null;

  @ManyToOne('JournalEntry', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'journal_entry_id', foreignKeyConstraintName: 'FK_fixed_asset_events_entry' })
  journalEntry?: Ref | null;

  // The asset as it stood before the event: what a void puts back, and the record of it.
  @Column('decimal', { name: 'cost_before', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  costBefore: number;

  @Column('decimal', { name: 'accumulated_before', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  accumulatedBefore: number;

  @Column('decimal', { name: 'impairment_before', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  impairmentBefore: number;

  @Column('decimal', { name: 'residual_before', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  residualBefore: number;

  @Column('decimal', { name: 'residual_after', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  residualAfter: number;

  @Column({ name: 'life_before', type: 'int' })
  lifeBefore: number;

  @Column('decimal', { name: 'surplus_before', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  surplusBefore: number;

  @Column('decimal', { name: 'deficit_before', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  deficitBefore: number;

  /** The date the asset's carrying amount was measured from before: its previous revaluation's. */
  @Column({ name: 'revalued_on_before', type: 'date', nullable: true })
  revaluedOnBefore: string | null;

  @Column('decimal', { name: 'carrying_after', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  carryingAfter: number;

  @Column({ type: 'text' })
  reason: string;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt: Date | null;

  @Column({ name: 'voided_by_user_id', type: 'uuid', nullable: true })
  voidedByUserId: string | null;

  @Column({ name: 'void_reason', type: 'text', nullable: true })
  voidReason: string | null;

  @Column({ name: 'void_journal_entry_id', type: 'uuid', nullable: true })
  voidJournalEntryId: string | null;

  @ManyToOne('JournalEntry', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'void_journal_entry_id', foreignKeyConstraintName: 'FK_fixed_asset_events_void_entry' })
  voidJournalEntry?: Ref | null;
}
