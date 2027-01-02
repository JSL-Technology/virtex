import { FiscalDocumentRefusedError } from '../fiscal-regime.types';
import { testSigningCertificate } from '../signing-certificate.testing';
import { XmlSignatureService } from '../xml-signature.service';
import { NfeBuilder } from './nfe.builder';
import { NfeSchemaValidatorService } from './nfe-schema-validator.service';

/**
 * The NF-e schema validator against the official files of the Pacote de Liberação 010i v1.03
 * (`docs/fiscal/br-brasil/02-xsd`, F-53a). It is exercised with a document written element by
 * element from `leiauteNFe_v4.00.xsd` rather than one the builder makes, so what these tests say
 * about the validator does not depend on the builder.
 */
describe('NfeSchemaValidatorService (PL_010i v1.03)', () => {
  const schema = new NfeSchemaValidatorService();
  const signatures = new XmlSignatureService();
  const certificate = testSigningCertificate();
  afterAll(() => schema.onModuleDestroy());

  const key = (() => {
    const body =
      '35' +
      '2606' +
      '12345678000195' +
      '55' +
      '001' +
      '000000123' +
      '1' +
      '48213596';
    return body + new NfeBuilder().modulus11(body);
  })();
  const id = `NFe${key}`;

  /** An NF-e of one item, with the groups the leiaute 4.00 requires, unsigned. */
  function unsigned(overrides: { pag?: string } = {}): string {
    const pag =
      overrides.pag ??
      '<pag><detPag><indPag>0</indPag><tPag>01</tPag><vPag>1000.00</vPag></detPag></pag>';
    return (
      `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="${id}" versao="4.00">` +
      `<ide><cUF>35</cUF><cNF>48213596</cNF><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie>` +
      `<nNF>123</nNF><dhEmi>2026-06-10T10:15:00-03:00</dhEmi><tpNF>1</tpNF><idDest>2</idDest><cMunFG>3550308</cMunFG>` +
      `<tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${key.slice(-1)}</cDV><tpAmb>2</tpAmb><finNFe>1</finNFe>` +
      `<indFinal>0</indFinal><indPres>1</indPres><procEmi>0</procEmi><verProc>virtex</verProc></ide>` +
      `<emit><CNPJ>12345678000195</CNPJ><xNome>INDUSTRIA PAULISTA LTDA</xNome><enderEmit><xLgr>Av. Paulista</xLgr>` +
      `<nro>1000</nro><xBairro>Bela Vista</xBairro><cMun>3550308</cMun><xMun>São Paulo</xMun><UF>SP</UF><CEP>01310100</CEP>` +
      `</enderEmit><IE>110042490114</IE><CRT>3</CRT></emit>` +
      `<dest><CNPJ>98765432000110</CNPJ><xNome>DISTRIBUIDORA CARIOCA LTDA</xNome><enderDest><xLgr>Rua da Praia</xLgr>` +
      `<nro>50</nro><xBairro>Centro</xBairro><cMun>3304557</cMun><xMun>Rio de Janeiro</xMun><UF>RJ</UF><CEP>20040020</CEP>` +
      `</enderDest><indIEDest>1</indIEDest><IE>86321140</IE></dest>` +
      `<det nItem="1"><prod><cProd>PI-001</cProd><cEAN>SEM GTIN</cEAN><xProd>Peça industrial</xProd><NCM>84129090</NCM>` +
      `<CFOP>6102</CFOP><uCom>PC</uCom><qCom>2.0000</qCom><vUnCom>500.0000000000</vUnCom><vProd>1000.00</vProd>` +
      `<cEANTrib>SEM GTIN</cEANTrib><uTrib>PC</uTrib><qTrib>2.0000</qTrib><vUnTrib>500.0000000000</vUnTrib><indTot>1</indTot></prod>` +
      `<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>1000.00</vBC><pICMS>12.00</pICMS>` +
      `<vICMS>120.00</vICMS></ICMS00></ICMS></imposto></det>` +
      `<total><ICMSTot><vBC>1000.00</vBC><vICMS>120.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP>` +
      `<vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>1000.00</vProd>` +
      `<vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol>` +
      `<vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>1000.00</vNF></ICMSTot></total>` +
      `<transp><modFrete>9</modFrete></transp>${pag}</infNFe></NFe>`
    );
  }

  const signed = (xml: string) =>
    signatures.signSha1EnvelopedById(xml, certificate, {
      appendTo: 'NFe',
      elementId: id,
    });

  it('finds the official schema in the repository and accepts an NF-e written from it, signed in its profile', async () => {
    await expect(schema.violations(signed(unsigned()))).resolves.toEqual([]);
  });

  it('refuses the same NF-e signed with SHA-256, as it used to be: the schema fixes rsa-sha1 and sha1', async () => {
    const violations = await schema.violations(
      signatures.sign(unsigned(), certificate, {
        appendTo: 'NFe',
        referenceUri: `#${id}`,
      }),
    );
    expect(violations.join('\n')).toMatch(/Algorithm/);
    expect(violations.join('\n')).toMatch(/rsa-sha1|#sha1/);
  });

  it('refuses an NF-e without its signature', async () => {
    const violations = await schema.violations(unsigned());
    expect(violations.join('\n')).toMatch(/Signature/);
  });

  it('refuses an NF-e without pag, which the leiaute 4.00 requires', async () => {
    const violations = await schema.violations(signed(unsigned({ pag: '' })));
    expect(violations.join('\n')).toMatch(/pag/);
  });

  it('names every violation in a FiscalDocumentRefusedError, with the element it is about', async () => {
    const refused = await schema
      .assertValid(signed(unsigned({ pag: '' })))
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(refused).toBeInstanceOf(FiscalDocumentRefusedError);
    const problems = (refused as FiscalDocumentRefusedError).issues;
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toMatchObject({
      messageKey: 'einvoicing.br.document_fails_nfe_schema',
      params: { schema: 'nfe_v4.00.xsd' },
    });
  });
});
