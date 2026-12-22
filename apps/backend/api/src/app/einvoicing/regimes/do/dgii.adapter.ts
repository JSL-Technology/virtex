import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DgiiServiceStatusService } from './dgii-service-status.service';
import { EntityManager } from 'typeorm';
import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { adjustmentCodeFor, citedAuthorityMessages } from '../../../markets';
import { Invoice, InvoiceType, PaymentMethod } from '../../../invoices/entities/invoice.entity';
import { BuyerIdentity, dgiiBuyerIdentification, dgiiCountryName } from './dgii-buyer';
import { InvoiceLineItem, TaxTreatment } from '../../../invoices/entities/invoice-line-item.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { DgiiAuthService } from './dgii-auth.service';
import { DgiiConfigService, fiscalEnvironmentOf } from './dgii-config.service';
import { DgiiRangeVoidService } from './dgii-range-void.service';
import { DgiiReceivedAnswersService } from './dgii-received-answers.service';
import { DgiiCredentialsRefusedError, dgiiMessageCodes, isDuplicateSubmission } from './dgii-error-message';
import { CONSUMO_SUMMARY_NOT_FOUND, DgiiTransportService, ECF_VALIDITY_NOT_OFFERED } from './dgii-transport.service';
import { DgiiTransportError, deliveryOf } from './dgii-delivery';
import { DgiiSession, DgiiSessionRefusedError } from './dgii-session';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { EcfSignerService } from './ecf-signer.service';
import { EcfValidationError, EcfValidatorService } from './ecf-validator.service';
import {
  EcfBuildContext,
  EcfBuildError,
  EcfDeclaredAmounts,
  EcfFormaPago,
  EcfItemInput,
  EcfXmlBuilderService,
} from './ecf-xml-builder.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { ecfSchemaName, isEcfType } from './dgii-xsd';
import {
  declaredIncomeType,
  municipalityCode,
  paymentFormCode,
  provinceCode,
  unitOfMeasureCode,
} from './dgii-catalogues';
import { statutoryTaxRatesOn } from '../../../localization/contracts/statutory-tax-rates.contract';
import { dayFirstTimestamp, organizationTimeZone } from '../../../shared/fiscal-clock';
import { certificateExpiredError } from '../../services/certificate-inspector';
import { organizationTimeZoneOf } from '../../../organizations/contracts/fiscal-today.contract';
import { BadRequestError } from '../../../i18n/localized.exception';
import { roundAmount, toCents } from '../../../common/money';
import {
  AuthorityServiceNotOfferedError,
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  ReceivedDocumentQuery,
  ReceivedDocumentVerdict,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
  StoredSeal,
} from '../fiscal-regime.types';
import { dgiiVerdict } from './dgii-estado';
import { organizationBaseCurrency } from '../../../organizations/contracts/base-currency.contract';

/**
 * Dominican Republic — DGII e-CF.
 *
 * ## Why this adapter exists
 *
 * The Dominican regime predates the `FiscalRegimeAdapter` interface and ran on a pipeline of its
 * own: its own table (`ecf_submissions`), its own orchestrator (`EcfSubmissionService`), its own
 * reconciler, its own statuses. Six other regimes then grew against the interface, so the product
 * had two pipelines doing the same four things — build, seal, transmit, reconcile — and every
 * question about "where does a document stand with its authority" had two answers depending on the
 * country. One of them, the Dominican one, is the one that works, which is why the interface was
 * kept away from it for as long as the six were unproven.
 *
 * They are proven now, so the DGII regime becomes an adapter like the others. The parts that were
 * genuinely Dominican — the XML in the DGII's schema, the XMLDSig profile, the reception and status
 * services, the código de seguridad, the QR of the representación impresa — are all still here, in
 * this file and the services it calls. What is gone is the second pipeline around them.
 *
 * ## What the DGII does that the interface had to learn
 *
 * - **A third verdict.** «Aceptado Condicional» is neither acceptance nor rejection: the document
 *   stands and carries observations the taxpayer must read.
 * - **Contingency.** A sale does not wait for the DGII to come back up. The comprobante is issued,
 *   the number is spent, and the document is owed — retried, never silently dropped.
 * - **Asking before resending.** After a dropped connection the DGII may already hold the
 *   comprobante. From the second attempt on, this asks (`queryTrackIds`) and adopts what it finds,
 *   because transmitting twice is how one sale ends with two fiscal documents.
 */
@Injectable()
export class DgiiRegimeAdapter implements FiscalRegimeAdapter {
  readonly countryCode = 'DO';
  readonly regime = 'DGII e-CF';

  private readonly logger = new Logger(DgiiRegimeAdapter.name);

  constructor(
    private readonly vault: CertificateVaultService,
    private readonly signer: EcfSignerService,
    private readonly builder: EcfXmlBuilderService,
    private readonly validator: EcfValidatorService,
    private readonly auth: DgiiAuthService,
    private readonly transport: DgiiTransportService,
    private readonly dgiiConfig: DgiiConfigService,
    /**
     * What the DGII receives ABOUT documents: the annulment of authorised numbers, and the
     * company's verdict on a comprobante a supplier issued to it. The door reaches both through this
     * adapter, so it names no Dominican service of its own.
     */
    readonly rangeVoids: DgiiRangeVoidService,
    readonly receivedAnswers: DgiiReceivedAnswersService,
    private readonly schema: DgiiSchemaValidatorService,
    /** The DGII's status portal, where the deployment holds its API key (L-11). */
    @Optional() private readonly serviceStatus?: DgiiServiceStatusService,
  ) {}

  /** It asks the DGII what it holds before resending what may be there (audit 2026-12-13, H-02). */
  readonly reconcilesBeforeResend = true;

  /** The DGII's TrackId is a GUID. */
  isAuthorityHandle(handle: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(handle);
  }

  /**
   * The longest a transmission can take: the handshake (seed, validation and, at worst, the wait for
   * another instance's handshake), the lookup, the send and the lookup after a «duplicate».
   */
  maxExchangeMs(): number {
    return this.dgiiConfig.httpTimeoutMs * 5 + DgiiAuthService.HANDSHAKE_LOCK_MS;
  }

  /** Where this process actually sends the company's documents (audit 2026-12-13, T-02). */
  async effectiveEnvironment(organizationId: string): Promise<string> {
    return fiscalEnvironmentOf(await this.dgiiConfig.environmentFor(organizationId));
  }

  /** What the DGII's status portal says of the tenant's environment; unknown without a key. */
  async authorityAvailable(organizationId: string): Promise<boolean | null> {
    return this.serviceStatus ? this.serviceStatus.available(organizationId) : null;
  }

  /**
   * The comprobante in the DGII's schema, checked against its rules AND against the XSD itself
   * before a signature is spent on a document reception would refuse.
   */
  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const organization = await this.organizationOf(context);
    const ctx = await this.buildContext(context, organization);
    if (!isEcfType(ctx.tipoECF)) {
      throw new EcfValidationError([
        { field: 'TipoeCF', messageKey: 'einvoicing.do.document_type_has_no_dgii_schema', params: { type: ctx.tipoECF } },
      ]);
    }

    let payload: string;
    try {
      const declared = this.builder.declaredAmounts(ctx);
      // The ITBIS rates are the ones in force on the document's own date (SP-03).
      const [day, month, year] = ctx.fechaEmision.split('-');
      const rates = (await statutoryTaxRatesOn(context.manager, 'DO', `${year}-${month}-${day}`)) ?? [];
      this.validator.assertValid(ctx, declared, rates);
      assertDeclaresTheSale(declared, context.invoice);
      payload = this.builder.build(ctx);
    } catch (error) {
      // A document the builder cannot express is refused the same way as a rule failure: as a named
      // issue the tenant can read and correct.
      if (error instanceof EcfBuildError) {
        throw new EcfValidationError([{ field: error.field, messageKey: error.messageKey, params: error.params }]);
      }
      throw error;
    }
    // The schema is the authority on what reception accepts (audit 2026-12-10, C-01).
    await this.schema.assertValidUnsigned(payload, ecfSchemaName(ctx.tipoECF), 'ECF');

    return {
      payload,
      contentType: 'application/xml',
      // Derived from the signature, so it is only knowable once the document is sealed.
      documentKey: null,
    };
  }

  /**
   * The e-CF the outbox will build, built now, inside the transaction that numbers it (QA-05).
   *
   * `build` reads only the document, its lines, its buyer, the issuer and the ITBIS rates of the
   * document's date — all of it settled at issuance — so a document refused here would be refused
   * at every attempt to send it. Issued anyway, its e-NCF was spent on a comprobante the DGII
   * would never receive: QA found six, none of which could be corrected or annulled.
   */
  async assertIssuable(context: FiscalRegimeContext): Promise<void> {
    await this.build(context);
  }

  /** The tenant's active DGII certificate, decrypted for the length of one signature. */
  async loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate> {
    const stored = await context.manager.findOne(SigningCertificate, {
      where: {
        organizationId: context.organizationId,
        regime: certificateRegimeFor(this.countryCode),
        isActive: true,
      },
      order: { createdAt: 'DESC' },
    });
    if (!stored) throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.do.certificate');
    if (stored.notAfter && stored.notAfter.getTime() < Date.now()) {
      // Dated in the company's calendar, read only on this path: a valid certificate costs no query.
      const timeZone = await organizationTimeZoneOf(context.manager, context.organizationId);
      throw certificateExpiredError(stored.notAfter, { country: this.countryCode, timeZone });
    }
    return this.vault.load(stored);
  }

  /**
   * XMLDSig over the whole comprobante, then the código de seguridad and the QR of the
   * representación impresa.
   *
   * The QR's parameters are read back out of the SIGNED document rather than recomputed: what the
   * DGII's portal resolves has to be what was transmitted, down to the total and the signing
   * timestamp, and a second computation is a second chance to disagree with the first.
   */
  async seal(
    document: SealedFiscalDocument,
    certificate: LoadedCertificate,
    context: FiscalRegimeContext,
  ): Promise<SealedFiscalDocument> {
    const payload = this.signer.sign(document.payload, certificate, 'ECF');
    const securityCode = this.signer.securityCode(payload);
    return {
      ...document,
      payload,
      documentKey: securityCode,
      verificationUrl: await this.timbreUrl(context.organizationId, payload, securityCode),
      signedAt: tagOf(payload, 'FechaHoraFirma'),
    };
  }

  /** The refused credentials were fixed at the DGII: the refusal it remembers is forgotten (F-02). */
  async credentialsFixed(organizationId: string): Promise<void> {
    await this.auth.forgetRefusal(organizationId);
  }

  /**
   * The e-CF as it was signed on an earlier attempt (audit 2026-12-13, F-10). The signed XML IS the
   * comprobante: its código de seguridad and `FechaHoraFirma` were printed for the buyer when it
   * was signed, so a retry — after a contingency above all (Decreto 587-24, art. 40.1) — transmits
   * that document, not a new signature of it. The outbox calls this only for a payload it recorded
   * as sealed (`sealed_at`), together with the security code and signing time sealing returned.
   */
  restoreSealed(stored: StoredSeal): SealedFiscalDocument {
    return {
      payload: stored.payload,
      contentType: 'application/xml',
      documentKey: stored.documentKey,
      verificationUrl: stored.verificationUrl,
      signedAt: stored.signedAt,
    };
  }

  /**
   * Transmit it, and say what the DGII answered — or that nobody knows (audit 2026-12-13, H-02).
   *
   * The order is fixed, and each step only ever moves towards certainty:
   *
   *  1. A token. Failing to get one sends nothing (`NOT_DELIVERED`): the document is owed. Every
   *     request below goes through one `DgiiSession`: a token the DGII refuses (401) is renewed and
   *     the request made again, and a 401 is never read as the DGII being down (QA-19).
   *  2. If an earlier transmission may have reached the DGII (`priorDelivery`), reconcile first:
   *     adopt what the DGII holds for the e-NCF, send only on its conclusive «nothing», and answer
   *     `UNKNOWN` when it cannot be asked — never send blind. Where the environment publishes no
   *     lookup (certification), an uncertain document waits for a person unless one already
   *     authorized resending it.
   *  3. Send. A failure that certainly never reached the DGII is a contingency; any other failure is
   *     `UNKNOWN`. A «duplicate» answer is reconciled, never recorded as a rejection. A token refused
   *     again right after its renewal is `NOT_CONFIGURED`: the DGII answers, so it is no contingency.
   */
  async transmit(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    return withMessageCodes(await this.send(document, context));
  }

  private async send(document: SealedFiscalDocument, context: FiscalRegimeContext): Promise<FiscalTransmissionResult> {
    const organization = await this.organizationOf(context);
    const eNcf = context.invoice.fiscalNumber as string;
    const certificate = await this.loadCertificate(context);
    const session = new DgiiSession(this.auth, context.organizationId, certificate);
    try {
      await session.current();
    } catch (error) {
      // Nothing about the document left this process: it is owed, not uncertain.
      return this.notSent(error, eNcf, { step: 'autenticacion' });
    }

    const rncEmisor = (organization.taxId ?? '').replace(/\D/g, '');
    // A consumo under RD$250,000 is declared through its summary, which has no room for a reference;
    // the e-CF that replaces a paper B02 must cite it, so it goes to reception whole.
    if (
      !context.replaces &&
      EcfXmlBuilderService.isConsumoSummary(this.typeOf(context.invoice), Number(tagOf(document.payload, 'MontoTotal')))
    ) {
      return this.transmitConsumoSummary(document, context, organization, certificate, session, rncEmisor, eNcf);
    }

    const reconciled = await this.reconcile(context, session, rncEmisor, eNcf);
    if (reconciled.decided) return reconciled.decided;

    let result: Awaited<ReturnType<DgiiTransportService['sendEcf']>>;
    try {
      result = await session.call((token) => this.transport.sendEcf(context.organizationId, token, document.payload, rncEmisor, eNcf));
    } catch (error) {
      return this.sendFailed(error, eNcf, reconciled.evidence);
    }
    const mensajes = result.mensajes ?? [];
    if (dgiiVerdict(result.estado) === 'REJECTED' && isDuplicateSubmission(mensajes)) {
      return this.afterDuplicate(context, session, rncEmisor, eNcf, mensajes, result.raw, reconciled.evidence);
    }
    return {
      status: dgiiVerdict(result.estado),
      trackingId: result.trackId ?? null,
      messages: mensajes,
      sequenceConsumed: result.secuenciaUtilizada ?? null,
      raw: result.raw,
      delivery: FiscalDelivery.DELIVERED,
      evidence: { ...reconciled.evidence, send: { estado: result.estado ?? null, trackId: result.trackId ?? null } },
    };
  }

  /** Whether an earlier transmission of this document may have reached the DGII. */
  private possiblyDelivered(context: FiscalRegimeContext): boolean {
    return context.priorDelivery ? context.priorDelivery === 'POSSIBLY_DELIVERED' : context.attempt > 1;
  }

  /**
   * An E32 below RD$250,000: its summary (RFCE) goes to the consumo service, which answers with the
   * verdict at once (audit 2026-12-10, C-03). The full E32 stays as the sealed document — it is the
   * one the taxpayer keeps and prints — and the summary carries its código de seguridad.
   *
   * The summary is built from the same context the E32 was, and refused if the two disagree on the
   * total: what the DGII is told must be what the customer was given.
   *
   * Reconciled like a full e-CF: if an earlier summary may have landed, `consultarfce` is asked
   * first, by e-NCF and security code — so what it finds IS this document — and the summary is sent
   * again only on its conclusive «not found».
   */
  private async transmitConsumoSummary(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
    organization: Organization,
    certificate: LoadedCertificate,
    session: DgiiSession,
    rncEmisor: string,
    eNcf: string,
  ): Promise<FiscalTransmissionResult> {
    const securityCode = document.documentKey ?? this.signer.securityCode(document.payload);
    let evidence: Record<string, unknown> = {};
    if (this.possiblyDelivered(context)) {
      const known = await this.askConsumoSummary(context, session, rncEmisor, eNcf, securityCode);
      if (known.decided) return known.decided;
      evidence = known.evidence;
    }

    let rfce: string;
    try {
      rfce = this.builder.buildRfce(await this.buildContext(context, organization), securityCode);
    } catch (error) {
      if (error instanceof EcfBuildError) {
        throw new EcfValidationError([{ field: error.field, messageKey: error.messageKey, params: error.params }]);
      }
      throw error;
    }
    if (tagOf(rfce, 'MontoTotal') !== tagOf(document.payload, 'MontoTotal')) {
      throw new EcfValidationError([
        { field: 'MontoTotal', messageKey: 'einvoicing.do.summary_disagrees_with_document', params: { eNcf } },
      ]);
    }
    await this.schema.assertValidUnsigned(rfce, 'RFCE 32 v.1.0.xsd', 'RFCE');
    const signed = this.signer.sign(rfce, certificate, 'RFCE');

    let result: Awaited<ReturnType<DgiiTransportService['sendConsumoSummary']>>;
    try {
      result = await session.call((token) => this.transport.sendConsumoSummary(context.organizationId, token, signed, rncEmisor, eNcf));
    } catch (error) {
      return this.sendFailed(error, eNcf, evidence);
    }
    const mensajes = result.mensajes ?? [];
    if (dgiiVerdict(result.estado) === 'REJECTED' && isDuplicateSubmission(mensajes)) {
      // The DGII holds a summary for this e-NCF already: ask it which, by this document's code.
      const known = await this.askConsumoSummary(context, session, rncEmisor, eNcf, securityCode);
      if (known.decided && known.decided.status !== 'UNKNOWN') return known.decided;
      return this.unknown(eNcf, 'einvoicing.do.duplicate_without_original', {
        requiresReview: true,
        delivery: FiscalDelivery.DELIVERED,
        messages: mensajes,
        raw: result.raw,
        evidence: { ...evidence, send: { estado: result.estado ?? null, duplicate: true }, lookup: known.evidence },
      });
    }
    return {
      status: dgiiVerdict(result.estado),
      trackingId: null,
      messages: mensajes,
      sequenceConsumed: result.secuenciaUtilizada ?? null,
      raw: result.raw,
      delivery: FiscalDelivery.DELIVERED,
      evidence: { ...evidence, send: { estado: result.estado ?? null } },
    };
  }

  /**
   * `consultarfce` for this summary. `decided` is set when the DGII settled it (a verdict, adopted)
   * or when it could not be asked (`UNKNOWN`, or `NOT_CONFIGURED` for refused credentials); it is
   * left unset only on the DGII's conclusive «not found», after which the summary may be sent.
   */
  private async askConsumoSummary(
    context: FiscalRegimeContext,
    session: DgiiSession,
    rncEmisor: string,
    eNcf: string,
    securityCode: string,
  ): Promise<{ decided?: FiscalTransmissionResult; evidence: Record<string, unknown> }> {
    let status: Awaited<ReturnType<DgiiTransportService['queryConsumoSummary']>>;
    try {
      status = await session.call((token) => this.transport.queryConsumoSummary(context.organizationId, token, rncEmisor, eNcf, securityCode));
    } catch (error) {
      if (error instanceof DgiiCredentialsRefusedError || error instanceof DgiiSessionRefusedError) {
        return { decided: this.notSent(error, eNcf, { step: 'consultarfce' }), evidence: {} };
      }
      const evidence = { lookup: { service: 'consultarfce', answered: false, error: describeFailure(error) } };
      this.logger.warn(`e-CF ${eNcf}: no se pudo consultar si la DGII ya tiene el resumen; no se retransmite a ciegas.`);
      return { decided: this.unknown(eNcf, 'einvoicing.do.lookup_failed', { evidence, delivery: FiscalDelivery.NOT_DELIVERED }), evidence };
    }
    const verdict = dgiiVerdict(status.estado);
    const evidence = { lookup: { service: 'consultarfce', answered: true, estado: status.estado ?? null } };
    if (verdict === 'ACCEPTED' || verdict === 'ACCEPTED_WITH_OBSERVATIONS' || verdict === 'REJECTED') {
      this.logger.log(`e-CF ${eNcf}: la DGII ya tenía el resumen (${status.estado}); se adopta su veredicto.`);
      return {
        decided: {
          status: verdict,
          trackingId: null,
          messages: status.mensajes ?? [],
          notice: { messageKey: 'einvoicing.do.adopted_existing_summary', params: { state: status.estado ?? '—' } },
          sequenceConsumed: status.secuenciaUtilizada ?? null,
          raw: status.raw,
          delivery: FiscalDelivery.NOT_DELIVERED,
          evidence,
        },
        evidence,
      };
    }
    const notFound =
      status.estado === CONSUMO_SUMMARY_NOT_FOUND || NOT_FOUND_TEXT.test([status.estado ?? '', ...(status.mensajes ?? [])].join(' '));
    if (notFound) return { evidence: { lookup: { ...evidence.lookup, notFound: true } } };
    // An answer without a verdict and without «not found» decides nothing: asked again later.
    return {
      decided: this.unknown(eNcf, 'einvoicing.do.lookup_inconclusive', { evidence, delivery: FiscalDelivery.NOT_DELIVERED, raw: status.raw }),
      evidence,
    };
  }

  private async consumoSummaryVerdict(
    context: FiscalRegimeContext,
    session: DgiiSession,
    rncEmisor: string,
    eNcf: string,
    securityCode: string,
  ): Promise<FiscalTransmissionResult> {
    const status = await session.call((token) => this.transport.queryConsumoSummary(context.organizationId, token, rncEmisor, eNcf, securityCode));
    return {
      status: dgiiVerdict(status.estado),
      trackingId: null,
      messages: status.mensajes ?? [],
      sequenceConsumed: status.secuenciaUtilizada ?? null,
      raw: status.raw,
    };
  }

  /**
   * «Consulta de estado e-CF» for a supplier's comprobante (audit 2026-12-12, H-04): the receptor's
   * own question, made with the company's certificate as the buyer the DGII knows it as. The
   * código de seguridad is the first six characters of the document's SignatureValue.
   */
  async verifyReceived(organizationId: string, manager: EntityManager, query: ReceivedDocumentQuery): Promise<ReceivedDocumentVerdict> {
    // Not published in certification (R-21): said so before a handshake is spent on it.
    const service = await this.transport.offers(organizationId, 'ecfValidity');
    if (!service.offered) throw new AuthorityServiceNotOfferedError(ECF_VALIDITY_NOT_OFFERED, service.environment);
    const certificate = await this.loadCertificate({ organizationId, manager } as FiscalRegimeContext);
    const session = new DgiiSession(this.auth, organizationId, certificate);
    let securityCode: string | null = null;
    try {
      securityCode = this.signer.securityCode(query.payload);
    } catch {
      securityCode = null;
    }
    const answer = await session.call((token) =>
      this.transport.queryEcfValidity(organizationId, token, {
        rncEmisor: query.issuerTaxId,
        eNcf: query.documentNumber,
        rncComprador: query.buyerTaxId ?? null,
        securityCode,
      }),
    );
    return { status: receivedVerdict(answer.codigo, answer.estado), total: answer.montoTotal, raw: answer.raw };
  }

  /** Ask the DGII for the verdict of a comprobante it received. */
  async checkStatus(trackingId: string, context: FiscalRegimeContext): Promise<FiscalTransmissionResult> {
    return withMessageCodes(await this.askStatus(trackingId, context));
  }

  private async askStatus(trackingId: string, context: FiscalRegimeContext): Promise<FiscalTransmissionResult> {
    const certificate = await this.loadCertificate(context);
    const session = new DgiiSession(this.auth, context.organizationId, certificate);
    // A summary has no trackId: the outbox hands over the código de seguridad, and the question goes
    // to `consultarfce` instead of `consultaresultado`.
    if (await this.isConsumoSummary(context)) {
      const organization = await this.organizationOf(context);
      return this.consumoSummaryVerdict(
        context,
        session,
        (organization.taxId ?? '').replace(/\D/g, ''),
        context.invoice.fiscalNumber as string,
        trackingId,
      );
    }
    const status = await session.call((token) => this.transport.queryStatus(context.organizationId, token, trackingId));
    // A handle the DGII does not know is not a rejection of the document: it goes to a person, who
    // may have recorded the wrong one (audit 2026-12-13, H-02).
    if (dgiiVerdict(status.estado) === 'PENDING' && NOT_FOUND_TEXT.test([status.estado ?? '', ...(status.mensajes ?? [])].join(' '))) {
      return this.unknown(context.invoice.fiscalNumber ?? trackingId, 'einvoicing.do.tracking_id_not_found', {
        requiresReview: true,
        delivery: FiscalDelivery.DELIVERED,
        messages: status.mensajes ?? [],
        raw: status.raw,
        evidence: { status: { service: 'consultaresultado', trackId: trackingId, estado: status.estado ?? null } },
      });
    }
    return {
      status: dgiiVerdict(status.estado),
      trackingId,
      messages: status.mensajes ?? [],
      sequenceConsumed: status.secuenciaUtilizada ?? null,
      raw: status.raw,
    };
  }

  /** Whether this invoice is declared through the consumo summary service, by the builder's own total. */
  private async isConsumoSummary(context: FiscalRegimeContext): Promise<boolean> {
    if (context.replaces || this.typeOf(context.invoice) !== '32') return false;
    const ctx = await this.buildContext(context, await this.organizationOf(context));
    return EcfXmlBuilderService.isConsumoSummary('32', this.builder.montoTotal(ctx));
  }


  /**
   * The DGII's channel is the taxpayer's certificate: the endpoints are published by the authority
   * and resolved from the regime's environment, and the token is obtained with that certificate.
   * There is nothing else for the tenant to configure, so asking for a configured endpoint — as
   * the regimes with a PAC or a SOAP service must — would block every Dominican e-CF.
   */
  async isTransmissionConfigured(context: Pick<FiscalRegimeContext, 'organizationId' | 'manager'>): Promise<boolean> {
    const certificate = await context.manager.findOne(SigningCertificate, {
      where: {
        organizationId: context.organizationId,
        regime: certificateRegimeFor(this.countryCode),
        isActive: true,
      },
    });
    return Boolean(certificate);
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  /**
   * Before sending a document an earlier transmission may have delivered, ask the DGII what it holds
   * for the e-NCF (`consultatrackids`). Every answer is kept as evidence.
   *
   * - Nothing may have been delivered before: no question, send.
   * - The DGII holds an attempt that is not one it rejected before the document was corrected: that
   *   attempt is adopted (its verdict, or `SENT` to be asked about), nothing is sent.
   * - The DGII answered that it holds nothing: conclusive, send.
   * - The question could not be put (an outage, a refused token): `UNKNOWN`, asked again later; the
   *   document is NOT sent blind. Refused credentials: `NOT_CONFIGURED`.
   * - The environment publishes no such lookup (certification): nobody can be asked, so the document
   *   waits for a person (`UNKNOWN`, for review) — unless a person already authorized resending it,
   *   which is recorded. The DGII offers no other way to know there, and none is invented.
   */
  private async reconcile(
    context: FiscalRegimeContext,
    session: DgiiSession,
    taxId: string,
    eNcf: string,
  ): Promise<{ decided?: FiscalTransmissionResult; evidence: Record<string, unknown> }> {
    if (!this.possiblyDelivered(context)) return { evidence: { priorDelivery: context.priorDelivery ?? 'NONE' } };
    let entries: Awaited<ReturnType<DgiiTransportService['queryTrackIds']>>;
    try {
      entries = await session.call((token) => this.transport.queryTrackIds(context.organizationId, token, taxId.replace(/\D/g, ''), eNcf));
    } catch (error) {
      if (error instanceof DgiiCredentialsRefusedError || error instanceof DgiiSessionRefusedError) {
        return { decided: this.notSent(error, eNcf, { step: 'consultatrackids' }), evidence: {} };
      }
      this.logger.warn(`e-CF ${eNcf}: no se pudo consultar si la DGII ya lo tiene; no se retransmite a ciegas.`);
      const evidence = { lookup: { service: 'consultatrackids', answered: false, error: describeFailure(error) } };
      return { decided: this.unknown(eNcf, 'einvoicing.do.lookup_failed', { evidence, delivery: FiscalDelivery.NOT_DELIVERED }), evidence };
    }
    if (entries === null) {
      const evidence = { lookup: { service: 'consultatrackids', available: false } };
      if (context.retransmissionAuthorized) {
        this.logger.warn(`e-CF ${eNcf}: el ambiente no permite consultar si la DGII ya lo tiene; se retransmite por autorización expresa.`);
        return { evidence: { ...evidence, retransmissionAuthorized: true } };
      }
      return {
        decided: this.unknown(eNcf, 'einvoicing.do.cannot_reconcile_in_environment', {
          evidence,
          requiresReview: true,
          delivery: FiscalDelivery.NOT_DELIVERED,
        }),
        evidence,
      };
    }
    // An attempt the DGII rejected before this document was corrected is not this document.
    const rejected = new Set(context.rejectedTrackingIds ?? []);
    const held = entries.filter((entry) => !rejected.has(entry.trackId));
    const evidence = {
      lookup: {
        service: 'consultatrackids',
        answered: true,
        entries: entries.map((entry) => ({ trackId: entry.trackId, estado: entry.estado ?? null, ignored: rejected.has(entry.trackId) })),
      },
    };
    const existing = decisiveTrackId(held);
    if (!existing) return { evidence };
    this.logger.log(`e-CF ${eNcf}: trackId existente ${existing.trackId} adoptado.`);
    return {
      decided: {
        status: dgiiVerdict(existing.estado),
        trackingId: existing.trackId,
        messages: [],
        notice: { messageKey: 'einvoicing.do.adopted_existing_submission', params: { trackingId: existing.trackId } },
        raw: existing,
        // Nothing was sent in this attempt: the handle is the DGII's own.
        delivery: FiscalDelivery.NOT_DELIVERED,
        evidence,
      },
      evidence,
    };
  }

  /**
   * The DGII answered «duplicate»: it holds a document for this e-NCF. Which one, and its fate, is
   * asked; adopted when the answer is decisive. Otherwise the document waits for a person — never a
   * rejection, and never another send, which would only be answered «duplicate» again.
   */
  private async afterDuplicate(
    context: FiscalRegimeContext,
    session: DgiiSession,
    taxId: string,
    eNcf: string,
    mensajes: string[],
    raw: unknown,
    before: Record<string, unknown>,
  ): Promise<FiscalTransmissionResult> {
    this.logger.warn(`e-CF ${eNcf}: la DGII respondió «duplicado»; se concilia en lugar de registrar un rechazo.`);
    const lookup = await this.reconcile({ ...context, priorDelivery: 'POSSIBLY_DELIVERED', retransmissionAuthorized: false }, session, taxId, eNcf);
    if (lookup.decided && lookup.decided.status !== 'UNKNOWN') {
      return { ...lookup.decided, messages: [...mensajes, ...lookup.decided.messages], delivery: FiscalDelivery.DELIVERED };
    }
    return this.unknown(eNcf, 'einvoicing.do.duplicate_without_original', {
      requiresReview: true,
      delivery: FiscalDelivery.DELIVERED,
      messages: mensajes,
      raw,
      evidence: { ...before, send: { duplicate: true }, afterDuplicate: lookup.evidence },
    });
  }

  /** The send itself failed: a contingency if it certainly never arrived, `UNKNOWN` otherwise. */
  private sendFailed(error: unknown, eNcf: string, evidence: Record<string, unknown>): FiscalTransmissionResult {
    if (error instanceof DgiiCredentialsRefusedError || error instanceof DgiiSessionRefusedError) return this.notSent(error, eNcf, { ...evidence, step: 'recepcion' });
    const delivery = deliveryOf(error);
    if (delivery === FiscalDelivery.NOT_DELIVERED) return this.notSent(error, eNcf, { ...evidence, step: 'recepcion' });
    return this.unknown(eNcf, 'einvoicing.do.send_outcome_unknown', {
      delivery: FiscalDelivery.UNKNOWN,
      httpStatus: error instanceof DgiiTransportError ? error.httpStatus : null,
      evidence: { ...evidence, send: { error: describeFailure(error) } },
    });
  }

  /** The document's fate at the DGII is not known; see `FiscalTransmissionResult.status`. */
  private unknown(
    eNcf: string,
    messageKey: string,
    options: {
      evidence: Record<string, unknown>;
      delivery: FiscalDelivery;
      requiresReview?: boolean;
      messages?: string[];
      raw?: unknown;
      httpStatus?: number | null;
    },
  ): FiscalTransmissionResult {
    this.logger.warn({ event: 'dgii_outcome_unknown', reason: messageKey }, `e-CF ${eNcf}: resultado desconocido (${messageKey}); no se retransmite a ciegas.`);
    return {
      status: 'UNKNOWN',
      messages: [...(options.messages ?? [])],
      notice: { messageKey },
      raw: options.raw ?? null,
      delivery: options.delivery,
      httpStatus: options.httpStatus ?? null,
      evidence: { ...options.evidence, reason: messageKey },
      requiresReview: options.requiresReview ?? false,
    };
  }

  /**
   * Nothing about the document reached the DGII in this attempt: it is owed (`CONTINGENCY`), or the
   * DGII refused the taxpayer's credentials — not an outage to wait out, a configuration to fix,
   * reported with the DGII's own words so the tenant reads what to correct.
   */
  private notSent(error: unknown, eNcf: string, evidence: Record<string, unknown>): FiscalTransmissionResult {
    if (error instanceof DgiiCredentialsRefusedError) {
      this.logger.warn(`e-CF ${eNcf}: la DGII rechazó las credenciales — ${error.authorityMessages.join(' · ')}`);
      return {
        status: 'NOT_CONFIGURED',
        messages: [...error.authorityMessages],
        // The DGII's words cited, so each reads in the reader's language where it is known (QA-25).
        notice: { messageKey: error.messageKey, params: { detail: citedAuthorityMessages('DO', error.authorityMessages) } },
        raw: null,
        credentialsRefused: true,
        delivery: FiscalDelivery.NOT_DELIVERED,
        evidence,
      };
    }
    if (error instanceof DgiiSessionRefusedError) {
      // The DGII answered, twice, and refused a token it had just issued: not an outage to wait
      // out as a contingency (QA-19), a configuration for a person to look at.
      this.logger.warn({ event: 'dgii_session_refused' }, `e-CF ${eNcf}: la DGII rechazó una sesión recién emitida — ${error.detail}`);
      return {
        status: 'NOT_CONFIGURED',
        messages: [],
        notice: { messageKey: error.messageKey },
        raw: null,
        delivery: FiscalDelivery.NOT_DELIVERED,
        httpStatus: 401,
        evidence: { ...evidence, error: describeFailure(error) },
      };
    }
    const message = error instanceof ServiceUnavailableException ? error.message : (error as Error)?.message ?? String(error);
    this.logger.warn(`e-CF ${eNcf} en contingencia: ${message}`);
    return {
      status: 'CONTINGENCY',
      // Nothing reached the DGII, so it said nothing: why the document is owed is ours to say.
      messages: [],
      notice: { messageKey: /^einvoicing\.[a-z_.]+$/.test(message) ? message : 'einvoicing.transport.authority_unreachable' },
      raw: null,
      delivery: FiscalDelivery.NOT_DELIVERED,
      httpStatus: error instanceof DgiiTransportError ? error.httpStatus : null,
      evidence: { ...evidence, error: describeFailure(error) },
    };
  }

  /** The DGII's type code, as it was drawn (`invoices.fiscal_document_type`: `E31` → `31`). */
  private typeOf(invoice: Invoice): string {
    const declared = (invoice.fiscalDocumentType ?? '').toUpperCase();
    if (/^E\d{2}$/.test(declared)) return declared.slice(1);
    return (invoice.fiscalNumber ?? '').substring(1, 3);
  }

  private async organizationOf(context: FiscalRegimeContext): Promise<Organization> {
    const organization = await context.manager.findOne(Organization, { where: { id: context.organizationId } });
    if (!organization) throw new BadRequestError('einvoicing.do.organization_not_found');
    if (!organization.taxId) {
      throw new BadRequestError('einvoicing.certificate.organization_has_no_tax_id', { label: 'RNC' });
    }
    return organization;
  }

  /**
   * The QR of the representación impresa, from the signed document's own fields.
   *
   * Built by hand rather than with URLSearchParams: that encodes a space as `+`, and the DGII's
   * timbre lookup expects the percent-encoded form in `FechaFirma`.
   */
  private async timbreUrl(organizationId: string, signedXml: string, securityCode: string): Promise<string> {
    const field = (name: string): string | null => tagOf(signedXml, name);
    const endpoints = await this.dgiiConfig.endpointsFor(organizationId);
    const params: Array<[string, string]> = [['RncEmisor', field('RNCEmisor') ?? '']];

    // An E32 below RD$250,000 is looked up on the consumo host, by four parameters only
    // (*Informe Técnico e-CF* §18.2.3). Every other document, an E32 at or above it included,
    // by the seven of ConsultaTimbre.
    if (EcfXmlBuilderService.isConsumoSummary(field('TipoeCF') ?? '', Number(field('MontoTotal')))) {
      params.push(['ENCF', field('eNCF') ?? ''], ['MontoTotal', field('MontoTotal') ?? ''], ['CodigoSeguridad', securityCode]);
      return `${endpoints.timbreConsumo}?${this.query(params)}`;
    }

    const buyer = field('RNCComprador');
    if (buyer) params.push(['RncComprador', buyer]);
    params.push(['ENCF', field('eNCF') ?? '']);
    params.push(['FechaEmision', field('FechaEmision') ?? '']);
    params.push(['MontoTotal', field('MontoTotal') ?? '']);
    params.push(['FechaFirma', field('FechaHoraFirma') ?? '']);
    params.push(['CodigoSeguridad', securityCode]);
    return `${endpoints.timbre}?${this.query(params)}`;
  }

  private query(params: Array<[string, string]>): string {
    return params.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  }


  /** The invoice as the DGII's schema describes it. */
  private async buildContext(context: FiscalRegimeContext, org: Organization): Promise<EcfBuildContext> {
    const { invoice, manager } = context;
    const items: EcfItemInput[] = (invoice.lineItems ?? [])
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((line, index) => ({
        nombre: line.description,
        // The catalogue now classifies goods against services; every line used to be a good.
        indicadorBienoServicio: line.isService ? '2' : '1',
        cantidad: Number(line.quantity),
        unidadMedida: unitOfMeasureCode(line.unitOfMeasure),
        precioUnitario: Number(line.price),
        // Line discount PLUS this line's share of the document discount.
        //
        // The document discount reduces the taxable base, so the base the DGII recomputes the
        // ITBIS from has to be net of it. Declaring it as a global `DescuentoOFacturaTotal` while
        // leaving the item amounts gross makes `MontoGravadoTotal × tasa` disagree with
        // `TotalITBIS`, and reception rejects the comprobante. Carrying it per item is what makes
        // the transmitted document describe what was actually charged.
        descuentoMonto: (Number(line.discountAmount) || 0) + (Number(line.documentDiscountAmount) || 0),
        itbisTasa: Number(line.taxRate) || 0,
        exento: line.taxTreatment === TaxTreatment.EXEMPT,
        // What the line was charged, as the sale recorded it: the comprobante declares it, it does
        // not work it out again (audit 2026-12-13, I-01).
        itbisMonto: Number(line.taxAmount) || 0,
        ...exciseOf(line, index + 1),
      }));

    const tipoECF = this.typeOf(invoice);
    // A delivery free of charge is TipoPago 3 (Formato e-CF v1.0): no form of payment, no term —
    // nobody pays it (F-07). A note on one carries the same, like the delivery it corrects.
    const isGratuitous = invoice.consideration === 'GRATUITOUS';
    const isCredit = !isGratuitous && invoice.paymentMethod === PaymentMethod.CREDIT;
    const baseCurrency = await organizationBaseCurrency(manager, invoice.organizationId);

    const ctx: EcfBuildContext = {
      tipoECF,
      eNCF: invoice.fiscalNumber as string,
      fechaVencimientoSecuencia: invoice.fiscalNumberExpiresAt ? toDgiiDate(invoice.fiscalNumberExpiresAt) : undefined,
      // Only where the type's schema has it: the 41, 43 and 47 a buyer issues earn it nothing.
      tipoIngresos: EcfXmlBuilderService.declaresIncomeType(tipoECF) ? incomeTypeOf(invoice) : undefined,
      tipoPago: isGratuitous ? '3' : isCredit ? '2' : '1',
      // A till sale paid partly in cash and partly by card declares each form with its own amount.
      formasPago: isCredit || isGratuitous
        ? undefined
        : context.settlement?.length
          ? context.settlement.map((part) => ({ forma: paymentFormCode(part.method), monto: part.amount }))
          : formasPago(invoice),
      fechaLimitePago: isCredit ? toDgiiDate(invoice.dueDate) : undefined,
      fechaEmision: toDgiiDate(invoice.issueDate),
      // `FechaHoraFirma` in the ISSUER's time zone rather than the server's: Santo Domingo is four
      // hours behind UTC, so a sale made after 20:00 was signed with tomorrow's date — a signing
      // timestamp later than the comprobante's own `FechaEmision`, which the DGII rejects.
      fechaHoraFirma: dayFirstTimestamp(organizationTimeZone(org)),
      emisor: {
        rnc: (org.taxId || '').replace(/\D/g, ''),
        razonSocial: org.legalName,
        nombreComercial: org.commercialName || undefined,
        direccion: org.address || undefined,
        municipio: municipalityCode(org.state, org.city) ?? undefined,
        provincia: provinceCode(org.state) ?? undefined,
        telefono: org.phone || undefined,
        correo: org.email || undefined,
        webSite: org.website || undefined,
        // The activity registered in the RNC, from the fiscal profile (I-05); never `industry`,
        // which is the product's own category of the business.
        actividadEconomica: org.fiscalProfile?.actividadEconomica?.trim() || undefined,
        numeroFacturaInterna: invoice.invoiceNumber,
      },
      comprador: {
        // `RNCComprador` for a Dominican RNC or cédula, `IdentificadorExtranjero` for anything else,
        // by the kind of document the invoice froze with the number (QA-04).
        ...dgiiBuyerIdentification(buyerIdentityOf(invoice)),
        // Where the buyer is, on the one type whose schema states it (the 46); the builder leaves it
        // out of every other.
        pais: dgiiCountryName(invoice.customerCountry ?? invoice.customer?.country) ?? undefined,
        razonSocial: invoice.customerName || invoice.customer?.companyName || undefined,
        direccion: invoice.customerAddress || undefined,
        // Where the buyer receives the comprobante, and whom to reach about it (I-04). The builder
        // drops an address that is not one, and the types whose schema has no such element.
        correo: invoice.customer?.email?.trim() || undefined,
        contacto: buyerContact(invoice.customer?.contactPerson, invoice.customer?.phone),
      },
      items,
      // No `descuentosGlobales`: the document discount is already inside each item's
      // `descuentoMonto` above, and declaring it again would subtract it from the base twice.
      montoPropinaLegal: Number(invoice.serviceCharge) || 0,
      itbisRetenido: Number(invoice.taxWithheld) || 0,
      isrRetenido: Number(invoice.incomeTaxWithheld) || 0,
    };

    // A comprobante issued in a currency other than the peso must declare it, or its amounts read
    // as pesos. `exchangeRate` is base-per-transaction-unit; when the base IS the peso that is
    // exactly the DGII's TipoCambio. The lines stay in the invoice's currency and the builder states
    // the totals in pesos, with the foreign amounts beside them.
    if (invoice.currencyCode !== 'DOP' && baseCurrency === 'DOP') {
      ctx.otraMoneda = {
        tipoMoneda: invoice.currencyCode,
        tipoCambio: Number(invoice.exchangeRate) || 1,
      };
    }

    // The sale a note corrects, whichever document the note cites below.
    const original = invoice.type !== InvoiceType.INVOICE && !context.modifies ? await this.correctedInvoice(manager, invoice) : null;
    if (context.modifies) {
      ctx.corrige = { numero: context.modifies.fiscalNumber, montoTotal: context.modifies.total };
    } else if (original?.fiscalNumber) {
      ctx.corrige = { numero: original.fiscalNumber, montoTotal: Number(original.total) * (Number(original.exchangeRate) || 1) };
    }

    // A replacement cites the paper NCF it replaces, and nothing else: InformacionReferencia holds
    // one reference, and for a replacement it is that one, with CodigoModificacion 4 (Informe
    // Técnico e-CF, §19.2.3; Formato e-CF, InformacionReferencia). A note being replaced cites the
    // paper note, which already cites what it modified.
    if (context.replaces) {
      ctx.modifica = {
        eNCFModificado: context.replaces.fiscalNumber,
        fechaEmisionModificado: toDgiiDate(context.replaces.issuedOn),
        codigoModificacion: context.replaces.referenceCode,
      };
    } else if (context.modifies) {
      // A till return's credit note cites the till sale it credits (an E32, or a B02 of before).
      ctx.modifica = {
        eNCFModificado: context.modifies.fiscalNumber,
        fechaEmisionModificado: toDgiiDate(context.modifies.issuedOn),
        codigoModificacion: context.modifies.referenceCode,
        razonModificacion: context.modifies.reason,
      };
    } else if (original?.fiscalNumber) {
      // Nota de crédito/débito electrónica: reference the modified comprobante.
      ctx.modifica = this.reference(invoice, original.fiscalNumber, original.issueDate, org.country);
    }

    return ctx;
  }

  /** The invoice a note corrects; null for a note that names none. */
  private async correctedInvoice(manager: EntityManager, note: Invoice): Promise<Invoice | null> {
    if (!note.originalInvoiceId) return null;
    return manager.findOne(Invoice, {
      where: { id: note.originalInvoiceId, organizationId: note.organizationId },
      select: ['id', 'fiscalNumber', 'issueDate', 'total', 'exchangeRate'],
    });
  }

  /** The comprobante a note modifies, with this authority's code for why it was issued. */
  private reference(
    invoice: Invoice,
    fiscalNumber: string,
    issueDate: Invoice['issueDate'],
    country: string | null | undefined,
  ): EcfBuildContext['modifica'] {
    // The reason the note was issued, recorded on the document in the product's own terms, as this
    // market's authority codes it — not a fixed '3', and not a code the core stores.
    const reason = invoice.adjustmentReason ?? 'OTHER';
    const codigoModificacion = adjustmentCodeFor(
      country,
      reason,
      invoice.type === InvoiceType.DEBIT_NOTE ? 'DEBIT_NOTE' : 'CREDIT_NOTE',
    );
    if (!codigoModificacion) {
      throw new BadRequestError('einvoicing.adjustment_reason_has_no_authority_code', { reason });
    }
    return {
      eNCFModificado: fiscalNumber,
      fechaEmisionModificado: toDgiiDate(issueDate),
      codigoModificacion,
    };
  }
}

/**
 * ISC and the other additional taxes on a line, as the schema needs them: by their Table I code,
 * with the item fields the DGII recomputes them from (audit 2026-12-12, N-03). The market computes
 * them by the product's codes when the line is sold and the line records them (`exciseDetails`).
 * An excise recorded without its code (a rate or fixed amount of the tenant's own) has no valid
 * place in any e-CF, and is refused here with a reason instead of being transmitted wrong.
 */
export /**
 * The `TipoIngresos` the document was issued with (audit 2026-12-13, F-06). A document without one
 * is refused before it is signed: putting «01» in its place was a declaration nobody made.
 */
function incomeTypeOf(invoice: Invoice): string {
  const declared = declaredIncomeType(invoice.fiscalAttributes);
  if (declared) return declared;
  throw new EcfValidationError([
    { field: 'TipoIngresos', messageKey: 'einvoicing.do.document_has_no_income_type', params: { document: invoice.fiscalNumber ?? invoice.invoiceNumber } },
  ]);
}

export function exciseOf(
  line: InvoiceLineItem,
  index: number,
): Pick<EcfItemInput, 'impuestosAdicionales' | 'referencia'> {
  const details = line.exciseDetails;
  if (!details) {
    if (!(Number(line.exciseAmount) > 0)) return {};
    throw new EcfValidationError([
      { field: 'TablaImpuestoAdicional', messageKey: 'einvoicing.do.excise_line_has_no_dgii_tax_code', params: { line: index } },
    ]);
  }
  const impuestosAdicionales = details.excises
    .filter((excise) => Number(excise.amount) > 0)
    .map((excise) => ({ tipo: excise.code, tasa: Number(excise.printedRate), monto: Number(excise.amount) }));
  const a = details.attributes ?? {};
  const number = (key: string): number | undefined => {
    const value = Number(a[key]);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const text = (key: string): string | undefined => (a[key] === undefined || a[key] === null ? undefined : String(a[key]));
  const cantidadReferencia = number('CantidadReferencia');
  return {
    impuestosAdicionales: impuestosAdicionales.length > 0 ? impuestosAdicionales : undefined,
    referencia:
      cantidadReferencia !== undefined
        ? {
            cantidadReferencia,
            unidadReferencia: text('UnidadReferencia'),
            subcantidad: number('Subcantidad'),
            codigoSubcantidad: text('CodigoSubcantidad'),
            gradosAlcohol: number('GradosAlcohol'),
            precioUnitarioReferencia: number('PrecioUnitarioReferencia'),
          }
        : undefined,
  };
}

/**
 * The comprobante declares what the sale charged, to the cent (audit 2026-12-13, I-01).
 *
 * The total and the ITBIS the XML will carry are compared, in the currency the sale was recorded
 * in, with the invoice's own `total` and `tax` — the figures its journal entry, its receivable, its
 * printed copy and the 606/607 all quote. A difference is a defect upstream, never the buyer's or
 * the DGII's to absorb, so the document is refused before it is signed instead of declared wrong.
 */
export function assertDeclaresTheSale(declared: EcfDeclaredAmounts, invoice: Pick<Invoice, 'total' | 'tax'>): void {
  const recordedTotal = roundAmount(Number(invoice.total) || 0);
  const recordedTax = roundAmount(Number(invoice.tax) || 0);
  const { montoTotal, totalItbis } = declared.documentCurrency;
  // In whole centavos: equal or not, with no tolerance for a difference to hide in.
  if (toCents(montoTotal) === toCents(recordedTotal) && toCents(totalItbis) === toCents(recordedTax)) return;
  throw new EcfValidationError([
    {
      field: 'MontoTotal',
      messageKey: 'einvoicing.do.declared_amounts_differ_from_sale',
      params: {
        declaredTotal: montoTotal.toFixed(2),
        declaredTax: totalItbis.toFixed(2),
        recordedTotal: recordedTotal.toFixed(2),
        recordedTax: recordedTax.toFixed(2),
      },
    },
  ]);
}

/** How the document was settled, as the DGII's `TablaFormasPago` expects it. */
function formasPago(invoice: Invoice): EcfFormaPago[] {
  return [{ forma: paymentFormCode(invoice.paymentMethod), monto: Number(invoice.total) || 0 }];
}

/**
 * The buyer's identifier and its kind, as the invoice froze them. A document drafted before the
 * kind was frozen reads the customer's kind only while the customer still holds that number.
 */
function buyerIdentityOf(invoice: Invoice): BuyerIdentity {
  const taxId = invoice.customerTaxId ?? invoice.customer?.taxId ?? null;
  if (invoice.customerTaxIdType) {
    return { taxId, documentType: invoice.customerTaxIdType, documentCountry: invoice.customerTaxIdCountry };
  }
  const customer = invoice.customer;
  const sameNumber = !!customer && (!invoice.customerTaxId || invoice.customerTaxId === customer.taxId);
  return {
    taxId,
    documentType: sameNumber ? customer?.identityDocumentTypeCode : null,
    documentCountry: sameNumber ? customer?.identityDocumentCountry : null,
    taxpayerType: customer?.taxpayerType ?? null,
  };
}

/** `YYYY-MM-DD` (or an ISO datetime) as the DGII writes dates: `DD-MM-YYYY`. */
function toDgiiDate(isoDate: string): string {
  const datePart = (isoDate || '').split('T')[0];
  const [y, m, d] = datePart.split('-');
  if (!y || !m || !d) return datePart;
  return `${d}-${m}-${y}`;
}

/** The text of the first `<name>` element of a document, or null. */
function tagOf(xml: string, name: string): string | null {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;
}

/**
 * The «Consulta de estado e-CF» answer as a verdict: by `codigo` where it is given (0 no encontrado,
 * 1 aceptado, 2 rechazado, 4 aceptado condicional), by `estado` otherwise. Anything unrecognised is
 * NOT accepted — a document is credited on a positive answer only.
 */
export function receivedVerdict(codigo: number | null, estado: string | null): ReceivedDocumentVerdict['status'] {
  if (codigo === 1) return 'ACCEPTED';
  if (codigo === 4) return 'CONDITIONAL';
  if (codigo === 2) return 'REJECTED';
  if (codigo === 0) return 'NOT_FOUND';
  switch ((estado ?? '').toLowerCase().replace(/\s+/g, '')) {
    case 'aceptado':
      return 'ACCEPTED';
    case 'aceptadocondicional':
      return 'CONDITIONAL';
    case 'rechazado':
    case 'anulado':
      return 'REJECTED';
    default:
      return 'NOT_FOUND';
  }
}

/**
 * Which of an e-NCF's trackIds says what became of it, when it was sent more than once.
 *
 * Every submission leaves an entry (`ConsultaTrackIds`), a resend of an e-NCF the DGII already has
 * comes back «Rechazado», and the list is in no promised order. The first entry was taken, so an
 * accepted comprobante resent once could be adopted as rejected. An acceptance wins, then a
 * conditional one, then one still in process (the DGII may yet accept it), then a rejection.
 */
export function decisiveTrackId<T extends { estado?: string }>(entries: readonly T[]): T | undefined {
  const rank = (estado: string | undefined): number => {
    const value = (estado ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (/condicional/.test(value)) return 1;
    if (/aceptad/.test(value)) return 0;
    if (/proceso/.test(value)) return 2;
    if (/rechazad/.test(value)) return 3;
    return 4;
  };
  return [...entries].sort((a, b) => rank(a.estado) - rank(b.estado))[0];
}

/**
 * `ContactoComprador` (Formato e-CF v1.0): free text, «nombre y teléfono» of whom to reach at the
 * buyer. Whichever of the two the customer has; nothing when neither.
 */
export function buyerContact(person: string | null | undefined, phone: string | null | undefined): string | undefined {
  const parts = [person?.trim(), phone?.trim()].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' / ') : undefined;
}

/** «Not found» in the words a DGII lookup answers it with. */
const NOT_FOUND_TEXT = /no\s+(?:fue\s+)?encontrad/i;

/** A failure, as evidence: what kind, the HTTP status and the DGII's words — never a credential. */
function describeFailure(error: unknown): Record<string, unknown> {
  if (error instanceof DgiiTransportError) {
    return { kind: error.messageKey, delivery: error.delivery, httpStatus: error.httpStatus, detail: error.detail.slice(0, 300) };
  }
  const known = error as { messageKey?: string; message?: string; code?: string };
  return { kind: known?.messageKey ?? known?.code ?? 'error', detail: String(known?.message ?? error).slice(0, 300) };
}

/**
 * A result with the code the DGII sent beside each of the messages it carries, read from its answer
 * (`dgiiMessageCodes`): only for the messages the result keeps, so a code never outlives its words.
 */
function withMessageCodes(result: FiscalTransmissionResult): FiscalTransmissionResult {
  const codes = dgiiMessageCodes(result.raw);
  const kept = Object.fromEntries(Object.entries(codes).filter(([text]) => result.messages.includes(text)));
  return Object.keys(kept).length > 0 ? { ...result, messageCodes: { ...kept, ...(result.messageCodes ?? {}) } } : result;
}
