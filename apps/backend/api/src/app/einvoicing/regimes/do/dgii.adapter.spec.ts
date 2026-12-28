import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { ServiceUnavailableException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { InvoiceType } from '@virtex/shared/types';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { AuthorityServiceNotOfferedError, FiscalCredentialsRefusedError, FiscalRegimeContext } from '../fiscal-regime.types';
import { DgiiRegimeAdapter } from './dgii.adapter';
import { DgiiTransportError } from './dgii-delivery';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import type { EcfBuildContext } from './ecf-xml-builder.service';

/**
 * The Dominican regime as an adapter of the one pipeline.
 *
 * The document's own content is `ecf-xml-builder.spec.ts`'s subject and the DGII's rules are
 * `ecf-validator.service`'s; what is checked here is what the adapter adds around them, which is
 * what the second pipeline used to do and what a regime must never get wrong:
 *
 * - the order: build and validate BEFORE a signature is spent, seal before anything is sent;
 * - the código de seguridad and the QR of the representación impresa, derived from the SIGNED
 *   document, so what the DGII's portal resolves is what was transmitted;
 * - an outage is a contingency — the comprobante is issued and owed — and never a rejection;
 * - from the second attempt on, ask the DGII whether it already holds the e-NCF instead of
 *   transmitting it twice, which is how one sale ends with two fiscal documents;
 * - the DGII's three verdicts, including «Aceptado Condicional», which is neither of the other two.
 *
 * Nothing leaves this process: the signer, the transport and the DGII's endpoints are doubles.
 */
describe('the DGII regime, as an adapter', () => {
  /** The issuer, as the organizations module stores it. By shape, not by class: the entity belongs
   *  to another module and a spec of this one may not import it (verify:boundaries). */
  const ORGANIZATION = {
    id: 'org-1',
    legalName: 'QA Emisora SRL',
    taxId: '131246753',
    timezone: 'America/Santo_Domingo',
    country: 'DO',
    fiscalProfile: {},
  };

  /** The comprobante as the builder serialises it: the fields the QR quotes, and no signature. */
  const UNSIGNED_XML = [
    '<ECF><Encabezado><IdDoc><TipoeCF>31</TipoeCF><eNCF>E310000000007</eNCF></IdDoc>',
    '<Emisor><RNCEmisor>131246753</RNCEmisor></Emisor>',
    '<Comprador><RNCComprador>101010632</RNCComprador></Comprador>',
    '<FechaEmision>09-11-2026</FechaEmision>',
    '<Totales><MontoTotal>1180.00</MontoTotal></Totales></Encabezado>',
    '<FechaHoraFirma>09-11-2026 14:05:31</FechaHoraFirma></ECF>',
  ].join('');
  const SIGNED_XML = UNSIGNED_XML.replace('</ECF>', '<Signature/></ECF>');

  const invoice = (overrides: Partial<Invoice> = {}): Invoice =>
    ({
      id: 'inv-1',
      organizationId: 'org-1',
      fiscalNumber: 'E310000000007',
      fiscalDocumentType: 'E31',
      invoiceNumber: 'FAC-000007',
      issueDate: '2026-11-09',
      dueDate: '2026-11-09',
      currencyCode: 'DOP',
      paymentMethod: 'CASH',
      type: InvoiceType.INVOICE,
      tax: 180,
      total: 1180,
      lineItems: [],
      // What the comprobante declared when it was issued (F-06).
      fiscalAttributes: { tipoIngreso: '01' },
      ...overrides,
    }) as unknown as Invoice;

  /**
   * The rows the adapter reads: the issuer, its settings and its active DGII certificate.
   *
   * Dispatched by the entity's NAME rather than by its class, so this spec needs no import of
   * another module's entities — the same reason the integration specs ask for repositories by name.
   */
  const manager = (certificate: Partial<SigningCertificate> | null = { id: 'cert-1', isActive: true }) =>
    ({
      findOne: jest.fn(async (entity: unknown) => {
        switch (typeof entity === 'function' ? entity.name : String(entity)) {
          case 'Organization':
            return ORGANIZATION;
          case 'OrganizationSettings':
            return { baseCurrency: 'DOP' };
          case 'SigningCertificate':
            return certificate;
          default:
            return null;
        }
      }),
      // The ITBIS in force on the date the document taxes, as `statutory_tax_rates` keeps it: this
      // table has a change of law in it, so that a test can tell one date from another.
      query: jest.fn(async (_sql: string, [, date]: [string, string]) => [
        { code: 'ITBIS_GENERAL', general: true, rate: date < '2026-01-01' ? '17.00' : '18.00', inForce: true },
        { code: 'ITBIS_REDUCED', general: false, rate: '16.00', inForce: true },
      ]),
    }) as unknown as EntityManager;

  function build(options: {
    send?: jest.Mock;
    trackIds?: jest.Mock;
    status?: jest.Mock;
    token?: jest.Mock;
    validate?: jest.Mock;
    schema?: jest.Mock;
    montoTotal?: jest.Mock;
    declaredAmounts?: jest.Mock;
    certificate?: Partial<SigningCertificate> | null;
    attempt?: number;
  } = {}) {
    const calls: string[] = [];
    const validator = {
      assertValid: options.validate ?? jest.fn(() => calls.push('validate')),
    };
    const schema = {
      assertValidUnsigned: options.schema ?? jest.fn(async () => calls.push('schema')),
    };
    const builder = {
      montoTotal: options.montoTotal ?? jest.fn(() => 1180),
      // What the comprobante would declare: the invoice's own 1180 with its 180 of ITBIS (I-01).
      declaredAmounts:
        options.declaredAmounts ??
        jest.fn(() => ({
          dop: { montoTotal: 1180, totalItbis: 180 },
          documentCurrency: { montoTotal: 1180, totalItbis: 180 },
        })),
      buildRfce: jest.fn((_ctx: unknown, code: string) =>
        `<RFCE><Encabezado><Totales><MontoTotal>1180.00</MontoTotal></Totales><CodigoSeguridadeCF>${code}</CodigoSeguridadeCF></Encabezado></RFCE>`,
      ),
      build: jest.fn(() => {
        calls.push('build');
        return UNSIGNED_XML;
      }),
    };
    const signer = {
      // Echoes what it was given, as a signature does: the sealed document is the built one.
      sign: jest.fn((xml: string) => {
        calls.push('sign');
        return xml.replace(/<\/(ECF|RFCE)>$/, '<Signature/></$1>');
      }),
      securityCode: jest.fn(() => 'A1B2C3'),
    };
    const transport = {
      sendEcf: options.send ?? jest.fn(async () => ({ trackId: 'trk-1', estado: 'Aceptado', mensajes: [], raw: {} })),
      queryTrackIds: options.trackIds ?? jest.fn(async () => []),
      queryStatus: options.status ?? jest.fn(async () => ({ estado: 'EnProceso', mensajes: [], raw: {} })),
      sendConsumoSummary: jest.fn(async () => ({ estado: 'Aceptado', mensajes: [], raw: { codigo: 1 } })),
      queryConsumoSummary: jest.fn(async () => ({ estado: 'Aceptado Condicional', mensajes: ['obs'], raw: {} })),
      // The context's environment is certification (its addresses below), where no status query is published.
      offers: jest.fn(async () => ({ offered: false, environment: 'CerteCF' })),
      queryEcfValidity: jest.fn(),
    };
    const adapter = new DgiiRegimeAdapter(
      { load: jest.fn(() => ({ privateKeyPem: '', certificatePem: '' })) } as never,
      signer as never,
      builder as never,
      validator as never,
      { getToken: options.token ?? jest.fn(async () => 'token'), invalidate: jest.fn(async () => undefined) } as never,
      transport as never,
      { endpointsFor: jest.fn(async () => ({ timbre: 'https://ecf.dgii.gov.do/certecf/consultatimbre', timbreConsumo: 'https://fc.dgii.gov.do/certecf/consultatimbrefc' })) } as never,
      // What the DGII receives ABOUT documents; none of these cases declares one.
      {} as never,
      {} as never,
      schema as never,
    );
    const context: FiscalRegimeContext = {
      invoice: invoice(),
      organizationId: 'org-1',
      manager: manager(options.certificate),
      attempt: options.attempt ?? 1,
    };
    return { adapter, context, calls, builder, signer, transport, validator, schema };
  }

  describe('the ITBIS a comprobante is written with (audit 2026-12-27, FU-09)', () => {
    const itbisOf = (builder: { build: jest.Mock }) => builder.build.mock.calls[0][0].itbis;

    it('is the one in force on its own date', async () => {
      const { adapter, context, builder } = build();
      await adapter.build(context);
      expect(itbisOf(builder as never)).toEqual({ general: 0.18, reduced: 0.16 });
    });

    it('is that of the sale it corrects, on a note issued after the law changed it', async () => {
      const { adapter, context, builder } = build();
      await adapter.build({
        ...context,
        invoice: invoice({ type: 'CREDIT_NOTE', fiscalNumber: 'E340000000001' } as unknown as Partial<Invoice>),
        modifies: { fiscalNumber: 'E320000000009', issuedOn: '2025-12-30', referenceCode: '3', total: 1180, reason: undefined } as never,
      });
      expect(itbisOf(builder as never)).toEqual({ general: 0.17, reduced: 0.16 });
    });
  });

  it('is the DGII regime of the Dominican market', () => {
    const { adapter } = build();
    expect(adapter.countryCode).toBe('DO');
    expect(adapter.regime).toBe('DGII e-CF');
  });

  it('asks nothing about a supplier\'s document where certification publishes no status query (R-21)', async () => {
    const getToken = jest.fn(async () => 'token');
    const { adapter, context, transport } = build({ token: getToken });

    const asked = adapter.verifyReceived('org-1', context.manager, { issuerTaxId: '130862346', documentNumber: 'E310000000124' } as never);

    await expect(asked).rejects.toBeInstanceOf(AuthorityServiceNotOfferedError);
    await expect(asked).rejects.toMatchObject({ messageKey: 'einvoicing.do.ecf_validity_not_offered_in_environment', environment: 'CerteCF' });
    // No handshake is spent on a question nobody can answer.
    expect(getToken).not.toHaveBeenCalled();
    expect(transport.queryEcfValidity).not.toHaveBeenCalled();
  });

  // QA-01: the 41, 43 and 47 a buyer issues for a purchase earn it nothing and have no TipoIngresos;
  // requiring one refused every such document before it was built.
  it('asks a sale for the income it declares, and a purchase document for none', async () => {
    const purchase = build();
    purchase.context.invoice = invoice({ fiscalDocumentType: 'E41', fiscalNumber: 'E410000000001', fiscalAttributes: {} });
    await purchase.adapter.build(purchase.context);
    expect(purchase.builder.build).toHaveBeenCalledWith(expect.objectContaining({ tipoECF: '41', tipoIngresos: undefined }));

    const sale = build();
    sale.context.invoice = invoice({ fiscalAttributes: {} });
    await expect(sale.adapter.build(sale.context)).rejects.toMatchObject({
      issues: [expect.objectContaining({ field: 'TipoIngresos', messageKey: 'einvoicing.do.document_has_no_income_type' })],
    });
  });

  it('validates the comprobante before it is built, and never signs an invalid one', async () => {
    const refusal = new Error('e-CF rejected by pre-flight validation');
    const { adapter, context, signer } = build({
      validate: jest.fn(() => {
        throw refusal;
      }),
    });

    await expect(adapter.build(context)).rejects.toBe(refusal);
    expect(signer.sign).not.toHaveBeenCalled();
  });

  it('checks the built document against the DGII XSD, and never signs one the schema refuses', async () => {
    const refusal = new Error('fails the DGII schema');
    const { adapter, context, signer, calls } = build({
      schema: jest.fn(async () => {
        throw refusal;
      }),
    });

    await expect(adapter.build(context)).rejects.toBe(refusal);
    expect(calls).toEqual(['validate', 'build']);
    expect(signer.sign).not.toHaveBeenCalled();
  });

  it('validates the rules, builds, then checks the schema — in that order', async () => {
    const { adapter, context, calls } = build();
    await adapter.build(context);
    expect(calls).toEqual(['validate', 'build', 'schema']);
  });

  describe('the comprobante declares the sale as it was recorded (audit 2026-12-13, I-01)', () => {
    it('hands the builder the ITBIS each line was charged', async () => {
      const { adapter, context, builder } = build();
      const line = { description: 'Mercancía', quantity: 40, price: 12.25, taxRate: 0.18, taxTreatment: 'TAXED', taxAmount: 2.21 };
      await adapter.build({ ...context, invoice: invoice({ lineItems: [line] as never }) });
      const ctx = (builder.build.mock.calls as unknown[][])[0][0] as EcfBuildContext;
      expect(ctx.items[0].itbisMonto).toBe(2.21);
    });

    it('refuses, before anything is signed, a comprobante whose total is not the sale’s', async () => {
      const { adapter, context, signer } = build({
        declaredAmounts: jest.fn(() => ({
          dop: { montoTotal: 1179.8, totalItbis: 179.8 },
          documentCurrency: { montoTotal: 1179.8, totalItbis: 179.8 },
        })),
      });
      await expect(adapter.build(context)).rejects.toMatchObject({
        issues: [expect.objectContaining({ messageKey: 'einvoicing.do.declared_amounts_differ_from_sale' })],
      });
      expect(signer.sign).not.toHaveBeenCalled();
    });

    it('compares in the document’s own currency, not in pesos', async () => {
      const { adapter, context } = build({
        declaredAmounts: jest.fn(() => ({
          dop: { montoTotal: 1179.95, totalItbis: 180.18 },
          documentCurrency: { montoTotal: 20.17, totalItbis: 3.08 },
        })),
      });
      await expect(
        adapter.build({ ...context, invoice: invoice({ currencyCode: 'USD', total: 20.17, tax: 3.08 } as Partial<Invoice>) }),
      ).resolves.toBeDefined();
    });
  });

  describe('delivery free of charge (F-07)', () => {
    const gift = (context: FiscalRegimeContext, overrides: Partial<Invoice> = {}) => ({
      ...context,
      invoice: invoice({
        fiscalNumber: 'E320000000002', fiscalDocumentType: 'E32',
        consideration: 'GRATUITOUS', paymentMethod: 'OTHER', ...overrides,
      }),
    });
    const builtContext = (builder: { build: jest.Mock }) => builder.build.mock.calls[0][0] as EcfBuildContext;

    it('declares TipoPago 3, with no form of payment and no deadline', async () => {
      const { adapter, context, builder } = build();
      await adapter.build(gift(context));
      const ctx = builtContext(builder);
      expect(ctx.tipoPago).toBe('3');
      expect(ctx.formasPago).toBeUndefined();
      expect(ctx.fechaLimitePago).toBeUndefined();
    });

    it('stays TipoPago 3 whatever payment method a stale row carries', async () => {
      const { adapter, context, builder } = build();
      await adapter.build(gift(context, { paymentMethod: 'CREDIT' }));
      expect(builtContext(builder)).toMatchObject({ tipoPago: '3', formasPago: undefined, fechaLimitePago: undefined });
    });

    it('a sale is still TipoPago 1 with its form of payment', async () => {
      const { adapter, context, builder } = build();
      await adapter.build(context);
      expect(builtContext(builder).tipoPago).toBe('1');
      expect(builtContext(builder).formasPago?.length).toBeGreaterThan(0);
    });
  });

  it('seals the document and derives the security code and the QR from what was signed', async () => {
    const { adapter, context } = build();

    const built = await adapter.build(context);
    expect(built).toMatchObject({ contentType: 'application/xml', documentKey: null });

    const sealed = await adapter.seal(built, { privateKeyPem: '', certificatePem: '' }, context);

    // The código de seguridad IS the document's key here: the DGII derives it from the signature.
    expect(sealed.documentKey).toBe('A1B2C3');
    // Every QR parameter is read back out of the signed document, so the portal resolves what was
    // transmitted — including the total and the signing timestamp, percent-encoded.
    expect(sealed.verificationUrl).toBe(
      'https://ecf.dgii.gov.do/certecf/consultatimbre?RncEmisor=131246753&RncComprador=101010632' +
        '&ENCF=E310000000007&FechaEmision=09-11-2026&MontoTotal=1180.00' +
        '&FechaFirma=09-11-2026%2014%3A05%3A31&CodigoSeguridad=A1B2C3',
    );
  });

  it('refuses to sign for a company with no active certificate, as a settings problem', async () => {
    const { adapter, context } = build({ certificate: null });
    await expect(adapter.loadCertificate(context)).rejects.toMatchObject({
      regime: 'DGII e-CF',
      missing: 'einvoicing.missing.do.certificate',
    });
  });

  it('refuses a certificate that has expired rather than sealing with it', async () => {
    const { adapter, context } = build({
      certificate: { id: 'cert-1', isActive: true, notAfter: new Date('2020-01-01') } as Partial<SigningCertificate>,
    });
    // Midnight UTC on 1 January is still 31 December in Santo Domingo: the day the company lived (QA-26).
    await expect(adapter.loadCertificate(context)).rejects.toMatchObject({
      messageKey: 'einvoicing.certificate.expired',
      params: { expiredOn: '2019-12-31' },
    });
  });

  it('takes the DGII’s verdict as it comes, including the third one', async () => {
    for (const [estado, status] of [
      ['Aceptado', 'ACCEPTED'],
      ['Aceptado Condicional', 'ACCEPTED_WITH_OBSERVATIONS'],
      ['Rechazado', 'REJECTED'],
      ['EnProceso', 'PENDING'],
      ['algo que la DGII no documentó', 'PENDING'],
    ] as const) {
      const { adapter, context } = build({
        send: jest.fn(async () => ({ trackId: 'trk-9', estado, mensajes: ['m'], raw: { estado } })),
      });
      const result = await adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: 'A1B2C3' }, context);
      expect(result).toMatchObject({ status, trackingId: 'trk-9', messages: ['m'] });
    }
  });

  it('keeps the code the DGII sent beside each message it keeps, from its answer', async () => {
    const raw = {
      trackId: 'trk-10',
      estado: 'Rechazado',
      mensajes: [
        { valor: 'Certificado y/o firma inválida.', codigo: 1 },
        { valor: 'El RNC Emisor no existe.', codigo: '7' },
      ],
    };
    const { adapter, context } = build({
      send: jest.fn(async () => ({ trackId: 'trk-10', estado: 'Rechazado', mensajes: ['Certificado y/o firma inválida.', 'El RNC Emisor no existe.'], raw })),
    });
    const result = await adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: 'A1B2C3' }, context);
    expect(result.messageCodes).toEqual({ 'Certificado y/o firma inválida.': '1', 'El RNC Emisor no existe.': '7' });

    // An answer that carries no code carries none on the result.
    const silent = build({ send: jest.fn(async () => ({ trackId: 'trk-11', estado: 'Rechazado', mensajes: ['m'], raw: { mensajes: ['m'] } })) });
    expect((await silent.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: 'A1B2C3' }, silent.context)).messageCodes).toBeUndefined();
  });

  describe('a failed send is classified by whether it may have reached the DGII (audit 2026-12-13, H-02)', () => {
    const sendThrowing = (error: unknown) =>
      build({
        send: jest.fn(async () => {
          throw error;
        }),
      });
    const transmit = (built: ReturnType<typeof build>) =>
      built.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: 'A1B2C3' }, built.context);

    it('calls an outage that never reached the DGII a contingency: the comprobante is issued and owed, not rejected', async () => {
      const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' });
      const result = await transmit(sendThrowing(new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.NOT_DELIVERED, null, 'ECONNREFUSED')));
      expect(result).toMatchObject({ status: 'CONTINGENCY', delivery: FiscalDelivery.NOT_DELIVERED });
      expect((await transmit(sendThrowing(refused))).status).toBe('CONTINGENCY');
    });

    describe('a token the DGII refuses (401) is renewed, not taken for an outage (QA-19)', () => {
      const tokenRefused = () => new DgiiTransportError('einvoicing.transport.authority_token_rejected', FiscalDelivery.NOT_DELIVERED, 401, 'HTTP 401');

      it('renews the token and sends again in the same attempt: the DGII’s verdict, not «En contingencia»', async () => {
        let issued = 0;
        const token = jest.fn(async (..._args: unknown[]) => `tok-${++issued}`);
        const send = jest.fn(async (_org: string, presented: string) => {
          if (presented === 'tok-1') throw tokenRefused();
          return { trackId: 'trk-2', estado: 'Aceptado', mensajes: [], raw: {} };
        });
        const built = build({ token, send });
        const result = await transmit(built);
        expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-2', delivery: FiscalDelivery.DELIVERED });
        expect(send.mock.calls.map((call) => call[1])).toEqual(['tok-1', 'tok-2']);
        // The second token came from a forced handshake, not from the cache that held the refused one.
        expect(token.mock.calls[1][2]).toBe(true);
      });

      it('a token refused again right after its renewal is a configuration to look at, never a contingency', async () => {
        const result = await transmit(sendThrowing(tokenRefused()));
        expect(result.status).toBe('NOT_CONFIGURED');
        expect(result).toMatchObject({ delivery: FiscalDelivery.NOT_DELIVERED, httpStatus: 401 });
        // Ours to say (QA-25): the DGII's words are what it said, and here it said nothing.
        expect(result.messages).toEqual([]);
        expect(result.notice).toEqual({ messageKey: 'einvoicing.transport.authority_session_refused' });
        expect(result.credentialsRefused).toBeFalsy();
      });

      it('renews for the status query too', async () => {
        let issued = 0;
        const status = jest.fn(async (_org: string, presented: string) => {
          if (presented === 'tok-1') throw tokenRefused();
          return { estado: 'Aceptado', mensajes: [], raw: {} };
        });
        const built = build({ token: jest.fn(async () => `tok-${++issued}`), status });
        await expect(built.adapter.checkStatus('trk-1', built.context)).resolves.toMatchObject({ status: 'ACCEPTED' });
        expect(status).toHaveBeenCalledTimes(2);
      });
    });

    it('a timeout is not a rejection, nor a contingency: the outcome is UNKNOWN and must be reconciled', async () => {
      const timeout = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
      const result = await transmit(sendThrowing(timeout));
      expect(result).toMatchObject({ status: 'UNKNOWN', delivery: FiscalDelivery.UNKNOWN });
      expect(result.trackingId ?? null).toBeNull();
      expect(result.status).not.toBe('REJECTED');
      expect(result.messages).toEqual([]);
      expect(result.notice).toEqual({ messageKey: 'einvoicing.do.send_outcome_unknown' });
    });

    it('a disconnection mid-exchange is not a rejection: UNKNOWN', async () => {
      const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      await expect(transmit(sendThrowing(reset))).resolves.toMatchObject({ status: 'UNKNOWN', delivery: FiscalDelivery.UNKNOWN });
    });

    it('a 5xx from the reception service is UNKNOWN: the gateway may have handed the request on', async () => {
      const error = new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.UNKNOWN, 502, 'HTTP 502');
      await expect(transmit(sendThrowing(error))).resolves.toMatchObject({ status: 'UNKNOWN', httpStatus: 502 });
    });

    it('an unclassified outage is UNKNOWN, never assumed undelivered', async () => {
      const result = await transmit(sendThrowing(new ServiceUnavailableException('DGII no disponible')));
      expect(result.status).toBe('UNKNOWN');
    });

    it('never invents a trackId for a document whose fate is unknown', async () => {
      const result = await transmit(sendThrowing(new Error('boom')));
      expect(result.trackingId ?? null).toBeNull();
    });
  });

  describe('a «duplicate» answer proves nothing about the original (audit 2026-12-13, H-02)', () => {
    const DUPLICATE = { trackId: 'trk-dup', estado: 'Rechazado', mensajes: ['El e-NCF E310000000001 ya fue recibido previamente'], raw: {} };

    it('adopts the original the DGII holds instead of recording the duplicate as a rejection', async () => {
      const built = build({
        send: jest.fn(async () => DUPLICATE),
        trackIds: jest.fn(async () => [
          { trackId: 'trk-dup', estado: 'Rechazado' },
          { trackId: 'trk-original', estado: 'Aceptado' },
        ]),
      });
      const result = await built.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, built.context);
      expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-original' });
    });

    it('when the original cannot be found, the document is UNKNOWN for a person — never REJECTED', async () => {
      const built = build({ send: jest.fn(async () => DUPLICATE), trackIds: jest.fn(async () => null) });
      const result = await built.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, built.context);
      expect(result).toMatchObject({ status: 'UNKNOWN', requiresReview: true });
    });

    it('a rejection that is not about a duplicate stays a rejection', async () => {
      const built = build({
        send: jest.fn(async () => ({ trackId: 'trk-r', estado: 'Rechazado', mensajes: ['El monto total no coincide'], raw: {} })),
      });
      const result = await built.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, built.context);
      expect(result).toMatchObject({ status: 'REJECTED', trackingId: 'trk-r' });
    });
  });

  it('reports credentials the DGII refused as configuration, with its words, not as an outage', async () => {
    const said = 'El RNC 131190316 del certificado no está delegado para realizar transacciones.';
    const { adapter, context } = build({
      token: jest.fn(async () => {
        throw new DgiiCredentialsRefusedError([said]);
      }),
    });

    const result = await adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: 'A1B2C3' }, context);

    expect(result.status).toBe('NOT_CONFIGURED');
    expect(result.messages).toEqual([said]);
    // The outbox suspends the exchange on it instead of authenticating again per document (F-02).
    expect(result.credentialsRefused).toBe(true);
    expect(new DgiiCredentialsRefusedError([said])).toBeInstanceOf(FiscalCredentialsRefusedError);
    expect(new DgiiCredentialsRefusedError([said]).authorityMessages).toEqual([said]);
  });

  it('restores the e-CF signed on an earlier attempt as it was signed (F-10)', () => {
    const { adapter, signer } = build();
    const signed = '<ECF><FechaHoraFirma>08-11-2026 10:15:42</FechaHoraFirma><ds:Signature>x</ds:Signature></ECF>';
    const restored = adapter.restoreSealed({ payload: signed, documentKey: 'A1B2C3', verificationUrl: 'https://qr', signedAt: '08-11-2026 10:15:42' });
    expect(restored).toEqual({
      payload: signed,
      contentType: 'application/xml',
      documentKey: 'A1B2C3',
      verificationUrl: 'https://qr',
      signedAt: '08-11-2026 10:15:42',
    });
    expect(signer.sign).not.toHaveBeenCalled();
  });

  it('adopts the accepted submission of an e-NCF sent twice, whatever order the DGII lists them in', async () => {
    const trackIds = jest.fn(async () => [
      { trackId: 'trk-resend', estado: 'Rechazado' },
      { trackId: 'trk-first', estado: 'Aceptado' },
    ]);
    const { adapter, context, transport } = build({ trackIds, attempt: 2 });

    const result = await adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, context);

    expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-first' });
    expect(transport.sendEcf).not.toHaveBeenCalled();
  });

  it('does not ask about an e-NCF on the first attempt, and adopts an existing trackId afterwards', async () => {
    const trackIds = jest.fn(async () => [{ trackId: 'trk-prev', estado: 'Aceptado' }]);

    const first = build({ trackIds });
    await first.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, first.context);
    expect(trackIds).not.toHaveBeenCalled();
    expect(first.transport.sendEcf).toHaveBeenCalledTimes(1);

    const second = build({ trackIds, attempt: 2 });
    const result = await second.adapter.transmit(
      { payload: SIGNED_XML, contentType: 'application/xml', documentKey: null },
      second.context,
    );

    // The DGII already had it: adopted, and NOT transmitted a second time.
    expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-prev' });
    expect(second.transport.sendEcf).not.toHaveBeenCalled();
    // That the DGII's own submission was adopted is ours to say, with its handle; the DGII said nothing (QA-25).
    expect(result.messages).toEqual([]);
    expect(result.notice).toEqual({ messageKey: 'einvoicing.do.adopted_existing_submission', params: { trackingId: 'trk-prev' } });
  });

  describe('a retry when the DGII cannot be asked first (audit 2026-12-13, H-02)', () => {
    const retry = (trackIds: jest.Mock) => {
      const built = build({ attempt: 3, trackIds });
      return {
        ...built,
        result: built.adapter.transmit({ payload: SIGNED_XML, contentType: 'application/xml', documentKey: null }, built.context),
      };
    };

    it('does not transmit blind when the lookup fails: the comprobante stays owed, to be asked about again', async () => {
      // The first attempt may have landed and been accepted; a resend would come back «Rechazado» as
      // a duplicate and be recorded as a rejection of a valid comprobante.
      const { result, transport } = retry(
        jest.fn(async () => {
          throw new ServiceUnavailableError('einvoicing.transport.authority_unreachable');
        }),
      );

      // UNKNOWN, not CONTINGENCY (owed: send again) and never REJECTED.
      await expect(result).resolves.toMatchObject({ status: 'UNKNOWN', messages: [], notice: { messageKey: 'einvoicing.do.lookup_failed' } });
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it.each([
      ['a 500', new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.UNKNOWN, 500, 'HTTP 500')],
      ['a timeout', Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' })],
      ['a 404 of the lookup service itself', new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.DELIVERED, 404, 'HTTP 404')],
    ])('a failed lookup (%s) never classifies the document as rejected, and never resends it', async (_label, error) => {
      const { result, transport } = retry(
        jest.fn(async () => {
          throw error;
        }),
      );
      const settled = await result;
      expect(settled.status).toBe('UNKNOWN');
      expect(settled.status).not.toBe('REJECTED');
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it('adopts a later acceptance of a document whose first send was uncertain', async () => {
      const { result, transport } = retry(jest.fn(async () => [{ trackId: 'trk-late', estado: 'Aceptado' }]));
      await expect(result).resolves.toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-late' });
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it('adopts a conclusive rejection the DGII holds, without resending', async () => {
      const { result, transport } = retry(jest.fn(async () => [{ trackId: 'trk-no', estado: 'Rechazado' }]));
      await expect(result).resolves.toMatchObject({ status: 'REJECTED', trackingId: 'trk-no' });
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it('stops on refused credentials met during the lookup, without transmitting', async () => {
      const { result, transport } = retry(
        jest.fn(async () => {
          throw new DgiiCredentialsRefusedError(['El certificado no está autorizado']);
        }),
      );

      await expect(result).resolves.toMatchObject({ status: 'NOT_CONFIGURED', credentialsRefused: true });
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it('transmits when the DGII answers that it holds nothing for the e-NCF', async () => {
      const { result, transport } = retry(jest.fn(async () => []));

      await expect(result).resolves.toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-1' });
      expect(transport.sendEcf).toHaveBeenCalledTimes(1);
    });

    it('transmits when the DGII holds only attempts rejected before the document was corrected', async () => {
      const built = build({ attempt: 2, trackIds: jest.fn(async () => [{ trackId: 'trk-old', estado: 'Rechazado' }]) });
      const result = await built.adapter.transmit(
        { payload: SIGNED_XML, contentType: 'application/xml', documentKey: null },
        { ...built.context, rejectedTrackingIds: ['trk-old'] },
      );

      expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-1' });
      expect(built.transport.sendEcf).toHaveBeenCalledTimes(1);
    });

    it('where the environment publishes no lookup at all (CerteCF), waits for a person instead of resending', async () => {
      const { result, transport } = retry(jest.fn(async () => null));

      await expect(result).resolves.toMatchObject({
        status: 'UNKNOWN',
        requiresReview: true,
        messages: [],
        notice: { messageKey: 'einvoicing.do.cannot_reconcile_in_environment' },
      });
      expect(transport.sendEcf).not.toHaveBeenCalled();
    });

    it('where there is no lookup, resends only on a person’s recorded authorization', async () => {
      const built = build({ attempt: 3, trackIds: jest.fn(async () => null) });
      const result = await built.adapter.transmit(
        { payload: SIGNED_XML, contentType: 'application/xml', documentKey: null },
        { ...built.context, retransmissionAuthorized: true },
      );
      expect(result).toMatchObject({ status: 'ACCEPTED', evidence: expect.objectContaining({ retransmissionAuthorized: true }) });
      expect(built.transport.sendEcf).toHaveBeenCalledTimes(1);
    });

    it('asks first when the ledger says an earlier send may have landed, even on a first claim', async () => {
      const built = build({ attempt: 1, trackIds: jest.fn(async () => [{ trackId: 'trk-prev', estado: 'Aceptado' }]) });
      const result = await built.adapter.transmit(
        { payload: SIGNED_XML, contentType: 'application/xml', documentKey: null },
        { ...built.context, priorDelivery: 'POSSIBLY_DELIVERED' },
      );
      expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: 'trk-prev' });
      expect(built.transport.sendEcf).not.toHaveBeenCalled();
    });

    it('does not ask when the ledger proves every earlier send never left, even on a retry', async () => {
      const trackIds = jest.fn(async () => []);
      const built = build({ attempt: 4, trackIds });
      await built.adapter.transmit(
        { payload: SIGNED_XML, contentType: 'application/xml', documentKey: null },
        { ...built.context, priorDelivery: 'NOT_DELIVERED' },
      );
      expect(trackIds).not.toHaveBeenCalled();
      expect(built.transport.sendEcf).toHaveBeenCalledTimes(1);
    });
  });

  it('knows the DGII’s TrackId by its shape, a GUID', () => {
    const { adapter } = build();
    expect(adapter.isAuthorityHandle('abcdef01-2345-6789-abcd-ef0123456789')).toBe(true);
    expect(adapter.isAuthorityHandle('trk-1')).toBe(false);
    expect(adapter.isAuthorityHandle('')).toBe(false);
  });

  it('a trackId the DGII does not know is UNKNOWN for a person, not a rejection', async () => {
    const { adapter, context } = build({
      status: jest.fn(async () => ({ estado: 'No encontrado', mensajes: ['El TrackId no fue encontrado'], raw: {} })),
    });
    await expect(adapter.checkStatus('trk-x', context)).resolves.toMatchObject({ status: 'UNKNOWN', requiresReview: true });
  });

  it('asks the DGII again by trackId, and reports what it answers', async () => {
    const { adapter, context } = build({
      status: jest.fn(async () => ({ estado: 'Aceptado Condicional', mensajes: ['Observación'], raw: {} })),
    });

    await expect(adapter.checkStatus('trk-1', context)).resolves.toMatchObject({
      status: 'ACCEPTED_WITH_OBSERVATIONS',
      trackingId: 'trk-1',
      messages: ['Observación'],
    });
  });

  describe('factura de consumo (E32)', () => {
    const E32_SIGNED = (total: string) =>
      SIGNED_XML.replace('<TipoeCF>31</TipoeCF>', '<TipoeCF>32</TipoeCF>')
        .replace('E310000000007', 'E320000000001')
        .replace('<MontoTotal>1180.00</MontoTotal>', `<MontoTotal>${total}</MontoTotal>`);
    const consumer = (context: FiscalRegimeContext) => ({
      ...context,
      invoice: invoice({ fiscalNumber: 'E320000000001', fiscalDocumentType: 'E32' }),
    });

    it('below RD$250,000: the QR is ConsultaTimbreFC on the consumo host, with its four parameters', async () => {
      const { adapter, context } = build();
      const sealed = await adapter.seal(
        { payload: E32_SIGNED('1180.00').replace('<Signature/>', ''), contentType: 'application/xml', documentKey: null },
        { privateKeyPem: '', certificatePem: '' },
        consumer(context),
      );
      expect(sealed.verificationUrl).toBe(
        'https://fc.dgii.gov.do/certecf/consultatimbrefc?RncEmisor=131246753&ENCF=E320000000001&MontoTotal=1180.00&CodigoSeguridad=A1B2C3',
      );
    });

    it('at RD$250,000 or more: the ordinary QR, and the full e-CF to reception', async () => {
      const { adapter, context, transport } = build();
      const sealed = await adapter.seal(
        { payload: E32_SIGNED('250000.00').replace('<Signature/>', ''), contentType: 'application/xml', documentKey: null },
        { privateKeyPem: '', certificatePem: '' },
        consumer(context),
      );
      expect(sealed.verificationUrl).toContain('https://ecf.dgii.gov.do/certecf/consultatimbre?');
      expect(sealed.verificationUrl).toContain('FechaFirma=');

      await adapter.transmit({ payload: E32_SIGNED('250000.00'), contentType: 'application/xml', documentKey: 'A1B2C3' }, consumer(context));
      expect(transport.sendEcf).toHaveBeenCalledWith('org-1', 'token', expect.any(String), '131246753', 'E320000000001');
      expect(transport.sendConsumoSummary).not.toHaveBeenCalled();
    });

    it('the E32 that replaces a B02 goes whole to reception, whatever its total: a summary cannot cite the B02', async () => {
      const { adapter, context, transport } = build();
      await adapter.transmit(
        { payload: E32_SIGNED('1180.00'), contentType: 'application/xml', documentKey: 'A1B2C3' },
        { ...consumer(context), replaces: { fiscalNumber: 'B0200000077', issuedOn: '2026-10-01', referenceCode: '4' } },
      );
      expect(transport.sendEcf).toHaveBeenCalledWith('org-1', 'token', expect.any(String), '131246753', 'E320000000001');
      expect(transport.sendConsumoSummary).not.toHaveBeenCalled();
    });

    it('below RD$250,000: the signed summary goes to the consumo service, and its answer is the verdict', async () => {
      const { adapter, context, transport, builder, schema, signer } = build();
      const result = await adapter.transmit(
        { payload: E32_SIGNED('1180.00'), contentType: 'application/xml', documentKey: 'A1B2C3' },
        consumer(context),
      );

      expect(builder.buildRfce).toHaveBeenCalledWith(expect.anything(), 'A1B2C3');
      expect(schema.assertValidUnsigned).toHaveBeenCalledWith(expect.stringContaining('<RFCE>'), 'RFCE 32 v.1.0.xsd', 'RFCE');
      expect(signer.sign).toHaveBeenCalledWith(expect.stringContaining('<RFCE>'), expect.anything(), 'RFCE');
      expect(transport.sendConsumoSummary).toHaveBeenCalledWith(
        'org-1', 'token', expect.stringContaining('<Signature/></RFCE>'), '131246753', 'E320000000001',
      );
      expect(transport.sendEcf).not.toHaveBeenCalled();
      expect(result).toMatchObject({ status: 'ACCEPTED', trackingId: null });
    });

    it('refuses to send a summary whose total disagrees with the signed e-CF', async () => {
      const { adapter, context, transport } = build();
      await expect(
        adapter.transmit({ payload: E32_SIGNED('1179.99'), contentType: 'application/xml', documentKey: 'A1B2C3' }, consumer(context)),
      ).rejects.toMatchObject({ issues: [expect.objectContaining({ messageKey: 'einvoicing.do.summary_disagrees_with_document' })] });
      expect(transport.sendConsumoSummary).not.toHaveBeenCalled();
    });

    it('on a retry, does not resend a summary when the DGII cannot be asked whether it holds it', async () => {
      const { adapter, context, transport } = build({ attempt: 2 });
      const outage = new Error('DGII no responde');
      transport.queryConsumoSummary.mockRejectedValueOnce(outage);
      await expect(
        adapter.transmit({ payload: E32_SIGNED('1180.00'), contentType: 'application/xml', documentKey: 'A1B2C3' }, consumer(context)),
      ).resolves.toMatchObject({ status: 'UNKNOWN', messages: [], notice: { messageKey: 'einvoicing.do.lookup_failed' } });
      expect(transport.sendConsumoSummary).not.toHaveBeenCalled();
    });

    it('asks consultarfce, by the código de seguridad, for the verdict on a summary', async () => {
      const { adapter, context, transport } = build();
      await expect(adapter.checkStatus('A1B2C3', consumer(context))).resolves.toMatchObject({
        status: 'ACCEPTED_WITH_OBSERVATIONS',
        messages: ['obs'],
      });
      expect(transport.queryConsumoSummary).toHaveBeenCalledWith('org-1', 'token', '131246753', 'E320000000001', 'A1B2C3');
      expect(transport.queryStatus).not.toHaveBeenCalled();
    });
  });
});
