import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A company can be deleted whatever it holds (F-32).
 *
 * ## What was wrong
 *
 * Deleting a company that had posted one inventory adjustment failed:
 *
 *     DELETE FROM organizations WHERE id = $1
 *     update or delete on table "products" violates foreign key constraint
 *     "FK_inventory_adjustment_lines_product" on table "inventory_adjustment_lines"
 *
 * The delete cascades from `organizations` down every path at once, and PostgreSQL runs each
 * cascade as a statement of its own, in an order that is not ours to choose: products were removed
 * before the adjustments whose lines name them, and the immediate check on that reference failed.
 * Offboarding a customer and honouring an erasure request — the paths that delete a company — ended
 * in a foreign-key error. `TenantErasureCompleteness1789008100000` and
 * `ProtectReferencedMasterData1789007600000` had settled this for the references of their time;
 * the 94 below were added after them, as plain NO ACTION or RESTRICT, and nothing checked that a
 * new one followed the rule. The suites did not see it either: `inventory-posting.spec.ts` never
 * deleted the companies it created (F-31), so the delete that fails was never run.
 *
 * ## What changes
 *
 * Every reference between two tables that are erased with their company — reached from
 * `organizations` by ON DELETE CASCADE, directly or through a parent — that was checked at once
 * becomes NO ACTION DEFERRABLE INITIALLY DEFERRED, as those two migrations did. The check runs at
 * COMMIT, after every cascade has finished: the company's own delete finds nothing dangling, and a
 * product, a branch, an account or a payment term deleted on its own while a document names it is
 * still refused, by the database, at commit. The services that translate that refusal into their
 * own message (`BranchesService.remove`, `PaymentTermsService.remove`) delete in a transaction of
 * their own, so the refusal reaches them; the exception filter turns any other into a 409.
 *
 * A reference of a table to itself that is plain NO ACTION is not listed: both rows go in the same
 * cascade statement, and its check at the end of that statement finds neither.
 *
 * Constraint names are kept, and the entities declare the same (`deferrable: 'INITIALLY DEFERRED'`),
 * so `check:schema-drift` sees no difference. `tenant-deletion.spec.ts` proves the list complete
 * («a company's delete does not depend on the order PostgreSQL cascades in»), and deletes a company
 * that has posted an inventory adjustment.
 *
 * ## Deployment and recovery
 *
 * A NO ACTION reference only changes when it is checked (`ALTER CONSTRAINT`, no scan, no rewrite).
 * A RESTRICT one is dropped and added again as NO ACTION in the same transaction, which validates it
 * against the table's rows: they satisfied it a moment before, so it cannot fail, and the table is
 * locked only for that scan. `down` puts back each reference as it was.
 */
const ORDER_DEPENDENT: ReadonlyArray<{
  table: string;
  name: string;
  column: string;
  references: string;
  previous: 'NO ACTION' | 'RESTRICT';
}> = [
  {
    table: 'approval_requests',
    name: 'FK_approval_requests_instance',
    column: 'instance_id',
    references: 'workflow_instances',
    previous: 'NO ACTION',
  },
  {
    table: 'bank_accounts',
    name: 'FK_bank_accounts_bank',
    column: 'bank_id',
    references: 'banks',
    previous: 'RESTRICT',
  },
  {
    table: 'customer_payments',
    name: 'FK_customer_payments_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'customers',
    name: 'FK_customers_payment_term',
    column: 'payment_term_id',
    references: 'payment_terms',
    previous: 'RESTRICT',
  },
  {
    table: 'datasheet_permissions',
    name: 'FK_07d8790bfd3b40929ea6be9dfba',
    column: 'roleId',
    references: 'roles',
    previous: 'NO ACTION',
  },
  {
    table: 'fiscal_counterparty_deliveries',
    name: 'FK_fiscal_counterparty_deliveries_event',
    column: 'event_id',
    references: 'fiscal_document_events',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_counterparty_deliveries',
    name: 'FK_fiscal_counterparty_deliveries_submission',
    column: 'submission_id',
    references: 'fiscal_submissions',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_document_events',
    name: 'FK_fiscal_document_events_received_document',
    column: 'received_document_id',
    references: 'received_fiscal_documents',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submission_rejections',
    name: 'FK_fiscal_submission_rejections_invoice',
    column: 'invoice_id',
    references: 'invoices',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submission_rejections',
    name: 'FK_fiscal_submission_rejections_pos_sale',
    column: 'pos_sale_id',
    references: 'pos_sales',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submission_rejections',
    name: 'FK_fiscal_submission_rejections_pos_sale_return',
    column: 'pos_sale_return_id',
    references: 'pos_sale_returns',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submission_rejections',
    name: 'FK_fiscal_submission_rejections_submission',
    column: 'submission_id',
    references: 'fiscal_submissions',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submission_rejections',
    name: 'FK_fiscal_submission_rejections_vendor_bill',
    column: 'vendor_bill_id',
    references: 'vendor_bills',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submissions',
    name: 'FK_fiscal_submissions_contingency',
    column: 'contingency_id',
    references: 'fiscal_contingencies',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submissions',
    name: 'FK_fiscal_submissions_invoice',
    column: 'invoice_id',
    references: 'invoices',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submissions',
    name: 'FK_fiscal_submissions_pos_sale',
    column: 'pos_sale_id',
    references: 'pos_sales',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submissions',
    name: 'FK_fiscal_submissions_pos_sale_return',
    column: 'pos_sale_return_id',
    references: 'pos_sale_returns',
    previous: 'RESTRICT',
  },
  {
    table: 'fiscal_submissions',
    name: 'FK_fiscal_submissions_vendor_bill',
    column: 'vendor_bill_id',
    references: 'vendor_bills',
    previous: 'RESTRICT',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_accumulated_account',
    column: 'accumulated_depreciation_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_asset_account',
    column: 'asset_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_capitalization_entry',
    column: 'capitalization_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_capitalization_offset_account',
    column: 'capitalization_offset_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_category',
    column: 'category_id',
    references: 'fixed_asset_categories',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_disposal_entry',
    column: 'disposal_journal_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_expense_account',
    column: 'depreciation_expense_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_impairment_account',
    column: 'impairment_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset',
    name: 'FK_fixed_asset_vendor_bill',
    column: 'vendor_bill_id',
    references: 'vendor_bills',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_book_charges',
    name: 'FK_fixed_asset_book_charges_book',
    column: 'book_id',
    references: 'fixed_asset_books',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_book_charges',
    name: 'FK_fixed_asset_book_charges_run',
    column: 'run_id',
    references: 'fixed_asset_depreciation_runs',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_accumulated_account',
    column: 'accumulated_depreciation_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_asset_account',
    column: 'asset_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_expense_account',
    column: 'depreciation_expense_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_gain_account',
    column: 'gain_on_disposal_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_impairment_account',
    column: 'impairment_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_loss_account',
    column: 'loss_on_disposal_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_categories',
    name: 'FK_fixed_asset_categories_surplus_account',
    column: 'revaluation_surplus_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_depreciation_runs',
    name: 'FK_fixed_asset_depreciation_runs_asset',
    column: 'fixed_asset_id',
    references: 'fixed_asset',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_depreciations',
    name: 'FK_fixed_asset_depreciations_asset',
    column: 'fixed_asset_id',
    references: 'fixed_asset',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_depreciations',
    name: 'FK_fixed_asset_depreciations_entry',
    column: 'journal_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_depreciations',
    name: 'FK_fixed_asset_depreciations_run',
    column: 'run_id',
    references: 'fixed_asset_depreciation_runs',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_account',
    column: 'account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_asset',
    column: 'fixed_asset_id',
    references: 'fixed_asset',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_cash_account',
    column: 'cash_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_counter_account',
    column: 'counter_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_entry',
    column: 'journal_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_from_branch',
    column: 'from_branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_source_entry',
    column: 'source_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_surplus_account',
    column: 'surplus_account_id',
    references: 'accounts',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_to_branch',
    column: 'to_branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_vendor_bill',
    column: 'vendor_bill_id',
    references: 'vendor_bills',
    previous: 'NO ACTION',
  },
  {
    table: 'fixed_asset_events',
    name: 'FK_fixed_asset_events_void_entry',
    column: 'void_journal_entry_id',
    references: 'journal_entries',
    previous: 'NO ACTION',
  },
  {
    table: 'inventory_adjustment_lines',
    name: 'FK_inventory_adjustment_lines_product',
    column: 'product_id',
    references: 'products',
    previous: 'NO ACTION',
  },
  {
    table: 'inventory_adjustments',
    name: 'FK_inventory_adjustments_warehouse',
    column: 'warehouse_id',
    references: 'warehouses',
    previous: 'NO ACTION',
  },
  {
    table: 'invoices',
    name: 'FK_invoices_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'invoices',
    name: 'FK_invoices_payment_term',
    column: 'payment_term_id',
    references: 'payment_terms',
    previous: 'RESTRICT',
  },
  {
    table: 'landed_cost_allocations',
    name: 'FK_landed_cost_allocations_landed_cost',
    column: 'landed_cost_id',
    references: 'landed_costs',
    previous: 'RESTRICT',
  },
  {
    table: 'payment_batches',
    name: 'FK_payment_batches_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_offline_numbers',
    name: 'FK_pos_offline_numbers_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_offline_numbers',
    name: 'FK_pos_offline_numbers_device',
    column: 'device_id',
    references: 'pos_signing_devices',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_offline_numbers',
    name: 'FK_pos_offline_numbers_sale',
    column: 'pos_sale_id',
    references: 'pos_sales',
    previous: 'RESTRICT',
  },
  {
    table: 'pos_sale_returns',
    name: 'FK_pos_sale_returns_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_sale_returns',
    name: 'FK_pos_sale_returns_sale',
    column: 'pos_sale_id',
    references: 'pos_sales',
    previous: 'RESTRICT',
  },
  {
    table: 'pos_sale_returns',
    name: 'FK_pos_sale_returns_shift',
    column: 'shift_id',
    references: 'pos_shifts',
    previous: 'RESTRICT',
  },
  {
    table: 'pos_sales',
    name: 'FK_pos_sales_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_sales',
    name: 'FK_pos_sales_offline_lease',
    column: 'offline_lease_id',
    references: 'pos_signing_leases',
    previous: 'RESTRICT',
  },
  {
    table: 'pos_shifts',
    name: 'FK_pos_shifts_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'pos_signing_devices',
    name: 'FK_pos_signing_devices_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'products',
    name: 'FK_products_excise_tax',
    column: 'excise_tax_id',
    references: 'taxes',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_agreement_lines',
    name: 'FK_purchase_agreement_lines_product',
    column: 'product_id',
    references: 'products',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_agreements',
    name: 'FK_purchase_agreements_supplier',
    column: 'supplier_id',
    references: 'suppliers',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_order_lines',
    name: 'FK_purchase_order_lines_agreement_line',
    column: 'agreement_line_id',
    references: 'purchase_agreement_lines',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_order_receipts',
    name: 'FK_purchase_order_receipts_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'purchase_orders',
    name: 'FK_purchase_orders_agreement',
    column: 'agreement_id',
    references: 'purchase_agreements',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_orders',
    name: 'FK_purchase_orders_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'purchase_orders',
    name: 'FK_purchase_orders_rfq',
    column: 'rfq_id',
    references: 'purchase_rfqs',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_orders',
    name: 'FK_purchase_orders_supplier_quote',
    column: 'supplier_quote_id',
    references: 'supplier_quotes',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_rfq_lines',
    name: 'FK_purchase_rfq_lines_product',
    column: 'product_id',
    references: 'products',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_rfq_suppliers',
    name: 'FK_purchase_rfq_suppliers_supplier',
    column: 'supplier_id',
    references: 'suppliers',
    previous: 'RESTRICT',
  },
  {
    table: 'purchase_rfqs',
    name: 'FK_purchase_rfqs_requisition',
    column: 'requisition_id',
    references: 'purchase_requisitions',
    previous: 'RESTRICT',
  },
  {
    table: 'quotes',
    name: 'FK_quotes_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'stock_levels',
    name: 'FK_stock_levels_warehouse',
    column: 'warehouse_id',
    references: 'warehouses',
    previous: 'NO ACTION',
  },
  {
    table: 'stock_movements',
    name: 'FK_stock_movements_warehouse',
    column: 'warehouse_id',
    references: 'warehouses',
    previous: 'NO ACTION',
  },
  {
    table: 'stock_transfer_lines',
    name: 'FK_stock_transfer_lines_product',
    column: 'product_id',
    references: 'products',
    previous: 'NO ACTION',
  },
  {
    table: 'stock_transfers',
    name: 'FK_stock_transfers_from_warehouse',
    column: 'from_warehouse_id',
    references: 'warehouses',
    previous: 'NO ACTION',
  },
  {
    table: 'stock_transfers',
    name: 'FK_stock_transfers_to_warehouse',
    column: 'to_warehouse_id',
    references: 'warehouses',
    previous: 'NO ACTION',
  },
  {
    table: 'supplier_quotes',
    name: 'FK_supplier_quotes_supplier',
    column: 'supplier_id',
    references: 'suppliers',
    previous: 'RESTRICT',
  },
  {
    table: 'suppliers',
    name: 'FK_suppliers_payment_term',
    column: 'payment_term_id',
    references: 'payment_terms',
    previous: 'RESTRICT',
  },
  {
    table: 'vendor_bills',
    name: 'FK_vendor_bills_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'vendor_bills',
    name: 'FK_vendor_bills_payment_term',
    column: 'payment_term_id',
    references: 'payment_terms',
    previous: 'RESTRICT',
  },
  {
    table: 'vendor_debit_note',
    name: 'FK_vendor_debit_note_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'vendor_debit_note',
    name: 'FK_vendor_debit_note_vendor_bill',
    column: 'vendor_bill_id',
    references: 'vendor_bills',
    previous: 'NO ACTION',
  },
  {
    table: 'warehouses',
    name: 'FK_warehouses_branch',
    column: 'branch_id',
    references: 'branches',
    previous: 'NO ACTION',
  },
  {
    table: 'workflow_instances',
    name: 'FK_workflow_instances_definition',
    column: 'definition_id',
    references: 'workflow_definitions',
    previous: 'RESTRICT',
  },
];

export class TenantErasureOrderIndependent1790203720000 implements MigrationInterface {
  name = 'TenantErasureOrderIndependent1790203720000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const ref of ORDER_DEPENDENT) {
      if (ref.previous === 'NO ACTION') {
        await queryRunner.query(
          `ALTER TABLE "${ref.table}" ALTER CONSTRAINT "${ref.name}" DEFERRABLE INITIALLY DEFERRED`,
        );
      } else {
        await queryRunner.query(
          `ALTER TABLE "${ref.table}" DROP CONSTRAINT "${ref.name}",
             ADD CONSTRAINT "${ref.name}" FOREIGN KEY ("${ref.column}") REFERENCES "${ref.references}"("id")
             ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED`,
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const ref of [...ORDER_DEPENDENT].reverse()) {
      if (ref.previous === 'NO ACTION') {
        await queryRunner.query(
          `ALTER TABLE "${ref.table}" ALTER CONSTRAINT "${ref.name}" NOT DEFERRABLE`,
        );
      } else {
        await queryRunner.query(
          `ALTER TABLE "${ref.table}" DROP CONSTRAINT "${ref.name}",
             ADD CONSTRAINT "${ref.name}" FOREIGN KEY ("${ref.column}") REFERENCES "${ref.references}"("id")
             ON DELETE RESTRICT ON UPDATE NO ACTION`,
        );
      }
    }
  }
}
