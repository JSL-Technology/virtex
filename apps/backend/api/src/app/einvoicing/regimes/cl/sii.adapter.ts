import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { Injectable, Logger } from '@nestjs/common';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { XmlSignatureService } from '../xml-signature.service';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import { modifiedDocumentOf } from '../modified-document';
import { FiscalRangeSecretKind } from '../../entities/fiscal-document-range.entity';
import {
  FiscalDocumentRefusedError,
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
  StoredSeal,
} from '../fiscal-regime.types';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { FiscalRegimeSettings } from '../../entities/fiscal-regime-settings.entity';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { deliveryOf, failureEvidence } from '../authority-delivery';
import { SiiAuthService } from './sii-auth.service';
import { SiiConfigService } from './sii-config.service';
import { fiscalEnvironmentOfSii } from './sii-endpoints';
import { SII_ENVELOPE_ID, SiiIssuerResolution, siiEnvelope } from './sii-envelope';
import { SiiCredentialsRefusedError, SiiSessionRefusedError, SiiTransportError } from './sii-errors';
import { SiiSession } from './sii-session';
import { SiiDocumentState, SiiTransportService, SiiUploadState } from './sii-transport.service';
import { latin1Bytes } from './sii-upload';
import { SiiDteFacts, dteFacts } from './sii-dte-facts';
import { RegimeAdapterBase } from '../regime-adapter.base';
import { documentBuyerOf } from '../document-buyer';
import { SiiSchemaValidatorService } from './sii-schema-validator.service';
import { SiiBuilder, SiiIssuer, SiiOrigin, siiDocumentId, siiDocumentKey } from './sii.builder';
import { assertAuthorises, readAuthorisedFolios } from './authorised-folios';
import { siiRut } from './sii-rut';
import { isoLocalTimestamp } from '../../../shared/fiscal-clock';
import { BadRequestError } from '../../../i18n/localized.exception';
import type {
  OrganizationFiscalIdentity,
  OrganizationIssuerParticulars,
} from '../../../organizations/contracts/fiscal-identity.contract';
import { citedAuthorityMessages, validateFiscalFields } from '../../../markets';

/**
 * The longest `DirOrigen`, `CmnaOrigen` and `CiudadOrigen` the SII's schema takes
 * (`docs/fiscal/cl-chile/02-xsd/schema_dte_extraido/DTE_v10.xsd`, of 06/02/2026: 70, and
 * `ComunaType` and `CiudadType` of `SiiTypes_v10.xsd`, 20). The Formato DTE's table says 60 for the
 * address; the schema is what the SII validates a document against.
 */
const ORIGIN_ADDRESS_MAX = 70;
const ORIGIN_COMUNA_MAX = 20;
const ORIGIN_CITY_MAX = 20;

/**
 * Chile — Documento Tributario Electrónico, SII.
 *
 * ## Two signatures, two keys, and they are not interchangeable
 *
 * A Chilean DTE is signed twice:
 *
 * 1. The **timbre** (`TED`) is sealed with the RSA key the SII delivered with the range's
 *    authorisation (`RSASK`, beside the CAF and never inside a document). That is what makes the
 *    folio verifiable offline from a printed document.
 * 2. The **document** is signed with the taxpayer's own certificate, referencing the `Documento`
 *    element by id rather than the envelope.
 *
 * Sealing the timbre with the taxpayer's certificate, or signing the envelope instead of the
 * `Documento`, both produce a document the SII rejects — and each with a message about a
 * signature, which is the least informative kind of rejection to diagnose. So the CAF's key is
 * read from the range the folio came from and never confused with the certificate.
 *
 * ## The peso has no minor unit
 *
 * The SII rejects a decimal point in an amount. `SiiBuilder` writes whole pesos and refuses an
 * amount with cents, in the timbre's `MNT` and in the document alike: the sealed total and the
 * document's are the same reading of the same column.
 */
@Injectable()
export class SiiRegimeAdapter extends RegimeAdapterBase implements FiscalRegimeAdapter {
  readonly countryCode = 'CL';
  readonly regime = 'SII DTE';

  private readonly builder = new SiiBuilder();
  private readonly logger = new Logger(SiiRegimeAdapter.name);

  constructor(
    vault: CertificateVaultService,
    private readonly signatures: XmlSignatureService,
    private readonly ranges: FiscalRangeService,
    private readonly schema: SiiSchemaValidatorService,
    private readonly auth: SiiAuthService,
    private readonly transport: SiiTransportService,
    private readonly siiConfig: SiiConfigService,
  ) {
    super({ regime: certificateRegimeFor('CL') }, vault);
  }

  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const organization = await this.organizationOf(context);
    const settings = await this.settingsOf(context.manager, context.organizationId, 'CL');
    const issuer = this.issuerOf(organization);
    const origin = this.originOf(organization, settings?.originCity ?? null);
    const issuerRut = siiRut(organization.taxId);
    if (!issuerRut) throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');

    const folio = this.assignedNumber(context, this.regime);
    const documentType = this.builder.documentType(context.invoice);
    const range = await this.ranges.rangeContaining(context.manager, {
      organizationId: context.organizationId,
      countryCode: 'CL',
      documentType,
      number: folio,
      series: context.invoice.fiscalSeries ?? undefined,
    });

    if (range.secretKind !== FiscalRangeSecretKind.AUTHORISED_FOLIOS || !range.encryptedSecret) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.caf_for_folio');
    }

    // The authorisation the range was registered with, read whole and checked again: the company's,
    // for this type and exactly these folios. Registration checked the same (`range-secrets.ts`);
    // asking again here is what keeps a range edited afterwards from sealing with another's key.
    const { privateKeyPem, ...authorisation } = readAuthorisedFolios(await this.ranges.secretOfRange(range));
    assertAuthorises(authorisation, { issuerRut, documentType, from: Number(range.startsAt), to: Number(range.endsAt) });

    const input = {
      invoice: context.invoice,
      organization,
      buyer: documentBuyerOf(context.invoice),
      // On a nota de crédito/débito: the DTE it refers to, with the SII's CodRef for why.
      modifies: await modifiedDocumentOf(context.manager, context.invoice, 'CL'),
      folio,
      authorisation,
      issuer,
      origin,
      // One reading of the company's clock for the timbre's TSTED and the document's TmstFirma. It
      // was the issue date at noon, a time nobody signed at, and the timbre carried none.
      signedAt: isoLocalTimestamp(organization.timezone),
    };

    // The timbre is sealed HERE, not in `seal`, and the reason is a security property rather than
    // convenience: the CAF's private key is in scope only inside this method, decrypted from the
    // range. It is also the right order — the taxpayer's signature covers `Documento`, and the
    // timbre lives inside it. The data sealed is the string the document is built around: nothing
    // is searched for in the document afterwards, or replaced in it.
    const dd = this.builder.timbreData(input);
    const frmt = this.signatures.sealSha1Latin1(dd, privateKeyPem);

    // The SII assigns nothing at build time: the folio is the document's identity, and it came
    // from the CAF.
    return {
      payload: this.builder.build(input, { dd, frmt }),
      contentType: 'application/xml',
      documentKey: siiDocumentKey(documentType, folio),
      signedAt: input.signedAt,
    };
  }

  /**
   * The DTE sealed on the first attempt, sent again as it was (audit 2026-12-13, F-10).
   *
   * Its timbre and signature are dated and its folio is spent: a buyer may already hold the printed
   * document, whose PDF417 is that timbre. Sealing it again would date a second timbre for the
   * same folio, and the SII would hold two documents under one number.
   */
  restoreSealed(stored: StoredSeal): SealedFiscalDocument {
    return {
      payload: stored.payload,
      contentType: 'application/xml',
      documentKey: stored.documentKey,
      signedAt: stored.signedAt,
    };
  }

  /**
   * The taxpayer's own signature, over `Documento` by id.
   *
   * The timbre was already sealed in `build` with the CAF's key — a different key, a different
   * algorithm, and a different verifier at the SII. This is the second of the two.
   *
   * Then the DTE is checked against the SII's own schema (`DTE_v10.xsd`), which requires the
   * signature and so can only judge the document once it is signed: one it refuses is a fault of its
   * data (`FiscalDocumentRefusedError`), named before it is stored and sent (F-48).
   */
  async seal(document: SealedFiscalDocument, certificate: LoadedCertificate): Promise<SealedFiscalDocument> {
    // The id `build` gave `Documento`, from the document's own key, rather than searched for in it.
    if (!document.documentKey) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.dte_document_id');
    }
    const documentId = siiDocumentId(document.documentKey);

    // By id, not the envelope: the SII recomputes the digest over `Documento` and a signature over
    // the whole DTE is a rejection naming a reference. In the SII's profile, which its schema fixes:
    // SHA-1, one transform, the key and the certificate (`XmlSignatureService.signSha1ById`).
    const payload = this.signatures.signSha1ById(document.payload, certificate, { appendTo: 'DTE', elementId: documentId });
    await this.schema.assertValid(payload, 'DTE_v10.xsd');
    return { ...document, payload };
  }

  /**
   * `GiroEmis` and `Acteco`: what the company declared to the SII when it registered, in its fiscal
   * profile (`organizations.fiscal_profile`), checked by the market's own rule for those fields
   * (`markets/cl/identity.ts`). The giro was read from the company's industry — a product field
   * about which screens to show, written as an empty `GiroEmis` when unset — and the activity code
   * from a second copy on the e-invoicing settings that nothing kept equal to the first (L-8b3c).
   */
  private issuerOf(organization: Pick<OrganizationFiscalIdentity, 'taxpayerKind'> & Pick<OrganizationIssuerParticulars, 'fiscalProfile'>): SiiIssuer {
    const problems = validateFiscalFields('CL', organization.taxpayerKind ?? undefined, organization.fiscalProfile ?? {});
    const giro = organization.fiscalProfile?.['giro']?.trim();
    const activityCode = organization.fiscalProfile?.['codigoActividadEconomica']?.trim();
    if (!giro || problems.some((problem) => problem.key === 'giro')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.giro');
    }
    if (!activityCode || problems.some((problem) => problem.key === 'codigoActividadEconomica')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.acteco');
    }
    return { giro, activityCode };
  }

  /**
   * `DirOrigen` and `CmnaOrigen`, obligatory on a factura (Formato DTE v2.5, fields 44 and 45): the
   * company's own address and its comuna — the locality of a Chilean
   * address (`markets/cl/profile.ts`). The comuna was a second field of the e-invoicing settings,
   * beside an address read from the company, and the address was written empty when there was none.
   * `CiudadOrigen` is optional, and written when the settings state it.
   */
  private originOf(organization: Pick<OrganizationIssuerParticulars, 'address' | 'city'>, city: string | null): SiiOrigin {
    const address = organization.address?.trim() ?? '';
    const comuna = organization.city?.trim() ?? '';
    if (!address || [...address].length > ORIGIN_ADDRESS_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_address', { maxLength: ORIGIN_ADDRESS_MAX });
    }
    if (!comuna || [...comuna].length > ORIGIN_COMUNA_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_commune', { maxLength: ORIGIN_COMUNA_MAX });
    }
    const stated = city?.trim() || null;
    if (stated && [...stated].length > ORIGIN_CITY_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_city', { maxLength: ORIGIN_CITY_MAX });
    }
    return { address, comuna, city: stated };
  }

  /** It asks the SII what it holds before resending what may be there (`QueryEstDte`, F-48). */
  readonly reconcilesBeforeResend = true;

  /** The SII's TRACKID: the number `DTEUpload` gave the envío. */
  isAuthorityHandle(handle: string): boolean {
    return /^\d{1,15}$/.test(handle);
  }

  /**
   * The longest a transmission can take: the handshake (seed and token) and, at worst, the wait for
   * another instance's; the lookup and the upload; and once, a token the SII stopped honouring
   * renewed (seed and token) and its request made again.
   */
  maxExchangeMs(): number {
    return this.siiConfig.httpTimeoutMs * 7 + SiiAuthService.HANDSHAKE_LOCK_MS;
  }

  /** Where this process actually sends the company's documents: Maullín or Palena. */
  async effectiveEnvironment(organizationId: string): Promise<string> {
    return fiscalEnvironmentOfSii(await this.siiConfig.environmentFor(organizationId));
  }

  /** The refused credentials were fixed at the SII: the refusal it remembers is forgotten. */
  async credentialsFixed(organizationId: string): Promise<void> {
    await this.auth.forgetRefusal(organizationId);
  }

  /**
   * The SII's channel is the taxpayer's certificate, and its carátula the company's resolution: the
   * services are the SII's own, resolved from the environment, so there is no endpoint to configure.
   */
  async isTransmissionConfigured(context: Pick<FiscalRegimeContext, 'organizationId' | 'manager'>): Promise<boolean> {
    const certificate = await context.manager.findOne(SigningCertificate, {
      where: { organizationId: context.organizationId, regime: certificateRegimeFor(this.countryCode), isActive: true },
    });
    if (!certificate) return false;
    return resolutionOf(await this.settingsOf(context.manager, context.organizationId, 'CL')) !== null;
  }

  /**
   * Send the DTE to the SII, in an envío, and say what the SII answered — or that nobody knows.
   *
   * Each step only moves towards certainty, as the DGII's do:
   *
   *  1. The envío: the DTE as it was sealed, in an `EnvioDTE` whose carátula names the company, the
   *     certificate's holder and the company's resolution, signed over `SetDTE` and checked against
   *     `EnvioDTE_v10.xsd`. What it refuses is the document's fault, named before anything is sent.
   *  2. A token (`SiiSession`). Failing to get one sends nothing: the document is owed.
   *  3. If an earlier transmission may have reached the SII, ask it first (`QueryEstDte`): adopt the
   *     DTE it holds, send only on its conclusive «not received», and answer `UNKNOWN` when it cannot
   *     be asked — never send blind.
   *  4. Upload. `STATUS 0` is a received envío, not an accepted DTE: `PENDING`, with its TRACKID.
   *     A refusal of who sends or for whom is the configuration's; a file the SII did not take is
   *     owed; a failure that may have reached it is `UNKNOWN`.
   */
  async transmit(document: SealedFiscalDocument, context: FiscalRegimeContext): Promise<FiscalTransmissionResult> {
    const facts = factsOf(document.payload);
    const label = `DTE ${siiDocumentKey(facts.documentType, facts.folio)}`;
    const { senderRut, certificate } = await this.sender(context);
    const resolution = resolutionOf(await this.settingsOf(context.manager, context.organizationId, 'CL'));
    if (!resolution) throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.issuer_resolution');
    const organization = await this.organizationOf(context);
    const envio = await this.envioOf(document.payload, facts, senderRut, resolution, certificate, organization.timezone);

    const session = new SiiSession(this.auth, context.organizationId, certificate);
    try {
      await session.current();
    } catch (error) {
      // Nothing about the document left this process: it is owed, not uncertain.
      return this.notSent(error, label, { step: 'autenticacion' });
    }

    const reconciled = await this.reconcile(context, session, facts, senderRut, label);
    if (reconciled.decided) return reconciled.decided;

    let receipt: Awaited<ReturnType<SiiTransportService['upload']>>;
    try {
      receipt = await session.call((token) =>
        this.transport.upload(context.organizationId, token, {
          senderRut,
          companyRut: facts.issuerRut,
          fileName: `EnvioDTE-${siiDocumentKey(facts.documentType, facts.folio)}.xml`,
          document: latin1Bytes(envio),
        }),
      );
    } catch (error) {
      return this.sendFailed(error, label, reconciled.evidence);
    }
    return this.received(receipt, label, reconciled.evidence);
  }

  /**
   * Ask the SII what became of an envío (`QueryEstUp`), and of the DTE in it.
   *
   * An envío is checked in stages — schema, signature, carátula — before its DTE are; until it is
   * processed (`EPR`) it is pending. Rejected at one of those stages, nothing in it was filed, and
   * the DTE is the one to correct and send again. Processed, its counts say what became of its one
   * DTE; a rejected DTE is then asked about by its data (`QueryEstDte`), because the SII rejects a
   * folio it already holds — from an earlier envío, the one a lost answer hid — and that document
   * is the one to adopt, not a rejection to record.
   */
  async checkStatus(trackingId: string, context: FiscalRegimeContext): Promise<FiscalTransmissionResult> {
    const { senderRut, certificate } = await this.sender(context);
    const session = new SiiSession(this.auth, context.organizationId, certificate);
    const facts = context.sealed ? factsOf(context.sealed.payload) : null;
    const label = facts ? `DTE ${siiDocumentKey(facts.documentType, facts.folio)}` : `Track ID ${trackingId}`;

    if (!this.isAuthorityHandle(trackingId)) {
      // No TRACKID to ask by: what the SII holds of the document itself, or a person's look.
      const evidence = { status: { handle: trackingId, isTrackId: false } };
      if (!facts) return this.unknown(label, 'einvoicing.cl.tracking_id_not_found', { evidence, delivery: FiscalDelivery.DELIVERED, requiresReview: true });
      return this.confirmed(await this.documentState(context, session, facts, senderRut), null, label, evidence);
    }

    const companyRut = facts?.issuerRut ?? siiRut((await this.organizationOf(context)).taxId);
    if (!companyRut) throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');
    const state = await session.call((token) => this.transport.uploadStatus(context.organizationId, token, { companyRut, trackId: trackingId }));
    const evidence = { status: { service: 'QueryEstUp', trackId: trackingId, estado: state.estado, errCode: state.errCode, counts: state.counts } };
    const words = state.glosa ? [state.glosa] : [];

    if (ENVIO_IN_PROCESS.has(state.estado)) {
      return { status: 'PENDING', trackingId, messages: [], raw: state.raw, delivery: FiscalDelivery.DELIVERED, evidence };
    }
    const rejectedAt = ENVIO_REJECTED[state.estado];
    if (rejectedAt !== undefined) {
      // Rejected before its DTE were reviewed: nothing in it was filed, the folio included.
      return {
        status: 'REJECTED',
        trackingId,
        messages: words,
        ...(rejectedAt ? { notice: { messageKey: rejectedAt } } : {}),
        sequenceConsumed: false,
        raw: state.raw,
        delivery: FiscalDelivery.DELIVERED,
        evidence,
      };
    }
    if (state.estado === 'EPR') return this.processed(state, trackingId, facts, context, session, senderRut, label, evidence);
    if (state.estado === '-11' && state.errCode === '1') {
      // A TRACKID the SII does not know as the company's is not a rejection of the document.
      return this.unknown(label, 'einvoicing.cl.tracking_id_not_found', {
        evidence,
        delivery: FiscalDelivery.DELIVERED,
        requiresReview: true,
        messages: words,
        raw: state.raw,
      });
    }
    // An answer that is an error of the SII's (`-1` … `-14`): the question was not answered.
    throw new SiiTransportError(
      'einvoicing.transport.authority_unreachable',
      FiscalDelivery.DELIVERED,
      null,
      `QueryEstUp ESTADO ${state.estado}${state.glosa ? `: ${state.glosa}` : ''}`,
    );
  }

  loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate> {
    return this.certificateFor(context, this.regime, 'einvoicing.missing.cl.certificate');
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  /**
   * The certificate that signs the envío and obtains the token, and who it was issued to: the
   * `RutEnvia` of the carátula and the `rutSender` of the upload, the person the SII authenticates
   * and checks is authorised to send the company's documents. Read from the certificate's row, where
   * its upload recorded it (`assessCertificate`), not parsed again from the certificate.
   */
  private async sender(context: FiscalRegimeContext): Promise<{ senderRut: string; certificate: LoadedCertificate }> {
    const stored = await this.activeCertificate(context, this.regime, 'einvoicing.missing.cl.certificate');
    const senderRut = siiRut(stored.holderTaxId);
    if (!senderRut) throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.certificate');
    return { senderRut, certificate: await this.vault.load(stored) };
  }

  /** The envío that carries the DTE, signed over `SetDTE` and checked against `EnvioDTE_v10.xsd`. */
  private async envioOf(
    dte: string,
    facts: SiiDteFacts,
    senderRut: string,
    resolution: SiiIssuerResolution,
    certificate: LoadedCertificate,
    timeZone: string,
  ): Promise<string> {
    let unsigned: string;
    try {
      unsigned = siiEnvelope({
        issuerRut: facts.issuerRut,
        senderRut,
        resolution,
        // `TmstFirmaEnv`: the company's clock, when the envío is signed — now, on every attempt.
        signedAt: isoLocalTimestamp(timeZone),
        documents: [{ documentType: facts.documentType, dte }],
      });
    } catch (error) {
      throw documentRefused('EnvioDTE_v10.xsd', error);
    }
    const signed = this.signatures.signSha1ById(unsigned, certificate, { appendTo: 'EnvioDTE', elementId: SII_ENVELOPE_ID });
    await this.schema.assertValid(signed, 'EnvioDTE_v10.xsd');
    return signed;
  }

  /** Whether an earlier transmission of this document may have reached the SII. */
  private possiblyDelivered(context: FiscalRegimeContext): boolean {
    return context.priorDelivery ? context.priorDelivery === 'POSSIBLY_DELIVERED' : context.attempt > 1;
  }

  /**
   * Before sending a DTE an earlier transmission may have delivered, ask the SII whether it holds it,
   * by its data (`QueryEstDte`). Every answer is kept as evidence.
   *
   * - Nothing may have been delivered before: no question, send.
   * - The SII holds it (`DOK`, or a note already modified or annulled it): adopted, nothing is sent.
   * - The SII has not received it (`FAU`, `FNA`): conclusive, send.
   * - It holds this folio with other data, or annulled: a person looks; nothing is sent.
   * - The company is not authorised: the configuration's, as a refusal of credentials.
   * - The question could not be put, or was answered with an error: `UNKNOWN`, asked again later.
   */
  private async reconcile(
    context: FiscalRegimeContext,
    session: SiiSession,
    facts: SiiDteFacts,
    consultantRut: string,
    label: string,
  ): Promise<{ decided?: FiscalTransmissionResult; evidence: Record<string, unknown> }> {
    if (!this.possiblyDelivered(context)) return { evidence: { priorDelivery: context.priorDelivery ?? 'NONE' } };
    let state: SiiDocumentState;
    try {
      state = await this.documentState(context, session, facts, consultantRut);
    } catch (error) {
      if (error instanceof SiiCredentialsRefusedError || error instanceof SiiSessionRefusedError) {
        return { decided: this.notSent(error, label, { step: 'QueryEstDte' }), evidence: {} };
      }
      this.logger.warn({ event: 'sii_lookup_failed' }, `${label}: no se pudo consultar si el SII ya lo tiene; no se reenvía a ciegas.`);
      const evidence = { lookup: { service: 'QueryEstDte', answered: false, error: failureEvidence(error) } };
      return { decided: this.unknown(label, 'einvoicing.cl.lookup_failed', { evidence, delivery: FiscalDelivery.NOT_DELIVERED }), evidence };
    }
    const evidence = { lookup: { service: 'QueryEstDte', answered: true, estado: state.estado, errCode: state.errCode } };
    const answer = documentAnswer(state.estado);
    if (answer === 'NOT_HELD') return { evidence };
    if (answer === 'ERROR') {
      return {
        decided: this.unknown(label, 'einvoicing.cl.lookup_failed', {
          evidence,
          delivery: FiscalDelivery.NOT_DELIVERED,
          messages: wordsOf(state),
          raw: state.raw,
        }),
        evidence,
      };
    }
    // Nothing was sent in this attempt: whatever is decided here is the SII's own record.
    return { decided: this.confirmed(state, null, label, evidence, FiscalDelivery.NOT_DELIVERED), evidence };
  }

  /** What the SII holds of this DTE, asked by the data of the DTE sent. */
  private documentState(
    context: FiscalRegimeContext,
    session: SiiSession,
    facts: SiiDteFacts,
    consultantRut: string,
  ): Promise<SiiDocumentState> {
    return session.call((token) =>
      this.transport.documentStatus(context.organizationId, token, {
        consultantRut,
        companyRut: facts.issuerRut,
        buyerRut: facts.buyerRut,
        documentType: facts.documentType,
        folio: facts.folio,
        issueDate: facts.issueDate,
        total: facts.total,
      }),
    );
  }

  /**
   * What the SII's answer about the DTE itself decides, once it answered (`QueryEstDte`): the one
   * reading for a reconciliation before sending and for the confirmation of a rejection.
   * `rejectedTrackingId` is the envío the SII rejected the DTE in, when it is a confirmation.
   */
  private confirmed(
    state: SiiDocumentState,
    rejectedTrackingId: string | null,
    label: string,
    evidence: Record<string, unknown>,
    delivery: FiscalDelivery = FiscalDelivery.DELIVERED,
  ): FiscalTransmissionResult {
    switch (documentAnswer(state.estado)) {
      case 'HELD':
        this.logger.log(`${label}: el SII ya lo tiene (${state.estado}); se adopta.`);
        return {
          status: 'ACCEPTED',
          messages: [],
          notice: { messageKey: 'einvoicing.cl.adopted_existing_document', params: { state: state.estado } },
          raw: state.raw,
          delivery,
          evidence,
        };
      case 'NOT_HELD':
        // Asked after a rejection: the SII does not hold the DTE, so the rejection is the verdict.
        return {
          status: 'REJECTED',
          trackingId: rejectedTrackingId,
          messages: wordsOf(state),
          notice: { messageKey: 'einvoicing.cl.document_rejected', params: { trackingId: rejectedTrackingId ?? '—' } },
          // A DTE the SII rejected did not spend its folio: the corrected document is sent with it.
          sequenceConsumed: false,
          raw: state.raw,
          delivery,
          evidence,
        };
      case 'OTHER_DATA':
        return this.unknown(label, 'einvoicing.cl.held_with_other_data', { evidence, delivery, requiresReview: true, messages: wordsOf(state), raw: state.raw });
      case 'ANNULLED':
        return this.unknown(label, 'einvoicing.cl.document_annulled_at_sii', { evidence, delivery, requiresReview: true, messages: wordsOf(state), raw: state.raw });
      case 'COMPANY_NOT_AUTHORIZED':
        return this.configurationRefused('einvoicing.cl.company_not_authorized', wordsOf(state), evidence, state.raw);
      case 'ERROR':
        // The SII answered the question with an error of its own: not an answer, asked again.
        throw new SiiTransportError(
          'einvoicing.transport.authority_unreachable',
          delivery,
          null,
          `QueryEstDte ESTADO ${state.estado}${state.glosaErr ? `: ${state.glosaErr}` : ''}`,
        );
    }
  }

  /**
   * An envío the SII processed: its counts say what became of its one DTE. The SII's manual does not
   * say whether `REPAROS` are counted among `ACEPTADOS`, so the reading holds either way; counts
   * that fit no reading of one DTE are a person's to look at, never a verdict guessed.
   */
  private async processed(
    state: SiiUploadState,
    trackingId: string,
    facts: SiiDteFacts | null,
    context: FiscalRegimeContext,
    session: SiiSession,
    consultantRut: string,
    label: string,
    evidence: Record<string, unknown>,
  ): Promise<FiscalTransmissionResult> {
    const counts = state.counts;
    const coherent =
      counts !== null &&
      counts.informados === 1 &&
      counts.rechazados <= 1 &&
      counts.rechazados + counts.aceptados + counts.reparos >= 1 &&
      (counts.rechazados === 0 || counts.aceptados + counts.reparos === 0);
    if (!counts || !coherent) {
      return this.unknown(label, 'einvoicing.cl.envio_counts_unreadable', {
        evidence,
        delivery: FiscalDelivery.DELIVERED,
        requiresReview: true,
        raw: state.raw,
      });
    }
    if (counts.rechazados === 0) {
      return {
        status: counts.reparos > 0 ? 'ACCEPTED_WITH_OBSERVATIONS' : 'ACCEPTED',
        trackingId,
        messages: [],
        raw: state.raw,
        delivery: FiscalDelivery.DELIVERED,
        evidence,
      };
    }
    if (!facts) {
      // Without the DTE sent there is nothing to ask the SII by; the rejection is not confirmed.
      return this.unknown(label, 'einvoicing.cl.rejection_unconfirmed', { evidence, delivery: FiscalDelivery.DELIVERED, requiresReview: true, raw: state.raw });
    }
    const document = await this.documentState(context, session, facts, consultantRut);
    return this.confirmed(document, trackingId, label, {
      ...evidence,
      confirmation: { service: 'QueryEstDte', estado: document.estado, errCode: document.errCode },
    });
  }

  /** What `DTEUpload` answered, by its `STATUS` (*Envío automático de DTE*, annex 3). */
  private received(
    receipt: Awaited<ReturnType<SiiTransportService['upload']>>,
    label: string,
    before: Record<string, unknown>,
  ): FiscalTransmissionResult {
    const evidence = { ...before, send: { status: receipt.status, trackId: receipt.trackId, timestamp: receipt.timestamp } };
    switch (receipt.status) {
      case 0:
        if (!receipt.trackId) {
          return this.unknown(label, 'einvoicing.cl.received_without_tracking_id', { evidence, delivery: FiscalDelivery.DELIVERED, raw: receipt.raw, httpStatus: receipt.httpStatus });
        }
        // A received envío, not an accepted DTE: the verdict is asked for by its TRACKID.
        return { status: 'PENDING', trackingId: receipt.trackId, messages: [], raw: receipt.raw, delivery: FiscalDelivery.DELIVERED, httpStatus: receipt.httpStatus, evidence };
      case 1:
        return this.configurationRefused('einvoicing.cl.sender_not_authorized', [], evidence, receipt.raw);
      case 6:
        return this.configurationRefused('einvoicing.cl.company_not_authorized', [], evidence, receipt.raw);
      case 8:
        return this.configurationRefused('einvoicing.cl.envelope_signature_refused', [], evidence, receipt.raw);
      case 2:
      case 3:
      case 9:
        // The SII did not take the file: nothing was filed, and the document is owed.
        this.logger.warn({ event: 'sii_upload_not_taken', status: receipt.status }, `${label}: el SII no tomó el envío (STATUS ${receipt.status}).`);
        return {
          status: 'CONTINGENCY',
          messages: [],
          notice:
            receipt.status === 9
              ? { messageKey: 'einvoicing.cl.reception_blocked' }
              : { messageKey: 'einvoicing.cl.upload_incomplete', params: { status: receipt.status } },
          raw: receipt.raw,
          delivery: FiscalDelivery.NOT_DELIVERED,
          httpStatus: receipt.httpStatus,
          evidence,
        };
      case 7:
        // The envío failed the SII's schema: nothing in it was filed, and its words say why.
        return {
          status: 'REJECTED',
          messages: receipt.errors,
          ...(receipt.errors.length === 0
            ? { notice: { messageKey: 'einvoicing.transport.refused_without_reasons', params: { detail: 'DTEUpload STATUS 7' } } }
            : {}),
          sequenceConsumed: false,
          raw: receipt.raw,
          delivery: FiscalDelivery.DELIVERED,
          httpStatus: receipt.httpStatus,
          evidence,
        };
      default:
        // «Error interno»: the SII answered without saying whether it stored the file.
        return this.unknown(label, 'einvoicing.cl.upload_outcome_unknown', {
          evidence,
          delivery: FiscalDelivery.DELIVERED,
          raw: receipt.raw,
          httpStatus: receipt.httpStatus,
          params: { status: receipt.status },
        });
    }
  }

  /** The upload failed: owed if it certainly never arrived, `UNKNOWN` otherwise. */
  private sendFailed(error: unknown, label: string, evidence: Record<string, unknown>): FiscalTransmissionResult {
    if (error instanceof SiiCredentialsRefusedError || error instanceof SiiSessionRefusedError) {
      return this.notSent(error, label, { ...evidence, step: 'DTEUpload' });
    }
    if (deliveryOf(error) === FiscalDelivery.NOT_DELIVERED) return this.notSent(error, label, { ...evidence, step: 'DTEUpload' });
    return this.unknown(label, 'einvoicing.cl.send_outcome_unknown', {
      delivery: FiscalDelivery.UNKNOWN,
      httpStatus: error instanceof SiiTransportError ? error.httpStatus : null,
      evidence: { ...evidence, send: { error: failureEvidence(error) } },
    });
  }

  /** The SII refused who sends, for whom or with what: the configuration's, stopping the exchange. */
  private configurationRefused(
    messageKey: string,
    messages: string[],
    evidence: Record<string, unknown>,
    raw: unknown,
  ): FiscalTransmissionResult {
    this.logger.warn({ event: 'sii_configuration_refused', reason: messageKey }, `El SII rechazó la configuración de la empresa (${messageKey}).`);
    return {
      status: 'NOT_CONFIGURED',
      messages,
      notice: { messageKey },
      raw,
      credentialsRefused: true,
      delivery: FiscalDelivery.NOT_DELIVERED,
      evidence,
    };
  }

  /** The document's fate at the SII is not known; see `FiscalTransmissionResult.status`. */
  private unknown(
    label: string,
    messageKey: string,
    options: {
      evidence: Record<string, unknown>;
      delivery: FiscalDelivery;
      requiresReview?: boolean;
      messages?: string[];
      raw?: unknown;
      httpStatus?: number | null;
      params?: Record<string, unknown>;
    },
  ): FiscalTransmissionResult {
    this.logger.warn({ event: 'sii_outcome_unknown', reason: messageKey }, `${label}: resultado desconocido (${messageKey}); no se reenvía a ciegas.`);
    return {
      status: 'UNKNOWN',
      messages: [...(options.messages ?? [])],
      notice: { messageKey, ...(options.params ? { params: options.params } : {}) },
      raw: options.raw ?? null,
      delivery: options.delivery,
      httpStatus: options.httpStatus ?? null,
      evidence: { ...options.evidence, reason: messageKey },
      requiresReview: options.requiresReview ?? false,
    };
  }

  /**
   * Nothing about the document reached the SII in this attempt: it is owed (`CONTINGENCY`), or the
   * SII refused the taxpayer's credentials — a configuration to fix, reported with the SII's words.
   */
  private notSent(error: unknown, label: string, evidence: Record<string, unknown>): FiscalTransmissionResult {
    if (error instanceof SiiCredentialsRefusedError) {
      this.logger.warn({ event: 'sii_credentials_refused' }, `${label}: el SII rechazó las credenciales — ${error.authorityMessages.join(' · ')}`);
      return {
        status: 'NOT_CONFIGURED',
        messages: [...error.authorityMessages],
        notice: { messageKey: error.messageKey, params: { detail: citedAuthorityMessages('CL', error.authorityMessages) } },
        raw: null,
        credentialsRefused: true,
        delivery: FiscalDelivery.NOT_DELIVERED,
        evidence,
      };
    }
    if (error instanceof SiiSessionRefusedError) {
      // The SII answered, twice, and refused a token it had just issued: a configuration to look at.
      this.logger.warn({ event: 'sii_session_refused' }, `${label}: el SII rechazó una sesión recién emitida — ${error.detail}`);
      return {
        status: 'NOT_CONFIGURED',
        messages: [],
        notice: { messageKey: error.messageKey },
        raw: null,
        delivery: FiscalDelivery.NOT_DELIVERED,
        evidence: { ...evidence, error: failureEvidence(error) },
      };
    }
    const messageKey = (error as { messageKey?: unknown })?.messageKey;
    this.logger.warn({ event: 'sii_not_sent' }, `${label} en contingencia: ${(error as Error)?.message ?? String(error)}`);
    return {
      status: 'CONTINGENCY',
      // Nothing reached the SII, so it said nothing: why the document is owed is ours to say.
      messages: [],
      notice: {
        messageKey: typeof messageKey === 'string' && /^einvoicing\.[a-z_.]+$/.test(messageKey) ? messageKey : 'einvoicing.transport.authority_unreachable',
      },
      raw: null,
      delivery: FiscalDelivery.NOT_DELIVERED,
      httpStatus: error instanceof SiiTransportError ? error.httpStatus : null,
      evidence: { ...evidence, error: failureEvidence(error) },
    };
  }
}

/** `QueryEstUp` states of an envío still being reviewed: schema, signature and carátula checked, or in process. */
const ENVIO_IN_PROCESS = new Set(['SOK', 'CRT', 'FOK', 'PDR']);

/**
 * `QueryEstUp` states of an envío rejected before its DTE were reviewed, with what the reader is told
 * beyond the SII's words: by its schema (`RSC`) the words suffice; by its signature (`RFR`) or its
 * carátula (`RCT`) the fix is the company's configuration, not the document.
 */
const ENVIO_REJECTED: Readonly<Record<string, string | null>> = {
  RSC: null,
  RFR: 'einvoicing.cl.envio_signature_rejected',
  RCT: 'einvoicing.cl.caratula_rejected',
};

/** `QueryEstDte` states of a DTE the SII received that a note later modified or annulled. */
const MODIFIED_BY_NOTE = new Set(['TMD', 'TMC', 'MMD', 'MMC', 'AND', 'ANC']);

type DocumentAnswer = 'HELD' | 'NOT_HELD' | 'OTHER_DATA' | 'ANNULLED' | 'COMPANY_NOT_AUTHORIZED' | 'ERROR';

/** What `QueryEstDte`'s state says of the DTE (*Consulta de estado de DTE*, 3.4). */
function documentAnswer(estado: string): DocumentAnswer {
  if (estado === 'DOK' || MODIFIED_BY_NOTE.has(estado)) return 'HELD';
  if (estado === 'FAU' || estado === 'FNA') return 'NOT_HELD';
  if (estado === 'DNK') return 'OTHER_DATA';
  if (estado === 'FAN') return 'ANNULLED';
  if (estado === 'EMP') return 'COMPANY_NOT_AUTHORIZED';
  return 'ERROR';
}

/** The SII's own words in an answer about a DTE. */
function wordsOf(state: SiiDocumentState): string[] {
  return [state.glosaErr ?? state.glosa].filter((text): text is string => Boolean(text));
}

/** The company's resolution, when its settings state it: both parts, or none (`assertIssuerResolution`). */
function resolutionOf(settings: FiscalRegimeSettings | null): SiiIssuerResolution | null {
  const number = settings?.issuerResolutionNumber ?? null;
  const date = settings?.issuerResolutionDate ?? null;
  return number !== null && date !== null ? { number: Number(number), date: String(date).slice(0, 10) } : null;
}

/** The facts of the DTE sealed; one that lacks them is a document the SII cannot take. */
function factsOf(dte: string): SiiDteFacts {
  try {
    return dteFacts(dte);
  } catch (error) {
    throw documentRefused('DTE_v10.xsd', error);
  }
}

/** A document the SII's format refuses, named as one before anything is sent. */
function documentRefused(schema: string, error: unknown): FiscalDocumentRefusedError {
  return new FiscalDocumentRefusedError([
    {
      field: schema.replace(/_v10\.xsd$/, ''),
      messageKey: 'einvoicing.cl.document_fails_sii_schema',
      params: { schema, detail: (error as Error)?.message ?? String(error) },
    },
  ]);
}
