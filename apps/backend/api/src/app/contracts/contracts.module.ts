import { Global, Module } from '@nestjs/common';
import { ClosingBlockerRegistry } from './closing-blockers/closing-blocker.registry';
import { DataTransferRegistry } from './data-transfer/data-transfer.registry';
import { ApprovalSourceRegistry } from './approvals/approval-source.registry';
import { PurchaseFiscalRecordsRegistry } from './fiscal-records/purchase-fiscal-records.registry';
import { PayrollFiscalRecordsRegistry } from './fiscal-records/payroll-fiscal-records.registry';
import { IssuedFiscalNumbersRegistry } from './fiscal-records/issued-fiscal-numbers.registry';
import { CopilotToolRegistry } from './copilot/copilot-tools.contract';
import { InboundMailHandlerRegistry } from './inbound-mail/inbound-mail.contract';
import { CloseReadinessRegistry } from './closing/close-readiness.contract';
import { PeriodGateRegistry } from './closing/period-gate.contract';
import { CashPositionRegistry } from './treasury/cash-position.contract';
import { PaymentLikelihoodRegistry } from './ai/payment-likelihood.contract';
import { DuplicateSourceRegistry } from './data-quality/duplicate-sources.contract';
import { ReorderSuggestionRegistry } from './ai/reorder-suggestions.contract';
import { LedgerPostingRegistry } from './ledger-posting/ledger-posting.contract';
import { SearchSourceRegistry } from './search/search-source.contract';
import { BudgetControlRegistry } from './budget-control/budget-control.contract';
import { ReceivedDocumentVerifierRegistry } from './fiscal-records/received-document-verification.contract';
import { StockReservationRegistry } from './stock-reservations/stock-reservation.contract';
import { StockDocumentRegistry } from './stock-documents/stock-document.contract';
import { SelfIssuedPurchaseRegistry } from './fiscal-records/self-issued-purchase.contract';
import { SalesSourceRegistry } from './sales/sales-source.contract';
import { OwedRegistry } from './owed/owed.contract';
import { ReceivedDocumentAnswerRegistry } from './fiscal-records/received-document-answer.contract';
import { PaidSignupRegistry } from './registration/paid-signup.contract';

/**
 * Los contratos por los que dos módulos se hablan sin conocerse.
 *
 * ## Qué puede vivir aquí y qué no
 *
 * Solo interfaces, tokens de inyección y registros sin estado de negocio. Nada de entidades, nada
 * de repositorios, ninguna escritura. Esa es la línea que separa esto de `shared/`, que acabó
 * siendo `@Global` **y** dueño de tablas de cinco módulos distintos: un módulo global que además
 * escribe es el módulo con más poder del sistema y no aparece en ningún mapa de dominio.
 *
 * Es `@Global` porque su razón de existir es que el emisor no tenga que importar al receptor. Si
 * Contabilidad tuviera que importar `ContractsModule` y Compras también, no pasaría nada malo; se
 * evita el ruido, no un acoplamiento.
 */
@Global()
@Module({
  providers: [ClosingBlockerRegistry, DataTransferRegistry, ApprovalSourceRegistry, PurchaseFiscalRecordsRegistry, PayrollFiscalRecordsRegistry, IssuedFiscalNumbersRegistry, CopilotToolRegistry, CashPositionRegistry, PaymentLikelihoodRegistry, DuplicateSourceRegistry, ReorderSuggestionRegistry, InboundMailHandlerRegistry, CloseReadinessRegistry, LedgerPostingRegistry, PeriodGateRegistry, SearchSourceRegistry, BudgetControlRegistry, ReceivedDocumentVerifierRegistry, StockReservationRegistry, StockDocumentRegistry, SelfIssuedPurchaseRegistry, ReceivedDocumentAnswerRegistry, SalesSourceRegistry, OwedRegistry, PaidSignupRegistry],
  exports: [ClosingBlockerRegistry, DataTransferRegistry, ApprovalSourceRegistry, PurchaseFiscalRecordsRegistry, PayrollFiscalRecordsRegistry, IssuedFiscalNumbersRegistry, CopilotToolRegistry, CashPositionRegistry, PaymentLikelihoodRegistry, DuplicateSourceRegistry, ReorderSuggestionRegistry, InboundMailHandlerRegistry, CloseReadinessRegistry, LedgerPostingRegistry, PeriodGateRegistry, SearchSourceRegistry, BudgetControlRegistry, ReceivedDocumentVerifierRegistry, StockReservationRegistry, StockDocumentRegistry, SelfIssuedPurchaseRegistry, ReceivedDocumentAnswerRegistry, SalesSourceRegistry, OwedRegistry, PaidSignupRegistry],
})
export class ContractsModule {}
