import { Module } from '@nestjs/common';
import { FiscalDocumentEvent } from './entities/fiscal-document-event.entity';
import { SigningCertificate } from './entities/signing-certificate.entity';
import { FiscalDocumentRange } from './entities/fiscal-document-range.entity';
import { FiscalRegimeSettings } from './entities/fiscal-regime-settings.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { SigningKeyRotationService } from './services/signing-key-rotation.service';
import { SIGNING_DATA_KEYS } from './services/signing-data-keys';
import { AwsKmsSigningDataKeys } from './adapters/aws-kms-signing-data-keys.adapter';
import { CertificateVaultService } from './services/certificate-vault.service';
import { EcfSignerService } from './regimes/do/ecf-signer.service';
import { EcfXmlBuilderService } from './regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from './regimes/do/ecf-validator.service';
import { DgiiSchemaValidatorService } from './regimes/do/dgii-schema-validator.service';
import { SiiSchemaValidatorService } from './regimes/cl/sii-schema-validator.service';
import { SiiConfigService } from './regimes/cl/sii-config.service';
import { SiiTransportService } from './regimes/cl/sii-transport.service';
import { SiiAuthService } from './regimes/cl/sii-auth.service';
import { DgiiConfigService } from './regimes/do/dgii-config.service';
import { DgiiAuthService } from './regimes/do/dgii-auth.service';
import { DgiiTransportService } from './regimes/do/dgii-transport.service';
import { SigningReadinessService } from './services/signing-readiness.service';
import { OfflineSigningKitService } from './services/offline-signing-kit.service';
import { DgiiOfflineIssuingService } from './regimes/do/dgii-offline-issuing.service';
import { SigningCertificateService } from './services/signing-certificate.service';
import { DgiiEventXmlBuilder } from './regimes/do/dgii-event-xml.builder';
import { DgiiEventTransmission } from './regimes/do/dgii-event-transmission';
import { DgiiRangeVoidService } from './regimes/do/dgii-range-void.service';
import { DgiiReceivedAnswersService } from './regimes/do/dgii-received-answers.service';
import { DgiiReceptorService } from './regimes/do/dgii-receptor.service';
import { DgiiReceptorAuthService } from './regimes/do/dgii-receptor-auth.service';
import { DgiiReceptorController, ReceivedFiscalDocumentsController } from './regimes/do/dgii-receptor.controller';
import { ReceivedFiscalDocument } from './entities/received-fiscal-document.entity';
import { FiscalDocumentEventsService } from './services/fiscal-document-events.service';
import { UnusedNumbersService } from './services/unused-numbers.service';
import { ReceivedDocumentAnswersService } from './services/received-document-answers.service';
import { SharedModule } from '../shared/shared.module';
import { EinvoicingController } from './einvoicing.controller';
import { FiscalRangeService } from './services/fiscal-range.service';
import { FiscalRegimeSettingsService } from './services/fiscal-regime-settings.service';
import { XmlSignatureService } from './regimes/xml-signature.service';
import { RegimeTransportService } from './regimes/regime-transport.service';
import { FiscalRegimeRegistry } from './regimes/fiscal-regime.registry';
import { CfdiRegimeAdapter } from './regimes/mx/cfdi.adapter';
import { PacProvider } from './regimes/mx/pac.provider';
import { DianRegimeAdapter } from './regimes/co/dian.adapter';
import { SunatRegimeAdapter } from './regimes/pe/sunat.adapter';
import { SriRegimeAdapter } from './regimes/ec/sri.adapter';
import { SiiRegimeAdapter } from './regimes/cl/sii.adapter';
import { NfeRegimeAdapter } from './regimes/br/nfe.adapter';
import { IssuingApplication } from './regimes/issuing-application';
import { AfipRegimeAdapter } from './regimes/ar/afip.adapter';
import { DgiiRegimeAdapter } from './regimes/do/dgii.adapter';
import { FiscalSubmission } from './entities/fiscal-submission.entity';
import { TransmissionConfigService } from './services/transmission-config.service';
import { ProcessFiscalBinding } from './services/process-fiscal-binding';
import { AuthorityConductService } from './services/authority-conduct.service';
import { FiscalSubmissionService } from './services/fiscal-submission.service';
import { FiscalRejectionService } from './services/fiscal-rejection.service';
import { SelfIssuedPurchaseDocumentsService } from './services/self-issued-purchase-documents.service';
import { FiscalSubmissionRejection } from './entities/fiscal-submission-rejection.entity';
import { FiscalSubmissionAttempt } from './entities/fiscal-submission-attempt.entity';
import { FiscalSubmissionTransition } from './entities/fiscal-submission-transition.entity';
import { FiscalReusableNumber } from './entities/fiscal-reusable-number.entity';
import { FiscalSubmissionReconciler } from './services/fiscal-submission.reconciler';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';
import { FiscalContingency } from './entities/fiscal-contingency.entity';
import { FiscalContingencyService } from './services/fiscal-contingency.service';
import { ContingencyReplacementsService } from './services/contingency-replacements.service';
import { AuthorityStatusService } from './services/authority-status.service';
import { ReceivedDocumentVerificationService } from './services/received-document-verification.service';
import { FiscalContingencyController } from './fiscal-contingency.controller';
import { FiscalArchiveController } from './fiscal-archive.controller';
import { FiscalArchiveService } from './services/fiscal-archive.service';
import { FiscalCounterpartyDelivery } from './entities/fiscal-counterparty-delivery.entity';
import { FiscalAuthorityReachability } from './entities/fiscal-authority-reachability.entity';
import { DgiiDirectoryService } from './regimes/do/dgii-directory.service';
import { DgiiCounterpartyClient } from './regimes/do/dgii-counterparty-client';
import { DgiiCounterpartyDeliveryService } from './regimes/do/dgii-counterparty-delivery.service';
import { DgiiCounterpartyDeliveryReconciler } from './regimes/do/dgii-counterparty-delivery.reconciler';
import { DgiiDeclarationsReconciler } from './regimes/do/dgii-declarations.reconciler';
import { DgiiServiceStatusService } from './regimes/do/dgii-service-status.service';
import { SigningTrustStoreCheck } from './services/signing-trust-store.check';
import { DgiiCounterpartyDeliveryController } from './regimes/do/dgii-counterparty-delivery.controller';

/**
 * Electronic invoicing, for every market whose authority has a regime: the certificate vault, the
 * regime adapters (each building and sealing its authority's own document), one outbox that
 * transmits and reconciles them all, and the tenant-facing API.
 *
 * The Dominican e-CF is one of those regimes now (`regimes/do/`). It used to be the module's
 * subject, with a pipeline, a table and a reconciler of its own while six other regimes shared
 * another — two answers to «where does this document stand with its authority», depending on the
 * country.
 *
 * It also covers the two DGII messages that are part of the cycle without being comprobantes — the
 * commercial approval a buyer owes its suppliers, and the annulment of authorized numbers that will
 * never be used. Both had transport code and endpoints but no builder, no signature and no route.
 */
@Module({
  imports: [
    // `TenantCountryResolver`: which market's regime answers for this tenant.
    SharedModule,
    TenantDataModule.forFeature([
      FiscalDocumentEvent,
      SigningCertificate,
      Invoice,
      Organization,
      OrganizationSettings,
      FiscalDocumentRange,
      FiscalRegimeSettings,
      FiscalSubmission,
      ReceivedFiscalDocument,
      FiscalContingency,
      FiscalSubmissionRejection,
      FiscalSubmissionAttempt,
      FiscalSubmissionTransition,
      FiscalReusableNumber,
      FiscalCounterpartyDelivery,
      FiscalAuthorityReachability,
    ]),
  ],
  // FiscalRegimeSettingsController lives in EinvoicingAdminModule: it needs AuthModule (step-up),
  // and AuthModule reaches this module, so importing it here would close a cycle.
  controllers: [
    EinvoicingController,
    DgiiReceptorController,
    ReceivedFiscalDocumentsController,
    FiscalContingencyController,
    FiscalArchiveController,
    DgiiCounterpartyDeliveryController,
  ],
  providers: [
    CertificateVaultService,
    SigningKeyRotationService,
    { provide: SIGNING_DATA_KEYS, useClass: AwsKmsSigningDataKeys },
    EcfSignerService,
    EcfXmlBuilderService,
    EcfValidatorService,
    ProcessFiscalBinding,
    DgiiSchemaValidatorService,
    SiiSchemaValidatorService,
    SiiConfigService,
    SiiTransportService,
    SiiAuthService,
    DgiiConfigService,
    DgiiAuthService,
    DgiiTransportService,
    SigningReadinessService,
    OfflineSigningKitService,
    SigningCertificateService,
    DgiiEventXmlBuilder,
    // What the company declares about documents: numbers never used, and its answer to a received one.
    DgiiEventTransmission,
    DgiiRangeVoidService,
    DgiiReceivedAnswersService,
    DgiiReceptorService,
    DgiiReceptorAuthService,
    FiscalDocumentEventsService,
    UnusedNumbersService,
    // The regime backbone. `XmlSignatureService` and `RegimeTransportService` were written,
    // tested and left unregistered, which is why every market but the Dominican Republic still
    // resolved to the generic adapter: the code existed and the container had never heard of it.
    FiscalRangeService,
    FiscalRegimeSettingsService,
    XmlSignatureService,
    RegimeTransportService,
    // The release this process was built from, as a document names the application that issued it
    // (the NF-e's `verProc`).
    IssuingApplication,
    // The regimes themselves. Until they were registered here the container had never heard of
    // them: the builders were tested standalone and nothing could reach them at issuance, which is
    // exactly what H18 describes.
    PacProvider,
    DgiiOfflineIssuingService,
    DgiiRegimeAdapter,
    CfdiRegimeAdapter,
    DianRegimeAdapter,
    SunatRegimeAdapter,
    SriRegimeAdapter,
    SiiRegimeAdapter,
    NfeRegimeAdapter,
    AfipRegimeAdapter,
    FiscalRegimeRegistry,
    TransmissionConfigService,
    FiscalSubmissionService,
    AuthorityConductService,
    FiscalRejectionService,
    // The documents the company issues itself for a purchase (E41, E43, E47), for Purchasing (QA-01).
    SelfIssuedPurchaseDocumentsService,
    FiscalSubmissionReconciler,
    ReceivedDocumentVerificationService,
    ReceivedDocumentAnswersService,
    FiscalContingencyService,
    ContingencyReplacementsService,
    // The company's own copy of all of it (R-06).
    FiscalArchiveService,
    // The state of the exchange with the authority, in one reading (QA-18).
    AuthorityStatusService,
    // Step 3 of the emisor-receptor model: the filed e-CF goes to the buyer (audit 2026-12-12, N-01).
    DgiiDirectoryService,
    DgiiCounterpartyClient,
    DgiiCounterpartyDeliveryService,
    DgiiCounterpartyDeliveryReconciler,
    // The declarations an outage kept from the DGII, sent again until it takes them (R-18, QA-16).
    DgiiDeclarationsReconciler,
    // A production process does not start without the trust stores it signs against (N-05).
    SigningTrustStoreCheck,
    // The DGII's status portal, consulted before retrying where the deployment holds its key (L-11).
    DgiiServiceStatusService,
  ],
  exports: [
    SigningReadinessService,
    // What a till authorised to sign without the server is handed (R-05).
    OfflineSigningKitService,
    SigningCertificateService,
    EcfXmlBuilderService,
    EcfValidatorService,
    FiscalRangeService,
    XmlSignatureService,
    RegimeTransportService,
    FiscalRegimeRegistry,
    TransmissionConfigService,
    FiscalSubmissionService,
    AuthorityConductService,
    FiscalRejectionService,
    FiscalRegimeSettingsService,
    FiscalContingencyService,
    AuthorityStatusService,
    ReceivedDocumentVerificationService,
  ],
})
export class EinvoicingModule {}
