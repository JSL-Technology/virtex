import { PaymentTermsModule } from '../payment-terms/payment-terms.module';
import { ProcurementSettingsModule } from '../procurement/settings/procurement-settings.module';
import { TaxesModule } from '../taxes/taxes.module';
import { BillMailHandler } from './inbox/bill-mail.handler';
import { InventoryModule } from '../inventory/inventory.module';
import { AccountsPayableCopilotTools } from './accounts-payable.copilot-tools';
import { BillCaptureController } from './bill-capture.controller';
import { BillCaptureService } from './bill-capture.service';
import { VendorBillAttachment } from './entities/vendor-bill-attachment.entity';
// Bills read from a photo find their supplier by RNC, and ask the registry about an unknown one.
import { SuppliersModule } from '../suppliers/suppliers.module';
import { LocalizationProvisioningModule } from '../localization/localization-provisioning.module';

import { VendorBillsDataTransferProvider } from './vendor-bills-data-transfer.provider';
import { Module } from '@nestjs/common';
import { VendorPaymentsController } from './vendor-payments.controller';
import { SupplierStatementsController } from './supplier-statement.controller';
import { SupplierStatementService } from './supplier-statement.service';
import { VendorPaymentsService } from './vendor-payments.service';
import { AccountsPayableService } from './accounts-payable.service';
import { SelfIssuedBillsService } from './self-issued-bills.service';
import { VendorBillFiguresService } from './vendor-bill-figures.service';
import { AccountsPayableController } from './accounts-payable.controller';
import { VendorBill } from './entities/vendor-bill.entity';
import { VendorBillLine } from './entities/vendor-bill-line.entity';
import { VendorPayment } from './entities/vendor-payment.entity';
import { VendorDebitNote } from './entities/vendor-debit-note.entity';
import { PaymentBatch } from './entities/payment-batch.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { WorkflowsModule } from '../workflows/workflows.module';
import { ExchangeRate } from '../currencies/entities/exchange-rate.entity';
import { CurrenciesModule } from '../currencies/currencies.module';
import { VendorDebitNotesController } from './vendor-debit-notes.controller';
import { VendorDebitNotesService } from './vendor-debit-notes.service';
import { PeriodLockModule } from '../accounting/period-lock.module';
import { VendorBillApprovalHandler } from './vendor-bill-approval.handler';
import { VendorBillClosingBlockersProvider } from './vendor-bill-closing-blockers.provider';
import { PurchaseFiscalRecordsProvider } from './purchase-fiscal-records.provider';
// The ageing report ties itself to the payables control account in the general ledger.
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
// What is withheld from a supplier follows from who they are, resolved by the same service the
// sales side uses.
import { WithholdingModule } from '../localization/fiscal/withholding.module';
import { PayablesInboxProvider } from './inbox/payables-inbox.provider';
// Paying a supplier moves money: the payment routes demand step-up, whose guard lives in Auth.
import { AuthModule } from '../auth/auth.module';
import { UploadsModule } from '../common/uploads/uploads.module';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';
import { ReceivedBillsController } from './received-bills.controller';
import { ReceivedBillsService } from './received-bills.service';

@Module({
  imports: [
    // The domain's own settings (ARQ-03).
    ProcurementSettingsModule,
    PaymentTermsModule,
    // The tax engine every purchase is priced by (ARQ-05).
    TaxesModule,
    TenantDataModule.forFeature([
      VendorBill,
      VendorBillLine,
      VendorBillAttachment,
      VendorPayment,
      VendorDebitNote,
      PaymentBatch,
      ExchangeRate,
      Supplier,
    ]),
    // Bills, payments and debit notes post through contracts/ledger-posting (ARQ-02); the chart
    // module stays for the ageing's control-account balance.
    // For `GoodsReceiptPort` only: a bill's goods enter and leave stock in the bill's own
    // transaction (AP-05). They used to move after commit from an event handler, so a failed
    // handler left a posted entry with no stock behind it.
    InventoryModule,
    WorkflowsModule,
    CurrenciesModule,
    ChartOfAccountsModule,
    WithholdingModule,
    PeriodLockModule,
    AuthModule,
    SuppliersModule,
    LocalizationProvisioningModule,
    // Mailed supplier documents are judged as a `vendorBill` before they are read (`BillMailHandler`).
    UploadsModule,
  ],
  controllers: [BillCaptureController, ReceivedBillsController, AccountsPayableController, VendorDebitNotesController, VendorPaymentsController, SupplierStatementsController],
  providers: [AccountsPayableCopilotTools,
    BillCaptureService,
    // A supplier's e-CF the receptor accepted, read into a suggested bill.
    ReceivedBillsService,
    PayablesInboxProvider,
    // Supplier bills received at the company's address (inbound-mail) become drafts or wait for review.
    BillMailHandler,
    VendorBillsDataTransferProvider,
    AccountsPayableService,
    // Every figure of a bill, computed once for the bill, its correction and the form's preview.
    VendorBillFiguresService,
    // The documents the company issues itself for a purchase (E41, E43, E47): read out for electronic
    // invoicing, which issues them, through the contract both register with (QA-01).
    SelfIssuedBillsService,
    VendorDebitNotesService,
    VendorPaymentsService,
    SupplierStatementService,
    // Posts the bill when its approval is granted, inside the approving transaction.
    VendorBillApprovalHandler,
    // Responde al checklist de cierre de Contabilidad sin que Contabilidad conozca esta tabla.
    VendorBillClosingBlockersProvider,
    // Answers the DGII purchases returns (606, 609) without Compliance knowing these tables.
    PurchaseFiscalRecordsProvider,
  ],
})
export class AccountsPayableModule {}