import * as crypto from 'node:crypto';
import { SignedXml } from 'xml-crypto';
import { DOMParser } from '@xmldom/xmldom';
import { SiiBuilder, SiiBuildInput, siiDocumentId } from './sii.builder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { TaxTreatment } from '../../../contracts/tax-calculation/tax-calculation.contract';
import type { DocumentBuyer } from '../document-buyer';
import { readAuthorisedFolios } from './authorised-folios';
import { authorisationFile } from './authorised-folios.testing';
import { SiiSchemaValidatorService } from './sii-schema-validator.service';
import { SII_ENVELOPE_ID, SII_RUT, siiEnvelope } from './sii-envelope';
import { XmlSignatureService } from '../xml-signature.service';
import { testSigningCertificate } from '../signing-certificate.testing';
import { base64Lines } from '../base64-lines';

/**
 * Chile — Documento Tributario Electrónico, SII (Formato DTE v2.5; Instructivo Emisión DTE).
 *
 * What is pinned here is what the SII itself checks, and what failed quietly before (F-47): the
 * timbre carries the CAF and the moment it was stamped, its seal verifies over the ISO-8859-1 bytes
 * the SII reads, the document is dated when it was signed, an exenta states no VAT, no text is cut
 * without saying so, and the whole document is one the SII's own schema accepts.
 */
describe('SII — Documento Tributario Electrónico', () => {
  const builder = new SiiBuilder();
  const signatures = new XmlSignatureService();
  // The validator the adapter sends through: the SII's own schemas, in the product's engine.
  const schema = new SiiSchemaValidatorService();
  afterAll(() => schema.onModuleDestroy());
  const authorisation = authorisationFile({ rut: '76123456-7', documentType: '33', from: 100, to: 200, name: 'COMERCIAL SANTIAGO SPA' });
  const { privateKeyPem, ...folios } = readAuthorisedFolios(authorisation.xml);
  const certificate = testSigningCertificate();

  const organization = {
    id: 'org-1',
    country: 'CL',
    legalName: 'COMERCIAL SANTIAGO SPA',
    taxId: '761234567',
    // The product's question about which screens to show: not the giro, and never read as one.
    industry: 'retail',
  } as unknown as Organization;

  // The buyer as the invoice froze them (L-8b2).
  const buyer: DocumentBuyer = {
    name: 'CLIENTE VALPARAISO LTDA',
    identity: { taxId: '779876543', document: { code: 'RUT', country: 'CL' } },
    kind: 'company',
    address: 'Av. Brasil 1234',
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: 'Valparaíso',
    stateOrProvince: null,
    postalCode: null,
    country: 'CL',
    // What its market asks of a buyer beyond its document: its giro, the SII's GiroRecep (L-8b3c).
    fiscalProfile: { giro: 'Comercio al por mayor de insumos' },
  };

  const taxedLine = {
    description: 'Notebook empresarial',
    quantity: 1,
    price: 1_000_000,
    discountAmount: 0,
    lineSubtotal: 1_000_000,
    documentDiscountAmount: 0,
    taxTreatment: TaxTreatment.TAXED,
    taxRate: 0.19,
    taxAmount: 190_000,
    fiscalCodes: { codigoItem: 'NB-01' },
  };

  const invoice = {
    id: 'inv-1',
    invoiceNumber: '150',
    customerId: 'cus-1',
    issueDate: '2026-06-10',
    currencyCode: 'CLP',
    subtotal: 1_000_000,
    taxedTotal: 1_000_000,
    exemptTotal: 0,
    tax: 190_000,
    total: 1_190_000,
    type: InvoiceType.INVOICE,
    // What the market's numbering recorded at issuance (markets/<cc>/documents.ts).
    fiscalDocumentType: '33',
    fiscalSequence: 150,
    fiscalSeries: '',
    lineItems: [taxedLine],
  } as unknown as Invoice;

  /** The DTE a note refers to: a factura afecta, folio 77, as the SII granted it. */
  const REFERENCE = {
    fiscalNumber: '77',
    documentType: '33',
    issueDate: '2026-06-10',
    documentKey: null,
    authorityHandle: null,
    sequence: 77,
    series: '',
    reasonCode: '3',
    reasonText: null,
  };

  const input = (overrides: Partial<SiiBuildInput> = {}): SiiBuildInput => ({
    invoice,
    organization,
    buyer,
    folio: 150,
    authorisation: folios,
    // What the company declared to the SII, from its fiscal profile (the adapter reads it).
    issuer: { giro: 'Venta al por menor de computadores', activityCode: '474100' },
    // Its own address and comuna, and the city the settings may add.
    origin: { address: 'Av. Providencia 1234', comuna: 'Providencia', city: 'Santiago' },
    signedAt: '2026-06-10T21:47:03',
    ...overrides,
  });

  /** As the adapter does it: the timbre's data, sealed with the range's key, then the document around it. */
  const issue = (value: SiiBuildInput = input()): { xml: string; dd: string; frmt: string } => {
    const dd = builder.timbreData(value);
    const frmt = signatures.sealSha1Latin1(dd, privateKeyPem);
    return { xml: builder.build(value, { dd, frmt }), dd, frmt };
  };

  const build = (overrides: Partial<SiiBuildInput> = {}) => issue(input(overrides)).xml;

  /** A factura exenta (34): every line exempt, drawn from an authorisation for that type. */
  const exemptInvoice = {
    ...invoice,
    fiscalDocumentType: '34',
    taxedTotal: 0,
    exemptTotal: 1_000_000,
    tax: 0,
    total: 1_000_000,
    lineItems: [{ ...taxedLine, taxTreatment: TaxTreatment.EXEMPT, taxRate: 0, taxAmount: 0 }],
  } as unknown as Invoice;
  const { privateKeyPem: exemptKey, ...exemptFolios } = readAuthorisedFolios(
    authorisationFile({ rut: '76123456-7', documentType: '34', from: 100, to: 200 }).xml,
  );

  /** The document signed as the adapter signs it, which is the only form the schema accepts. */
  const signed = (xml: string) => signatures.signSha1ById(xml, certificate, { appendTo: 'DTE', elementId: /<Documento ID="([^"]+)"/.exec(xml)?.[1] ?? '' });

  // ── The SII's own schema ───────────────────────────────────────────────────────────────────

  it('builds a factura, an exenta and a note the SII’s own schema accepts, signed in the SII’s profile', async () => {
    const note = { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61' } as Invoice;

    for (const [value, key] of [
      [input(), privateKeyPem],
      [input({ invoice: exemptInvoice, authorisation: exemptFolios }), exemptKey],
      [input({ invoice: note, modifies: { ...REFERENCE, reasonText: 'Corrige montos' } }), privateKeyPem],
    ] as const) {
      const dd = builder.timbreData(value);
      const xml = builder.build(value, { dd, frmt: signatures.sealSha1Latin1(dd, key) });
      expect(await schema.violations(signed(xml), 'DTE_v10.xsd')).toEqual([]);
    }
  });

  // ── In the envío that carries it (F-48) ───────────────────────────────────────────────────

  /** The company's resolution, as its settings hold it; the certificate's holder sends. */
  const RESOLUTION = { number: 80, date: '2014-08-22' };
  const SENDER = '11111111-1';

  /** The envío the adapter sends the DTE in, unsigned: its carátula, then each DTE as it was signed. */
  const envelopeOf = (...documents: { documentType: string; dte: string }[]) =>
    siiEnvelope({ issuerRut: '761234567', senderRut: SENDER, resolution: RESOLUTION, signedAt: '2026-06-10T21:48:00', documents });
  const inEnvio = (dte: string) => envelopeOf({ documentType: '33', dte });

  /** Whether the `index`-th signature in `xml`, in document order, verifies over `xml` as written. */
  const signatureVerifies = (xml: string, index = 0): boolean => {
    const signature = new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[index];
    const verifier = new SignedXml({ publicCert: certificate.certificatePem });
    verifier.loadSignature(signature);
    return verifier.checkSignature(xml);
  };
  const dteSignatureVerifies = (xml: string) => signatureVerifies(xml, 0);

  it('is signed so that its signature still verifies inside the envío that carries it to the SII', () => {
    const dte = signed(build());
    expect(dteSignatureVerifies(dte)).toBe(true);
    expect(dteSignatureVerifies(inEnvio(dte))).toBe(true);
  });

  it('would not verify there without `xsi` in scope of its Documento, which is why the DTE declares it', () => {
    // The DTE as it was written before (F-47): its root declared the SII's namespace alone. Inclusive
    // C14N writes the namespaces in scope, and the envío's `xmlns:xsi` is one of them there.
    const dte = signed(build().replace(' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"', ''));
    expect(dteSignatureVerifies(dte)).toBe(true);
    expect(dteSignatureVerifies(inEnvio(dte))).toBe(false);
  });

  it('carries the timbre as it was sealed once signed, so its seal verifies over the document the buyer holds', async () => {
    // The entities the Instructivo requires in the glosses (A.2.4): a signer that re-serialised the
    // document wrote `&quot;` back as a bare quote, and the SII computes the digest over the string.
    const value = input({
      buyer: { ...buyer, name: 'SOCIEDAD "EL ROBLE" O\'HIGGINS LTDA' },
      invoice: { ...invoice, lineItems: [{ ...taxedLine, description: 'Cajón "premium" de O\'Higgins' }] } as unknown as Invoice,
    });
    const { xml, dd, frmt } = issue(value);
    const dte = signed(xml);

    const written = /<DD>[\s\S]*?<\/DD>/.exec(dte)?.[0] as string;
    expect(written).toBe(dd);
    expect(written).toContain('<RSR>SOCIEDAD &quot;EL ROBLE&quot; O&apos;HIGGINS LTDA</RSR>');
    expect(crypto.createVerify('RSA-SHA1').update(Buffer.from(written, 'latin1')).verify(authorisation.publicKey, frmt, 'base64')).toBe(true);
    expect(await schema.violations(dte, 'DTE_v10.xsd')).toEqual([]);
  });

  it('writes a line per tag and its base64 in lines of at most 76, before it is signed', () => {
    const dte = signed(build());
    // Each element of the header on its own line, not one continuous text (Instructivo, A.3.1).
    expect(dte).toContain('<IdDoc>\n<TipoDTE>33</TipoDTE>\n<Folio>150</Folio>\n<FchEmis>2026-06-10</FchEmis>\n</IdDoc>');
    for (const element of ['FRMT algoritmo="SHA1withRSA"', 'SignatureValue', 'X509Certificate']) {
      const name = element.split(' ')[0];
      const value = new RegExp(`<${element}>([\\s\\S]*?)</${name}>`).exec(dte)?.[1] as string;
      expect(value.split('\n').every((line) => line.length > 0 && line.length <= 76)).toBe(true);
    }
  });

  // ── The envío: EnvioDTE (F-48b) ───────────────────────────────────────────────────────────

  /** A factura and an exenta, each sealed with its own range's key and signed as the adapter signs it. */
  const twoDocuments = () => {
    const exempt = input({ invoice: exemptInvoice, authorisation: exemptFolios, folio: 151 });
    const dd = builder.timbreData(exempt);
    return [
      { documentType: '33', dte: signed(build()) },
      { documentType: '34', dte: signed(builder.build(exempt, { dd, frmt: signatures.sealSha1Latin1(dd, exemptKey) })) },
      { documentType: '33', dte: signed(build({ folio: 152 })) },
    ];
  };
  const signedEnvelope = (xml: string) => signatures.signSha1ById(xml, certificate, { appendTo: 'EnvioDTE', elementId: SII_ENVELOPE_ID });

  it('sends its DTE in an envío the SII’s own schema accepts, whose signature and each DTE’s verify', async () => {
    const documents = twoDocuments();
    const envio = signedEnvelope(envelopeOf(...documents));

    expect(await schema.violations(envio, 'EnvioDTE_v10.xsd')).toEqual([]);
    // Each DTE's signature, then the envío's, appended last to its root.
    expect([0, 1, 2, 3].map((index) => signatureVerifies(envio, index))).toEqual([true, true, true, true]);
    // The documents are carried character for character: the signature and the timbre cover them.
    for (const { dte } of documents) expect(envio).toContain(dte.replace('<?xml version="1.0" encoding="ISO-8859-1"?>\n', ''));
  });

  it('writes the two first lines the SII checks, and a carátula counted from the documents it carries', () => {
    const lines = envelopeOf(...twoDocuments()).split('\n');
    expect(lines.slice(0, 2)).toEqual([
      '<?xml version="1.0" encoding="ISO-8859-1"?>',
      '<EnvioDTE xmlns="http://www.sii.cl/SiiDte" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sii.cl/SiiDte EnvioDTE_v10.xsd" version="1.0">',
    ]);
    const caratula = lines.slice(lines.indexOf('<Caratula version="1.0">'), lines.indexOf('</Caratula>') + 1).join('\n');
    expect(caratula).toBe(
      [
        '<Caratula version="1.0">',
        '<RutEmisor>76123456-7</RutEmisor>',
        `<RutEnvia>${SENDER}</RutEnvia>`,
        `<RutReceptor>${SII_RUT}</RutReceptor>`,
        '<FchResol>2014-08-22</FchResol>',
        '<NroResol>80</NroResol>',
        '<TmstFirmaEnv>2026-06-10T21:48:00</TmstFirmaEnv>',
        '<SubTotDTE>\n<TpoDTE>33</TpoDTE>\n<NroDTE>2</NroDTE>\n</SubTotDTE>',
        '<SubTotDTE>\n<TpoDTE>34</TpoDTE>\n<NroDTE>1</NroDTE>\n</SubTotDTE>',
        '</Caratula>',
      ].join('\n'),
    );
  });

  it('is refused by the schema without a DTE in it, which is why no envío is written empty', async () => {
    const [{ dte }] = twoDocuments();
    const empty = envelopeOf({ documentType: '33', dte }).replace(/\n<DTE [\s\S]*<\/DTE>/, '');
    expect(await schema.violations(empty, 'EnvioDTE_v10.xsd')).not.toEqual([]);
    expect(() => envelopeOf()).toThrow(/from 1 to 2000 DTE/);
  });

  it.each<[string, () => string]>([
    ['a DTE of another company', () => siiEnvelope({ issuerRut: '77777777-7', senderRut: SENDER, resolution: RESOLUTION, signedAt: '2026-06-10T21:48:00', documents: [{ documentType: '33', dte: signed(build()) }] })],
    ['a DTE counted as another type', () => envelopeOf({ documentType: '34', dte: signed(build()) })],
    ['a document that is not a DTE as the builder writes one', () => envelopeOf({ documentType: '33', dte: signed(build()).replace('<?xml version="1.0" encoding="ISO-8859-1"?>\n', '') })],
    ['an envío inside an envío', () => envelopeOf({ documentType: '33', dte: `${signed(build())}\n<?xml version="1.0"?>` })],
    ['a resolution number of seven digits', () => siiEnvelope({ issuerRut: '761234567', senderRut: SENDER, resolution: { number: 1_000_000, date: '2014-08-22' }, signedAt: '2026-06-10T21:48:00', documents: [{ documentType: '33', dte: signed(build()) }] })],
    ['a sender with no RUT', () => siiEnvelope({ issuerRut: '761234567', senderRut: '', resolution: RESOLUTION, signedAt: '2026-06-10T21:48:00', documents: [{ documentType: '33', dte: signed(build()) }] })],
    ['a signing moment with a zone', () => siiEnvelope({ issuerRut: '761234567', senderRut: SENDER, resolution: RESOLUTION, signedAt: '2026-06-10T21:48:00Z', documents: [{ documentType: '33', dte: signed(build()) }] })],
  ])('refuses %s rather than send an envío the SII cannot receive', (_case, write) => {
    expect(write).toThrow();
  });

  it('is refused by the SII’s schema when signed in the profile of the other regimes, which is why it is not', async () => {
    // RSA-SHA256, a SHA-256 digest and two transforms: what the DTE was signed with (F-47).
    const xml = build();
    const other = signatures.sign(xml, certificate, { appendTo: 'DTE', referenceUri: `#${siiDocumentId('33-150')}` });
    expect((await schema.violations(other, 'DTE_v10.xsd')).join('\n')).toMatch(/SignatureMethod|DigestMethod|Transform|KeyInfo/);
  });

  // ── The timbre ─────────────────────────────────────────────────────────────────────────────

  it('stamps the timbre with the CAF as the SII delivered it and the moment it was stamped, in the Instructivo’s order', () => {
    const { dd } = issue();

    const order = ['<RE>', '<TD>', '<F>', '<FE>', '<RR>', '<RSR>', '<MNT>', '<IT1>', '<CAF version="1.0">', '<TSTED>'].map((tag) => dd.indexOf(tag));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The CAF byte for byte, less the whitespace between its tags — what the digest is computed over.
    expect(dd).toContain(folios.caf);
    expect(dd).toContain('<TSTED>2026-06-10T21:47:03</TSTED>');
    expect(dd).toMatch(/^<DD><RE>76123456-7<\/RE><TD>33<\/TD><F>150<\/F><FE>2026-06-10<\/FE><RR>77987654-3<\/RR>/);
    expect(dd).not.toMatch(/>\s+</);
  });

  it('never carries the key that seals the timbre', () => {
    const xml = build();
    expect(xml).not.toContain('RSASK');
    expect(xml).not.toContain('PRIVATE KEY');
    expect(xml).not.toContain('RSAPUBK');
  });

  it('writes the timbre exactly as it was sealed, and the seal verifies over its ISO-8859-1 bytes', () => {
    // «PEÑALOLÉN»: the Ñ and the É are one byte each in ISO-8859-1 and two in UTF-8.
    const { xml, dd, frmt } = issue(input({ buyer: { ...buyer, name: 'FERRETERÍA PEÑALOLÉN LTDA' } }));

    expect(xml).toContain(`<TED version="1.0">\n${dd}\n<FRMT algoritmo="SHA1withRSA">${base64Lines(frmt)}</FRMT>\n</TED>`);
    const verifies = (bytes: Buffer) => crypto.createVerify('RSA-SHA1').update(bytes).verify(authorisation.publicKey, frmt, 'base64');
    expect(verifies(Buffer.from(dd, 'latin1'))).toBe(true);
    // The bytes it sealed before, which the SII does not read: the timbre would not verify there.
    expect(verifies(Buffer.from(dd, 'utf8'))).toBe(false);
  });

  it('cuts the timbre’s glosses at the 40 characters the Instructivo fixes, and escapes what XML reserves', () => {
    const { dd } = issue(
      input({
        buyer: { ...buyer, name: 'SOCIEDAD DE INVERSIONES "EL ROBLE" & CIA LIMITADA' },
        invoice: { ...invoice, lineItems: [{ ...taxedLine, description: 'Servicio <mensual> de soporte técnico y mantención preventiva' }] } as unknown as Invoice,
      }),
    );

    expect(dd).toContain('<RSR>SOCIEDAD DE INVERSIONES &quot;EL ROBLE&quot; &amp; CIA</RSR>');
    expect(dd).toContain('<IT1>Servicio &lt;mensual&gt; de soporte técnico y</IT1>');
  });

  it('refuses a character ISO-8859-1 does not have, by field, rather than sealing a timbre the SII cannot verify', () => {
    expect(() => issue(input({ buyer: { ...buyer, name: 'CAFÉ “EL SUR” LTDA' } }))).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.character_not_in_latin1', params: expect.objectContaining({ field: 'RznSocRecep', codePoint: 'U+201C' }) }),
    );
    expect(() => issue(input({ invoice: { ...invoice, lineItems: [{ ...taxedLine, description: 'Licencia 12 € / mes' }] } as unknown as Invoice }))).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.character_not_in_latin1', params: expect.objectContaining({ field: 'NmbItem' }) }),
    );
    // And the seal refuses one on its own, so no caller can sign bytes that are not the text.
    expect(() => signatures.sealSha1Latin1('<DD>€</DD>', privateKeyPem)).toThrow(/ISO-8859-1/);
  });

  it('dates the signature when it was signed, not at noon of the issue date', () => {
    const xml = build();
    expect(xml).toContain('<TmstFirma>2026-06-10T21:47:03</TmstFirma>');
    expect(xml).not.toContain('T12:00:00');
    expect(() => build({ signedAt: '2026-06-10' })).toThrow(expect.objectContaining({ messageKey: 'einvoicing.cl.signing_time_not_local_timestamp' }));
  });

  it('refuses a folio outside the range its authorisation covers', () => {
    // The SII verifies the timbre against the key it issued with that range.
    for (const folio of [99, 201]) {
      expect(() => build({ folio })).toThrow(expect.objectContaining({ messageKey: 'einvoicing.cl.folio_folio_outside_authorised_range_from' }));
    }
  });

  // ── Totals ─────────────────────────────────────────────────────────────────────────────────

  it('writes whole pesos, and refuses an amount with cents rather than rounding it into the document', () => {
    const xml = build();
    expect(xml).toContain('<MntNeto>1000000</MntNeto>');
    expect(xml).toContain('<TasaIVA>19</TasaIVA>');
    expect(xml).toContain('<IVA>190000</IVA>');
    expect(xml).toContain('<MntTotal>1190000</MntTotal>');

    expect(() => build({ invoice: { ...invoice, total: 1_190_000.5 } as Invoice })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.amount_not_whole_pesos', params: expect.objectContaining({ field: 'MntTotal' }) }),
    );
  });

  it('states no net amount, rate or VAT on an exenta, and marks its lines exempt', () => {
    const exempt = exemptInvoice;
    const xml = builder.build(input({ invoice: exempt, authorisation: exemptFolios }), { dd: '<DD/>', frmt: 'AAAA' });

    // Formato DTE v2.5, fields 107, 111 and 112: «no corresponde» on a 34. It wrote all three.
    expect(xml).toContain('<Totales>\n<MntExe>1000000</MntExe>\n<MntTotal>1000000</MntTotal>\n</Totales>');
    expect(xml).not.toContain('MntNeto');
    expect(xml).not.toContain('TasaIVA');
    expect(xml).not.toContain('<IVA>');
    expect(xml).toContain('<IndExe>1</IndExe>');

    expect(() => builder.build(input({ invoice: { ...exempt, tax: 190_000 } as Invoice, authorisation: exemptFolios }), { dd: '<DD/>', frmt: 'AAAA' })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.exempt_invoice_bears_vat' }),
    );
  });

  it('separates the exempt part of a factura afecta, line by line and in its totals', () => {
    const mixed = {
      ...invoice,
      subtotal: 1_100_000,
      exemptTotal: 100_000,
      total: 1_290_000,
      lineItems: [taxedLine, { ...taxedLine, description: 'Flete exento', price: 100_000, lineSubtotal: 100_000, taxTreatment: TaxTreatment.EXEMPT, taxRate: 0, taxAmount: 0 }],
    } as unknown as Invoice;

    const xml = build({ invoice: mixed });

    expect(xml).toContain('<MntNeto>1000000</MntNeto>\n<MntExe>100000</MntExe>\n<TasaIVA>19</TasaIVA>\n<IVA>190000</IVA>\n<MntTotal>1290000</MntTotal>');
    expect(xml.match(/<IndExe>1<\/IndExe>/g)).toHaveLength(1);
    expect(xml).toMatch(/<IndExe>1<\/IndExe>\n<NmbItem>Flete exento<\/NmbItem>/);
  });

  it('states the rate the taxed lines bear, and refuses two rather than taking the first or assuming 19', () => {
    const twoRates = { ...invoice, lineItems: [taxedLine, { ...taxedLine, taxRate: 0.1 }] } as unknown as Invoice;
    expect(() => build({ invoice: twoRates })).toThrow(expect.objectContaining({ messageKey: 'einvoicing.cl.vat_rate_not_single' }));
  });

  it('states the line and the document discounts, so the net amount is the sum of the lines', () => {
    const discounted = {
      ...invoice,
      subtotal: 950_000,
      discountTotal: 50_000,
      taxedTotal: 900_000,
      tax: 171_000,
      total: 1_071_000,
      lineItems: [{ ...taxedLine, discountAmount: 50_000, lineSubtotal: 950_000, documentDiscountAmount: 50_000 }],
    } as unknown as Invoice;

    const xml = build({ invoice: discounted });

    expect(xml).toContain('<QtyItem>1</QtyItem>\n<PrcItem>1000000</PrcItem>\n<DescuentoMonto>50000</DescuentoMonto>\n<MontoItem>950000</MontoItem>');
    expect(xml).toContain('<DscRcgGlobal>\n<NroLinDR>1</NroLinDR>\n<TpoMov>D</TpoMov>\n<TpoValor>$</TpoValor>\n<ValorDR>50000</ValorDR>\n</DscRcgGlobal>');
    expect(xml).toContain('<MntNeto>900000</MntNeto>');
  });

  it('refuses a document in another currency, which needs the SII’s OtraMoneda, rather than stating it in pesos', () => {
    expect(() => build({ invoice: { ...invoice, currencyCode: 'USD' } as Invoice })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.currency_not_supported' }),
    );
  });

  // ── Texts ──────────────────────────────────────────────────────────────────────────────────

  it('names an item by its first 80 characters and gives its whole description, instead of cutting it', () => {
    const description = 'Servicio de soporte técnico anual para la plataforma de facturación, con mantención preventiva y correctiva';
    const xml = build({ invoice: { ...invoice, lineItems: [{ ...taxedLine, description }] } as unknown as Invoice });

    expect(xml).toContain(`<NmbItem>${description.slice(0, 80).trimEnd()}</NmbItem>\n<DscItem>${description}</DscItem>`);
  });

  it.each([
    ['a buyer name longer than RznSocRecep takes', { buyer: { ...buyer, name: 'B'.repeat(101) } }, 'RznSocRecep'],
    ['a description longer than DscItem takes', { invoice: { ...invoice, lineItems: [{ ...taxedLine, description: 'D'.repeat(1001) }] } as unknown as Invoice }, 'DscItem'],
    ['a company name longer than RznSoc takes', { organization: { ...organization, legalName: 'E'.repeat(101) } as Organization }, 'RznSoc'],
  ])('refuses %s, naming it, rather than cutting it with nothing said', (_case, overrides, field) => {
    expect(() => build(overrides as Partial<SiiBuildInput>)).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.text_too_long', params: expect.objectContaining({ field }) }),
    );
  });

  // ── Identity and references ────────────────────────────────────────────────────────────────

  it('gives the document an id its signature references, and the signature covers exactly that element', () => {
    const xml = signed(build());
    expect(xml).toContain('<Documento ID="DTE-33-150">');
    expect(xml).toMatch(/<Reference URI="#DTE-33-150">/);
    expect(xml).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
    expect(xml).toMatch(/<KeyInfo><KeyValue><RSAKeyValue><Modulus>[A-Za-z0-9+/=\n]+<\/Modulus><Exponent>AQAB<\/Exponent><\/RSAKeyValue><\/KeyValue><X509Data><X509Certificate>/);
  });

  it('writes the type the document was numbered as: afecta, nota de crédito, nota de débito', () => {
    expect(build()).toContain('<TipoDTE>33</TipoDTE>');
    expect(build({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61' } as Invoice, modifies: REFERENCE })).toContain('<TipoDTE>61</TipoDTE>');
    expect(build({ invoice: { ...invoice, type: InvoiceType.DEBIT_NOTE, fiscalDocumentType: '56' } as Invoice, modifies: REFERENCE })).toContain('<TipoDTE>56</TipoDTE>');
  });

  it('refers to the document it corrects by the folio the SII granted, with what it does to it', () => {
    const xml = build({
      invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61', adjustmentReason: 'ANNULMENT' } as Invoice,
      modifies: { ...REFERENCE, reasonCode: '1', reasonText: 'Operación anulada por acuerdo' },
    });

    expect(xml).toContain(
      '<Referencia>\n<NroLinRef>1</NroLinRef>\n<TpoDocRef>33</TpoDocRef>\n<FolioRef>77</FolioRef>\n<FchRef>2026-06-10</FchRef>\n<CodRef>1</CodRef>\n<RazonRef>Operación anulada por acuerdo</RazonRef>\n</Referencia>',
    );
    // Before the timbre, where the schema puts it.
    expect(xml.indexOf('<Referencia>')).toBeLessThan(xml.indexOf('<TED'));
  });

  it('refuses a reference without the folio its document recorded, rather than reading digits out of its number', () => {
    // It wrote `modifiedNumber.replace(/\D/g, '')` in its place.
    const note = { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61' } as Invoice;
    expect(() => build({ invoice: note, modifies: { ...REFERENCE, fiscalNumber: 'F-0077', sequence: null } })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.modified_document_has_no_authority_sequence' }),
    );
    expect(() => build({ invoice: note, modifies: { ...REFERENCE, reasonText: 'R'.repeat(91) } })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.text_too_long', params: expect.objectContaining({ field: 'RazonRef' }) }),
    );
  });

  it('refuses a note whose reason its market publishes no CodRef for', () => {
    const note = { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61' } as Invoice;
    expect(() => build({ invoice: note, modifies: { ...REFERENCE, reasonCode: null } })).toThrow(/adjustment_reason_has_no_authority_code/);
  });

  it('refuses a buyer named by a document other than a Chilean RUT, instead of writing it as one', () => {
    expect(() => build({ buyer: { ...buyer, identity: { taxId: 'X1234567', document: { code: 'PASSPORT', country: 'XX' } }, kind: 'individual' } })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.buyer_document_not_declared_for_regime' }),
    );
    expect(() => build({ buyer: { ...buyer, identity: null, kind: null } })).toThrow(expect.objectContaining({ messageKey: 'einvoicing.cl.customer_customer_has_no_rut' }));
  });

  it('writes both RUTs as the SII does, with a hyphen before the check character', () => {
    const xml = build();
    expect(xml).toContain('<RUTEmisor>76123456-7</RUTEmisor>');
    expect(xml).toContain('<RUTRecep>77987654-3</RUTRecep>');
  });

  // ── Emisor and receptor (L-8b3c) ───────────────────────────────────────────────────────────

  it('states the giro and activity the company declared, and the address and comuna it is issued from', () => {
    const xml = build();

    expect(xml).toContain('<GiroEmis>Venta al por menor de computadores</GiroEmis>');
    expect(xml).not.toContain('retail');
    expect(xml).toContain('<Acteco>474100</Acteco>');
    expect(xml).toContain('<DirOrigen>Av. Providencia 1234</DirOrigen>\n<CmnaOrigen>Providencia</CmnaOrigen>\n<CiudadOrigen>Santiago</CiudadOrigen>');
    expect(build({ origin: { address: 'Av. Providencia 1234', comuna: 'Providencia', city: null } })).not.toContain('CiudadOrigen');
  });

  it('states the giro the buyer answered, after its name, and its address and comuna', () => {
    expect(build()).toContain(
      '<RUTRecep>77987654-3</RUTRecep>\n<RznSocRecep>CLIENTE VALPARAISO LTDA</RznSocRecep>\n<GiroRecep>Comercio al por mayor de insumos</GiroRecep>\n<DirRecep>Av. Brasil 1234</DirRecep>\n<CmnaRecep>Valparaíso</CmnaRecep>',
    );
  });

  it('refuses a buyer that has not answered its giro, naming the field, rather than sending one for it', () => {
    expect(() => build({ buyer: { ...buyer, fiscalProfile: {} } })).toThrow(
      expect.objectContaining({ messageKey: 'invoices.buyer_fiscal_field_missing', params: expect.objectContaining({ field: 'Giro comercial', authority: 'SII' }) }),
    );
  });

  it('leaves a note’s receptor address out when its buyer has none, which a note may', () => {
    const xml = build({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '61' } as Invoice, modifies: REFERENCE, buyer: { ...buyer, address: null, city: null } });

    expect(xml).not.toContain('DirRecep');
    expect(xml).not.toContain('CmnaRecep');
    expect(xml).toContain('<GiroRecep>Comercio al por mayor de insumos</GiroRecep>');
  });
});
