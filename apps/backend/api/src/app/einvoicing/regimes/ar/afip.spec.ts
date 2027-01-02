import * as crypto from 'crypto';
import {
  AfipBuilder,
  AfipBuildInput,
  loginTicketRequest,
  signLoginTicket,
} from './afip.builder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import type { DocumentBuyer } from '../document-buyer';

/**
 * Argentina — AFIP, WSFEv1.
 *
 * The one regime that receives no document: AFIP takes a structure of fields and answers with a
 * CAE. So what is asserted here is the structure and the two pieces of arithmetic that surround
 * it — the printed barcode's modulus-10 check digit, and the CMS envelope that authenticates the
 * call, which is signed and therefore verifiable.
 */
describe('AFIP — WSFEv1', () => {
  const builder = new AfipBuilder();

  const organization = {
    id: 'org-1',
    country: 'AR',
    legalName: 'DISTRIBUIDORA PORTEÑA SRL',
    taxId: '30-71234567-8',
  } as unknown as Organization;

  // The buyer as the invoice froze it (L-8b2): the builder states DocTipo `80` from the document
  // recorded with the number, not from its length.
  const registeredBuyer: DocumentBuyer = {
    name: 'MAYORISTA CORDOBES SA',
    identity: { taxId: '30-70987654-3', document: { code: 'CUIT', country: 'AR' } },
    kind: 'company',
    address: null,
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: null,
    stateOrProvince: null,
    postalCode: null,
    country: 'AR',
    // What the buyer answered of AFIP's receiver VAT condition, frozen on the document (L-8b3b).
    fiscalProfile: { condicionIva: '1' },
  };

  const invoice = {
    id: 'inv-1',
    invoiceNumber: '123',
    customerId: 'cus-1',
    issueDate: '2026-06-10',
    currencyCode: 'ARS',
    exchangeRate: 1,
    subtotal: 100_000,
    taxedTotal: 100_000,
    exemptTotal: 0,
    tax: 21_000,
    excise: 0,
    total: 121_000,
    type: InvoiceType.INVOICE,
    // The class the market's numbering decided at issuance: factura A, between two responsables inscriptos.
    fiscalDocumentType: '1',
    lineItems: [
      { description: 'Mercadería', quantity: 1, price: 100_000, lineSubtotal: 100_000, taxRate: 0.21, taxAmount: 21_000, isService: false },
    ],
  } as unknown as Invoice;

  /**
   * The comprobante a note is associated with, as `modifiedDocumentOf` resolves it.
   *
   * AFIP counts a number within a punto de venta, so both are carried as they were recorded when
   * AFIP authorised that document — not parsed back out of `0004-00000077`.
   */
  const ASSOCIATED = {
    fiscalNumber: '0004-00000077',
    documentType: '1',
    issueDate: '2026-06-01',
    documentKey: null,
    authorityHandle: null,
    sequence: 77,
    series: '0004',
    // AFIP publishes no catalogue of reasons: a note states its concept in its own lines.
    reasonCode: null,
    reasonText: null,
  };

  const input = (overrides: Partial<AfipBuildInput> = {}): AfipBuildInput => ({
    invoice,
    organization,
    buyer: registeredBuyer,
    salesPoint: 4,
    nextNumber: 123,
    ...overrides,
  });

  describe('the request', () => {
    it('states the amounts AFIP reconciles against each other', () => {
      const request = builder.build(input());
      const [detail] = request.FeDetReq;

      // ImpTotal = ImpNeto + ImpIVA + ImpOpEx + ImpTotConc + ImpTrib. AFIP rejects the request
      // outright when they do not add up, before any business rule is applied.
      expect(detail.ImpNeto).toBe(100_000);
      expect(detail.ImpIVA).toBe(21_000);
      expect(detail.ImpTotal).toBe(121_000);
      expect(
        detail.ImpNeto + detail.ImpIVA + detail.ImpOpEx + detail.ImpTotConc + detail.ImpTrib,
      ).toBe(detail.ImpTotal);
    });

    it('writes the class the document was numbered as, decided once from both parties at issuance', () => {
      // The rule (A between two responsables inscriptos, B to anybody else, C from an exempt or
      // monotributo issuer) is the market's numbering, `markets/ar/documents.ts`; the builder writes
      // what was decided rather than deciding again.
      const as = (fiscalDocumentType: string, type = InvoiceType.INVOICE) =>
        builder.build(
          input({
            invoice: { ...invoice, type, fiscalDocumentType } as Invoice,
            modifies: type === InvoiceType.INVOICE ? null : ASSOCIATED,
          }),
        ).FeCabReq.CbteTipo;
      expect(as('1')).toBe(1);
      expect(as('6')).toBe(6);
      expect(as('11')).toBe(11);
      expect(as('3', InvoiceType.CREDIT_NOTE)).toBe(3);
      // The débito notes, which the regime writes now: A, B and C.
      expect(as('2', InvoiceType.DEBIT_NOTE)).toBe(2);
      expect(as('7', InvoiceType.DEBIT_NOTE)).toBe(7);
      expect(as('12', InvoiceType.DEBIT_NOTE)).toBe(12);
    });

    /**
     * A note is associated with the comprobante it corrects.
     *
     * The builder wrote no `CbtesAsoc` at all (audit FAC-INV-05 / MP-10). AFIP rejects a note
     * without it, and a note it accepted would be a credit against nothing — which is also how a
     * taxpayer loses the ability to show what the credit was for.
     */
    it('associates a note with the comprobante it corrects, by type, point of sale and number', () => {
      const [detail] = builder.build(
        input({
          invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '3' } as Invoice,
          modifies: ASSOCIATED,
        }),
      ).FeDetReq;

      expect(detail.CbtesAsoc).toEqual([
        { Tipo: 1, PtoVta: 4, Nro: 77, Cuit: '30712345678', CbteFch: '20260601' },
      ]);
    });

    it('associates a debit note the same way, and an invoice with nothing', () => {
      const debit = builder.build(
        input({
          invoice: { ...invoice, type: InvoiceType.DEBIT_NOTE, fiscalDocumentType: '2' } as Invoice,
          modifies: ASSOCIATED,
        }),
      ).FeDetReq[0];
      expect(debit.CbtesAsoc?.[0]).toMatchObject({ Tipo: 1, PtoVta: 4, Nro: 77 });

      // An ordinary invoice is associated with nothing, and says nothing about associations.
      expect(builder.build(input()).FeDetReq[0].CbtesAsoc).toBeUndefined();
    });

    it('refuses a note that is associated with nothing, or with a document AFIP never numbered', () => {
      expect(() =>
        builder.build(
          input({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '3' } as Invoice }),
        ),
      ).toThrow(/note_must_name_the_document_it_modifies/);

      // AFIP settles the number when it authorises the document. Until then there is no number to
      // associate, and a note against it cannot be built — which is the correctable case.
      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '3' } as Invoice,
            modifies: { ...ASSOCIATED, sequence: null, series: null },
          }),
        ),
      ).toThrow(/modified_document_has_no_authority_number/);
    });

    it('refuses a type it does not write, and a document that was never typed', () => {
      // Factura M (51) is a real AFIP type this regime does not build: refused by name, never sent
      // as something else.
      expect(() => builder.build(input({ invoice: { ...invoice, fiscalDocumentType: '51' } as Invoice }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.document_type_not_built_by_regime' }),
      );
      expect(() => builder.build(input({ invoice: { ...invoice, fiscalDocumentType: null } as Invoice }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.document_has_no_fiscal_document_type' }),
      );
    });

    it('identifies the buyer by their recorded document type, not the shape', () => {
      // `80` CUIT, `96` DNI, `99` consumidor final sin identificar — read from the catalogue.
      expect(builder.build(input()).FeDetReq[0].DocTipo).toBe(80);

      const withDni = builder.build(
        input({
          buyer: {
            ...registeredBuyer,
            identity: { taxId: '25123456', document: { code: 'DNI', country: 'AR' } },
            kind: 'individual',
          },
        }),
      );
      expect(withDni.FeDetReq[0].DocTipo).toBe(96);
      expect(withDni.FeDetReq[0].DocNro).toBe(25123456);

      const anonymous = builder.build(input({ buyer: { ...registeredBuyer, identity: null, kind: null } }));
      expect(anonymous.FeDetReq[0].DocTipo).toBe(99);
      expect(anonymous.FeDetReq[0].DocNro).toBe(0);
    });

    it('refuses a buyer document AFIP gives no code, instead of sending it as an unidentified consumer', () => {
      // It used to fall back to `99` consumidor final and send the passport's digits as the
      // number: a document AFIP reads as anonymous, naming someone (L-8b2).
      for (const document of [
        { code: 'PASSPORT', country: 'XX' },
        { code: 'NIT', country: 'CO' },
      ]) {
        expect(() =>
          builder.build(
            input({ buyer: { ...registeredBuyer, identity: { taxId: 'X1234567', document }, kind: 'individual' } }),
          ),
        ).toThrow(expect.objectContaining({ messageKey: 'einvoicing.buyer_document_not_declared_for_regime' }));
      }
    });

    /**
     * `CondicionIVAReceptorId` (RG 5616): the request carried none, and AFIP rejects it without
     * (10245, 10246) or with a code it does not publish (10242) — L-8b3b.
     */
    it('states the buyer’s VAT condition the document froze, where AFIP’s detail places it', () => {
      const [detail] = builder.build(input()).FeDetReq;
      expect(detail.CondicionIVAReceptorId).toBe(1);
      const keys = Object.keys(builder.build(input({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '3' } as Invoice, modifies: ASSOCIATED })).FeDetReq[0]);
      expect(keys.indexOf('CondicionIVAReceptorId')).toBe(keys.indexOf('MonCotiz') + 1);
      expect(keys.indexOf('CbtesAsoc')).toBe(keys.indexOf('CondicionIVAReceptorId') + 1);

      const consumer = builder.build(input({ buyer: { ...registeredBuyer, identity: null, kind: null, fiscalProfile: { condicionIva: '5' } } }));
      expect(consumer.FeDetReq[0].CondicionIVAReceptorId).toBe(5);
    });

    it('refuses a buyer that has not answered its condition, or answered one AFIP does not publish', () => {
      expect(() => builder.build(input({ buyer: { ...registeredBuyer, fiscalProfile: {} } }))).toThrow(
        expect.objectContaining({ messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Condición frente al IVA', authority: 'AFIP' } }),
      );
      expect(() => builder.build(input({ buyer: { ...registeredBuyer, fiscalProfile: { condicionIva: '2' } } }))).toThrow(
        expect.objectContaining({ messageKey: 'invoices.buyer_fiscal_field_invalid' }),
      );
    });

    it('declares the concept from what was actually sold', () => {
      // `1` productos, `2` servicios, `3` ambos. A services document also needs its service
      // period, which AFIP validates against the issue date.
      expect(builder.build(input()).FeDetReq[0].Concepto).toBe(1);

      const services = builder.build(
        input({
          invoice: {
            ...invoice,
            lineItems: [{ ...invoice.lineItems[0], isService: true }],
          } as unknown as Invoice,
        }),
      );
      expect(services.FeDetReq[0].Concepto).toBe(2);

      const both = builder.build(
        input({
          invoice: {
            ...invoice,
            lineItems: [
              { ...invoice.lineItems[0], isService: true },
              { ...invoice.lineItems[0], isService: false },
            ],
          } as unknown as Invoice,
        }),
      );
      expect(both.FeDetReq[0].Concepto).toBe(3);
    });

    it('states the VAT rate by AFIP’s own identifier', () => {
      // `5` is 21 %, `4` is 10.5 %, `6` is 27 %.
      expect(builder.build(input()).FeDetReq[0].Iva?.[0].Id).toBe(5);

      const reduced = builder.build(
        input({
          invoice: {
            ...invoice,
            lineItems: [{ ...invoice.lineItems[0], taxRate: 0.105 }],
          } as unknown as Invoice,
        }),
      );
      expect(reduced.FeDetReq[0].Iva?.[0].Id).toBe(4);
    });

    it('sends the peso as PES and a foreign currency with its rate', () => {
      expect(builder.build(input()).FeDetReq[0].MonId).toBe('PES');
      expect(builder.build(input()).FeDetReq[0].MonCotiz).toBe(1);

      const inDollars = builder.build(
        input({
          invoice: { ...invoice, currencyCode: 'USD', exchangeRate: 1_050 } as Invoice,
        }),
      );
      expect(inDollars.FeDetReq[0].MonId).toBe('DOL');
      expect(inDollars.FeDetReq[0].MonCotiz).toBe(1_050);
    });

    it.each([
      ['el emisor sin CUIT', { organization: { ...organization, taxId: '123' } as unknown as Organization }, 'einvoicing.ar.organization_has_no_valid_cuit_afip'],
      ['sin punto de venta', { salesPoint: 0 }, 'einvoicing.ar.point_sale_afip_assigned_establishment_missing'],
      ['sin número de comprobante', { nextNumber: 0 }, 'einvoicing.ar.document_number_afip_expects_next_missing'],
    ])('refuses to build %s', (_name, overrides, messageKey) => {
      expect(() => builder.build(input(overrides as Partial<AfipBuildInput>))).toThrow(
        expect.objectContaining({ messageKey }),
      );
    });
  });

  describe('the printed barcode', () => {
    it('closes with a modulus-10 check digit an inspector’s reader verifies', () => {
      const barcode = builder.barcode({
        cuit: '30-71234567-8',
        documentType: 1,
        salesPoint: 4,
        cae: '75123456789012',
        caeExpiry: '2026-06-20',
      });

      expect(barcode).toHaveLength(40);
      expect(barcode.startsWith('30712345678')).toBe(true);

      // Recomputed independently: odd positions summed, even positions summed and tripled.
      const body = barcode.slice(0, -1);
      let odd = 0;
      let even = 0;
      for (let index = 0; index < body.length; index++) {
        if ((index + 1) % 2 === 1) odd += Number(body[index]);
        else even += Number(body[index]);
      }
      expect(barcode.slice(-1)).toBe(String((10 - ((odd * 3 + even) % 10)) % 10));
    });
  });

  describe('the WSAA login ticket', () => {
    it('asks for a window AFIP accepts', () => {
      const now = new Date('2026-06-10T12:00:00Z');
      const ticket = loginTicketRequest('wsfe', now);

      expect(ticket).toContain('<service>wsfe</service>');
      // AFIP checks that generation is not in the future and expiry is under twenty-four hours
      // out. Ten minutes of slack absorbs the clock skew between us and them.
      expect(ticket).toContain('<generationTime>2026-06-10T11:50:00Z</generationTime>');
      expect(ticket).toContain('<expirationTime>2026-06-11T00:00:00Z</expirationTime>');
    });

    it('is signed into a CMS envelope that carries the ticket back out', () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

      const forge = require('node-forge') as typeof import('node-forge');
      const cert = forge.pki.createCertificate();
      cert.publicKey = forge.pki.publicKeyFromPem(
        publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      );
      cert.serialNumber = '01';
      cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
      cert.validity.notAfter = new Date('2030-01-01T00:00:00Z');
      const attrs = [{ name: 'commonName', value: 'AFIP PRUEBAS' }];
      cert.setSubject(attrs);
      cert.setIssuer(attrs);
      cert.sign(forge.pki.privateKeyFromPem(privateKeyPem), forge.md.sha256.create());
      const certificatePem = forge.pki.certificateToPem(cert);

      const ticket = loginTicketRequest('wsfe', new Date('2026-06-10T12:00:00Z'));
      const cms = signLoginTicket(ticket, certificatePem, privateKeyPem);

      // Base64 DER, which is what the SOAP call carries. Parsed back to prove it is a real
      // PKCS#7 signed-data holding the ticket we signed — not an opaque string.
      expect(cms).toMatch(/^[A-Za-z0-9+/]+=*$/);
      const parsed = forge.pkcs7.messageFromAsn1(
        forge.asn1.fromDer(forge.util.decode64(cms)),
      ) as unknown as { rawCapture?: { content: { value: { value: string }[] } } };
      expect(parsed.rawCapture).toBeDefined();
      const content = forge.util.decodeUtf8(parsed.rawCapture!.content.value[0].value);
      expect(content).toContain('<service>wsfe</service>');
    });
  });
});
