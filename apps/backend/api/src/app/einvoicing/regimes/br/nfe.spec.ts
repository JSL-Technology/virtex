import { NfeBuilder, NfeBuildInput, NfeIssuer } from './nfe.builder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import type { DocumentBuyer } from '../document-buyer';

/**
 * Brazil — Nota Fiscal Eletrônica 4.00.
 *
 * The chave de acesso and the element the signature must reference are what decide whether SEFAZ
 * accepts the document. The check digit is modulus 11 with weights 2..9, and both remainders below
 * 2 give 0 — which is *not* Ecuador's rule, where a remainder of 1 gives 1. Using one country's
 * rule for the other produces a wrong key roughly one time in six.
 */
describe('NFe 4.00', () => {
  const builder = new NfeBuilder();

  // A Brazilian issuer: every company is in a market (`FK_organizations_country`).
  const organization = {
    id: 'org-1',
    country: 'BR',
    legalName: 'INDUSTRIA PAULISTA LTDA',
    taxId: '12.345.678/0001-95',
    address: 'Av. Paulista 1000',
    city: 'São Paulo',
    state: 'SP',
    postalCode: '01310-100',
    fiscalProfile: { regimeTributario: '3', inscricaoEstadual: '110.042.490.114' },
    timezone: 'America/Sao_Paulo',
  } as unknown as Organization;

  /** The IE and CRT the adapter resolved from that profile, by the market's rule (L-8b3d). */
  const issuer: NfeIssuer = { stateRegistration: '110042490114', taxRegime: '3' };

  // The buyer as the invoice froze it (L-8b2): the number in the catalogue's canonical form, as the
  // customer record stores it, with the document it is — the builder states the buyer's document
  // type from this, not from the length of the number (A-02) — and the address of the sale.
  const buyer: DocumentBuyer = {
    name: 'DISTRIBUIDORA CARIOCA LTDA',
    identity: { taxId: '98765432000110', document: { code: 'CNPJ', country: 'BR' } },
    kind: 'company',
    address: 'Rua da Praia 50',
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: 'Rio de Janeiro',
    stateOrProvince: 'RJ',
    postalCode: '20040-020',
    country: 'BR',
    // What its market asks of a buyer beyond its document (L-8b3d): a contribuinte de ICMS, with the
    // IE its state registered it under, written as the state prints it.
    fiscalProfile: { indicadorIE: '1', inscricaoEstadual: '86.321.140' },
  };

  const invoice = {
    id: 'inv-1',
    invoiceNumber: 'FAC-9',
    // The AUTHORISED number, which is what the authority reads. `invoiceNumber` is this product's
    // own document sequence and carries no fiscal force: the builders used to read it, so a
    // document would have gone out numbered from the internal counter rather than from the range
    // the authority granted.
    fiscalNumber: '123',
    customerId: 'cus-1',
    issueDate: '2026-06-10',
    // The moment it was issued: 15:45 in São Paulo.
    issuedAt: new Date('2026-06-10T18:45:00Z'),
    currencyCode: 'BRL',
    subtotal: 1_000,
    taxedTotal: 1_000,
    tax: 180,
    total: 1_180,
    discountTotal: 0,
    type: InvoiceType.INVOICE,
    // What the market's numbering recorded at issuance (markets/<cc>/documents.ts).
    fiscalDocumentType: '55',
    fiscalSequence: 123,
    fiscalSeries: '1',
    lineItems: [
      {
        description: 'Peça industrial',
        quantity: 2,
        price: 500,
        lineSubtotal: 1_000,
        taxableBase: 1_000,
        taxRate: 0.18,
        taxAmount: 180,
        fiscalCodes: { ncm: '84129090', cfop: '6102', uCom: 'PC', cProd: 'PI-001', origem: '0', cstIcms: '00' },
      },
    ],
  } as unknown as Invoice;

  /**
   * The NF-e a devolução or a complementar refers to, as `modifiedDocumentOf` resolves it.
   *
   * The chave de acesso is its identity: forty-four digits the issuer computed and the SEFAZ
   * authorised the document under.
   */
  const REFERENCE = {
    fiscalNumber: '77',
    documentType: '55',
    issueDate: '2026-06-01',
    documentKey: '35260612345678000190550010000000771123456780',
    authorityHandle: null,
    sequence: 77,
    series: '1',
    reasonCode: null,
    reasonText: null,
  };

  const input = (overrides: Partial<NfeBuildInput> = {}): NfeBuildInput => ({
    invoice,
    organization,
    buyer,
    stateCode: '35',
    municipalityCode: '3550308',
    environment: '2',
    series: '1',
    // A code B03-10 accepts: the one this suite used, `12345678`, is one it refuses by name.
    numericCode: '40716359',
    issuingApplication: 'Virtex 1.4.0',
    issuer,
    ...overrides,
  });

  /** The invoice with its one line's ICMS codes replaced, the NCM and CFOP kept. */
  const withLines = (codes: readonly Record<string, string>[]): Invoice =>
    ({
      ...invoice,
      lineItems: codes.map((code) => ({ ...invoice.lineItems[0], fiscalCodes: { ncm: '84129090', cfop: '6102', ...code } })),
    }) as unknown as Invoice;

  describe('the chave de acesso', () => {
    it('is forty-four digits in the order SEFAZ fixes', () => {
      const key = builder.accessKey(input());

      expect(key).toHaveLength(44);
      expect(key.slice(0, 2)).toBe('35'); // cUF — São Paulo
      expect(key.slice(2, 6)).toBe('2606'); // AAMM
      expect(key.slice(6, 20)).toBe('12345678000195'); // CNPJ, digits only
      expect(key.slice(20, 22)).toBe('55'); // modelo NF-e
      expect(key.slice(22, 25)).toBe('001'); // série
      expect(key.slice(25, 34)).toBe('000000123'); // nNF
      expect(key.slice(34, 35)).toBe('1'); // tpEmis
      expect(key.slice(35, 43)).toBe('40716359'); // cNF
    });

    it('closes with a modulus-11 check digit over the other forty-three', () => {
      const key = builder.accessKey(input());
      const body = key.slice(0, 43);

      // Recomputed independently: weights 2..9 cycling from the right.
      let total = 0;
      let weight = 2;
      for (let index = body.length - 1; index >= 0; index--) {
        total += Number(body[index]) * weight;
        weight = weight === 9 ? 2 : weight + 1;
      }
      const remainder = total % 11;
      expect(key.slice(43)).toBe(remainder < 2 ? '0' : String(11 - remainder));
    });

    it('gives 0 for both remainders below two, which is not Ecuador’s rule', () => {
      // Ecuador answers 1 for a remainder of 1. Reusing that rule here produces a wrong key about
      // one time in six — frequent enough to be noticed in production, rare enough to pass a small
      // suite.
      expect(builder.modulus11('0')).toBe('0');
      // A single `6` weighted by 2 leaves a remainder of 1.
      expect(builder.modulus11('6')).toBe('0');
    });

    it('changes with the issuing state, because SEFAZ is not federal', () => {
      expect(builder.accessKey(input({ stateCode: '35' }))).not.toBe(
        builder.accessKey(input({ stateCode: '33' })),
      );
    });
  });

  describe('the document', () => {
    it('puts the key on infNFe, which is the element the signature references', () => {
      const { xml, accessKey } = builder.build(input());

      // A signature over the envelope is structurally valid XML-DSig and is rejected on receipt.
      expect(xml).toContain(`<infNFe Id="NFe${accessKey}" versao="4.00">`);
    });

    it('states the operation as interstate when the two states differ', () => {
      // SP to RJ. `idDest` is decided by the two addresses, not chosen by the seller.
      expect(builder.build(input()).xml).toContain('<idDest>2</idDest>');

      const sameState = builder.build(
        input({ buyer: { ...buyer, stateOrProvince: 'SP' } }),
      );
      expect(sameState.xml).toContain('<idDest>1</idDest>');
    });

    it('carries the NCM and the CFOP the product declares', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('<NCM>84129090</NCM>');
      expect(xml).toContain('<CFOP>6102</CFOP>');
      expect(xml).toContain('<uCom>PC</uCom>');
    });

    it('refuses a line with no NCM rather than inventing a classification', () => {
      // NCM classifies the merchandise and CFOP the operation. Neither can be inferred from a
      // description, and a wrong one misstates the operation to the state.
      const noNcm = {
        ...invoice,
        lineItems: [{ ...invoice.lineItems[0], fiscalCodes: { cfop: '6102' } }],
      } as unknown as Invoice;

      expect(() => builder.build(input({ invoice: noNcm }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.br.line_line_has_no_key_set' }),
      );
    });

    it('identifies the buyer as CNPJ or CPF by the recorded document type, not the length', () => {
      expect(builder.build(input()).xml).toContain('<CNPJ>98765432000110</CNPJ>');

      const individual = builder.build(
        input({
          buyer: {
            ...buyer,
            identity: { taxId: '12345678909', document: { code: 'CPF', country: 'BR' } },
            kind: 'individual',
            fiscalProfile: { indicadorIE: '9' },
          },
        }),
      );
      expect(individual.xml).toContain('<CPF>12345678909</CPF>');
      // The standing the buyer declared, not one taken from the kind of its document.
      expect(individual.xml).toContain('<indIEDest>9</indIEDest>');
    });

    it('refuses a buyer document the NF-e has no element for, instead of writing it as a CPF', () => {
      // A passport went in the CPF's place (`?? 'CPF'`): SEFAZ read a foreigner as a Brazilian
      // natural person with a malformed number (L-8b2).
      for (const document of [
        { code: 'PASSPORT', country: 'XX' },
        { code: 'RNC', country: 'DO' },
      ]) {
        expect(() =>
          builder.build(input({ buyer: { ...buyer, identity: { taxId: 'X1234567', document } } })),
        ).toThrow(expect.objectContaining({ messageKey: 'einvoicing.buyer_document_not_declared_for_regime' }));
      }
    });

    it('states the buyer\'s address as the document froze it', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('<xLgr>Rua da Praia 50</xLgr>');
      expect(xml).toContain('<xMun>Rio de Janeiro</xMun>');
      expect(xml).toContain('<CEP>20040020</CEP>');
    });

    it('states the totals SEFAZ reconciles the lines against', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('<vProd>1000.00</vProd>');
      expect(xml).toContain('<vICMS>180.00</vICMS>');
      expect(xml).toContain('<vNF>1180.00</vNF>');
    });

    /**
     * The emitter and the recipient state what each declared (L-8b3d). The builder wrote an empty IE
     * and a CRT of `3` for every company, took every CNPJ for a contribuinte de ICMS and every CPF
     * for a não contribuinte, and never sent the recipient's IE.
     */
    describe('what the emitter and the recipient declared', () => {
      const withBuyer = (fiscalProfile: Record<string, string>, change: Partial<DocumentBuyer> = {}) =>
        input({ buyer: { ...buyer, ...change, fiscalProfile } });

      it('states the IE and the CRT the adapter resolved', () => {
        expect(builder.build(input()).xml).toMatch(/<IE>110042490114<\/IE>\s*<CRT>3<\/CRT>/);
        const simples = builder.build(
          input({
            issuer: { stateRegistration: 'ISENTO', taxRegime: '1' },
            invoice: withLines([{ origem: '0', csosn: '102' }]),
          }),
        );
        expect(simples.xml).toMatch(/<IE>ISENTO<\/IE>\s*<CRT>1<\/CRT>/);
      });

      it('states a contribuinte with its IE in digits, right after indIEDest', () => {
        expect(builder.build(input()).xml).toMatch(/<indIEDest>1<\/indIEDest>\s*<IE>86321140<\/IE>/);
      });

      it('states an isento without an IE, and a company that pays no ICMS as a não contribuinte', () => {
        const isento = builder.build(withBuyer({ indicadorIE: '2' })).xml;
        expect(isento).toContain('<indIEDest>2</indIEDest>');
        expect(isento).not.toMatch(/<dest>[\s\S]*<IE>[\s\S]*<\/dest>/);

        // A CNPJ does not make a contribuinte: a company that pays no ICMS says so.
        const company = builder.build(withBuyer({ indicadorIE: '9' })).xml;
        expect(company).toContain('<CNPJ>98765432000110</CNPJ>');
        expect(company).toContain('<indIEDest>9</indIEDest>');
        expect(company).not.toMatch(/<dest>[\s\S]*<IE>[\s\S]*<\/dest>/);

        // A não contribuinte may hold an IE, and states it when it does (MOC E17).
        expect(builder.build(withBuyer({ indicadorIE: '9', inscricaoEstadual: '86321140' })).xml).toMatch(
          /<indIEDest>9<\/indIEDest>\s*<IE>86321140<\/IE>/,
        );
      });

      it.each<[string, Record<string, string>, string]>([
        ['no standing', {}, 'invoices.buyer_fiscal_field_missing'],
        ['a contribuinte without its IE', { indicadorIE: '1' }, 'invoices.buyer_fiscal_field_missing'],
        ['an isento that states an IE', { indicadorIE: '2', inscricaoEstadual: '86321140' }, 'invoices.buyer_fiscal_field_invalid'],
        ['a standing the SEFAZ does not define', { indicadorIE: '3' }, 'invoices.buyer_fiscal_field_invalid'],
        ['an IE of one digit', { indicadorIE: '1', inscricaoEstadual: '8' }, 'invoices.buyer_fiscal_field_invalid'],
      ])('refuses a recipient with %s, naming the field', (_case, fiscalProfile, messageKey) => {
        expect(() => builder.build(withBuyer(fiscalProfile))).toThrow(expect.objectContaining({ messageKey }));
      });
    });

    /**
     * The ICMS group follows the issuer's regime and the product's code (L-8b3d): every line went in
     * `ICMS00` with `CST` `00` and origin `0` when the product stated none.
     */
    describe('the ICMS group', () => {
      it('states a taxed line in ICMS00 with its base, rate and value', () => {
        const { xml } = builder.build(input());
        expect(xml).toMatch(
          /<ICMS00>\s*<orig>0<\/orig>\s*<CST>00<\/CST>\s*<modBC>3<\/modBC>\s*<vBC>1000.00<\/vBC>\s*<pICMS>18.00<\/pICMS>\s*<vICMS>180.00<\/vICMS>\s*<\/ICMS00>/,
        );
      });

      it('states an exempt, untaxed or suspended line in ICMS40, without a base, and leaves it out of the totals', () => {
        for (const cst of ['40', '41', '50']) {
          const { xml } = builder.build(input({ invoice: withLines([{ origem: '1', cstIcms: cst }]) }));
          expect(xml).toMatch(new RegExp(`<ICMS40>\\s*<orig>1</orig>\\s*<CST>${cst}</CST>\\s*</ICMS40>`));
          expect(xml).toMatch(/<ICMSTot>\s*<vBC>0.00<\/vBC>\s*<vICMS>0.00<\/vICMS>/);
        }
      });

      it('states a line whose ICMS the substitution already collected in ICMS60', () => {
        expect(builder.build(input({ invoice: withLines([{ origem: '0', cstIcms: '60' }]) })).xml).toMatch(
          /<ICMS60>\s*<orig>0<\/orig>\s*<CST>60<\/CST>\s*<\/ICMS60>/,
        );
      });

      it('states a Simples Nacional line by its CSOSN, never by a CST', () => {
        const simples = { stateRegistration: '110042490114', taxRegime: '1' } as const;
        for (const csosn of ['102', '103', '300', '400']) {
          const { xml } = builder.build(input({ issuer: simples, invoice: withLines([{ origem: '0', csosn }]) }));
          expect(xml).toMatch(new RegExp(`<ICMSSN102>\\s*<orig>0</orig>\\s*<CSOSN>${csosn}</CSOSN>\\s*</ICMSSN102>`));
          expect(xml).not.toContain('<CST>');
        }
        expect(builder.build(input({ issuer: { ...simples, taxRegime: '4' }, invoice: withLines([{ origem: '0', csosn: '500' }]) })).xml).toMatch(
          /<ICMSSN500>\s*<orig>0<\/orig>\s*<CSOSN>500<\/CSOSN>\s*<\/ICMSSN500>/,
        );
        // A regime normal company's CST is not read for a Simples Nacional one.
        expect(() => builder.build(input({ issuer: simples }))).toThrow(
          expect.objectContaining({ messageKey: 'einvoicing.br.line_line_has_no_key_set', params: expect.objectContaining({ key: 'CSOSN' }) }),
        );
      });

      it('totals the ICMS of the lines that state it, not the invoice tax', () => {
        const twoLines = {
          ...invoice,
          lineItems: [
            invoice.lineItems[0],
            { ...invoice.lineItems[0], description: 'Peça isenta', fiscalCodes: { ...invoice.lineItems[0].fiscalCodes, cstIcms: '40' } },
            { ...invoice.lineItems[0], description: 'Peça de reposição', lineSubtotal: 250.5, taxableBase: 250.5, taxAmount: 45.09 },
          ],
        } as unknown as Invoice;
        expect(builder.build(input({ invoice: twoLines })).xml).toMatch(/<ICMSTot>\s*<vBC>1250.50<\/vBC>\s*<vICMS>225.09<\/vICMS>/);
      });

      it.each<[string, Record<string, string>, string, string]>([
        ['no origin', { cstIcms: '00' }, 'einvoicing.br.line_line_has_no_key_set', 'orig'],
        ['no CST', { origem: '0' }, 'einvoicing.br.line_line_has_no_key_set', 'CST'],
      ])('refuses a line with %s rather than supplying one', (_case, codes, messageKey, key) => {
        expect(() => builder.build(input({ invoice: withLines([codes]) }))).toThrow(
          expect.objectContaining({ messageKey, params: expect.objectContaining({ key }) }),
        );
      });

      it.each<[string, NfeIssuer['taxRegime'], Record<string, string>, string]>([
        ['a CST with reduced base', '3', { origem: '0', cstIcms: '20' }, 'CST 20'],
        ['a CST with substitution to collect', '3', { origem: '0', cstIcms: '10' }, 'CST 10'],
        ['a CSOSN with credit', '1', { origem: '0', csosn: '101' }, 'CSOSN 101'],
        ['a CSOSN of another regime', '1', { origem: '0', csosn: '900' }, 'CSOSN 900'],
      ])('refuses %s, whose group it does not write, by the code the product declared', (_case, taxRegime, codes, code) => {
        expect(() =>
          builder.build(input({ issuer: { ...issuer, taxRegime }, invoice: withLines([codes]) })),
        ).toThrow(expect.objectContaining({ messageKey: 'einvoicing.br.icms_situation_not_supported', params: expect.objectContaining({ code }) }));
      });
    });

    /**
     * A return and a complement refer to the NF-e they correct.
     *
     * The builder wrote no `NFref` at all (audit FAC-INV-05 / MP-10): a devolução was authorised
     * as an operation of its own, and the SEFAZ had no way to tie it to the sale it reversed — so
     * the taxpayer could not prove the reversal either.
     */
    it('issues a return as finality 4, referring to the NF-e it reverses', () => {
      const { xml } = builder.build(
        input({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE } as Invoice, modifies: REFERENCE }),
      );

      expect(xml).toContain('<finNFe>4</finNFe>');
      expect(xml).toContain('Devolucao de venda');
      expect(xml).toContain(
        '<NFref><refNFe>35260612345678000190550010000000771123456780</refNFe></NFref>',
      );
      // The goods come back in: a return declared as a saída states the opposite of what happened.
      expect(xml).toContain('<tpNF>0</tpNF>');
      // Where the schema puts it (`TNFe/infNFe/ide`): after `verProc`, the last element of `ide`
      // before it. It was written after `cMunFG`, where the schema refuses it (F-53a).
      expect(xml).toMatch(/<verProc>[^<]*<\/verProc><NFref>/);
      expect(xml).toMatch(/<\/NFref><\/ide>/);
    });

    it('issues a complement as finality 2, referring to the NF-e it completes', () => {
      // Brazil has no debit note: an NF-e complementar adds value to a document already authorised,
      // and names it the same way.
      const { xml } = builder.build(
        input({ invoice: { ...invoice, type: InvoiceType.DEBIT_NOTE } as Invoice, modifies: REFERENCE }),
      );

      expect(xml).toContain('<finNFe>2</finNFe>');
      expect(xml).toContain('Complemento de valor');
      expect(xml).toContain('<refNFe>35260612345678000190550010000000771123456780</refNFe>');
      // A complement accompanies the same outbound operation, so it is still a saída.
      expect(xml).toContain('<tpNF>1</tpNF>');
    });

    it('issues an ordinary sale as finality 1, referring to nothing', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('<finNFe>1</finNFe>');
      expect(xml).not.toContain('NFref');
      expect(xml).toContain('<tpNF>1</tpNF>');
    });

    it('refuses a return that names no NF-e, and one whose NF-e has no chave', () => {
      expect(() =>
        builder.build(input({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE } as Invoice })),
      ).toThrow(/note_must_name_the_document_it_modifies/);

      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE } as Invoice,
            modifies: { ...REFERENCE, documentKey: null },
          }),
        ),
      ).toThrow(/modified_document_has_no_authority_key/);
    });

    /**
     * `dhEmi` is the moment the NF-e was issued, on the company's clock, with that clock's offset
     * (F-53a). It was the issue date at `12:00:00`, or the UTC time of day, labelled `-03:00`.
     */
    describe('the moment of emission', () => {
      const issuedAt = (at: string, timezone = 'America/Sao_Paulo') =>
        input({
          invoice: { ...invoice, issuedAt: new Date(at) } as Invoice,
          organization: { ...organization, timezone } as unknown as Organization,
        });

      it('states when it was issued, in the company’s zone, with its offset', () => {
        expect(builder.build(input()).xml).toContain('<dhEmi>2026-06-10T15:45:00-03:00</dhEmi>');
        // Manaus is an hour behind São Paulo, all year: a fixed `-03:00` stated another instant.
        expect(builder.build(issuedAt('2026-06-10T18:45:00Z', 'America/Manaus')).xml).toContain('<dhEmi>2026-06-10T14:45:00-04:00</dhEmi>');
      });

      it('takes the key’s year and month from that moment, so an evening sale stays in its month', () => {
        // 01:10 UTC on 1 July is 22:10 on 30 June in São Paulo: a June NF-e, whose key says June
        // (rejeição 561 otherwise). Read from the UTC date, both said July.
        const late = issuedAt('2026-07-01T01:10:00Z');
        expect(builder.build(late).xml).toContain('<dhEmi>2026-06-30T22:10:00-03:00</dhEmi>');
        expect(builder.accessKey(late).slice(2, 6)).toBe('2606');
      });

      it('refuses a document that has no moment of issue, rather than dating it at noon', () => {
        expect(() => builder.build(input({ invoice: { ...invoice, issuedAt: null } as Invoice }))).toThrow(
          expect.objectContaining({ messageKey: 'einvoicing.document_has_no_issue_moment' }),
        );
      });
    });

    describe('the numeric code and the application', () => {
      it.each([
        ['12345678', 'consecutive-digits'],
        ['90123456', 'consecutive-digits'],
        ['00000000', 'repeated-digit'],
        ['77777777', 'repeated-digit'],
        // The document's own number, 123.
        ['00000123', 'document-number'],
      ])('refuses the code %s, which rule B03-10 forbids (%s)', (numericCode, rule) => {
        expect(() => builder.build(input({ numericCode }))).toThrow(
          expect.objectContaining({ messageKey: 'einvoicing.br.numeric_code_refused', params: { code: numericCode, rule } }),
        );
      });

      it('states the application that issued it in verProc, and refuses one verProc cannot hold', () => {
        expect(builder.build(input()).xml).toContain('<verProc>Virtex 1.4.0</verProc>');
        for (const issuingApplication of ['', ' Virtex', 'Virtex 1.4.0-release.12']) {
          expect(() => builder.build(input({ issuingApplication }))).toThrow(
            expect.objectContaining({ messageKey: 'einvoicing.br.issuing_application_not_stated' }),
          );
        }
      });
    });

    it.each([
      ['el emisor sin CNPJ', { organization: { ...organization, taxId: '123' } as unknown as Organization }, 'einvoicing.br.organization_has_no_valid_cnpj_nf'],
      ['el receptor sin documento', { buyer: { ...buyer, identity: null, kind: null } }, 'einvoicing.br.customer_customer_has_neither_cnpj_nor'],
      ['sin códigos IBGE', { municipalityCode: '' }, 'einvoicing.br.ibge_codes_issuing_state_municipality_missing'],
    ])('refuses to build with %s', (_name, overrides, messageKey) => {
      expect(() => builder.build(input(overrides as Partial<NfeBuildInput>))).toThrow(
        expect.objectContaining({ messageKey }),
      );
    });
  });
});
