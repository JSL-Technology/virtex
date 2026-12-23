import { createHash, createVerify } from 'node:crypto';
import { createDeviceKeyPair, devicePublicKey, WebCrypto, WebCryptoKeyPair } from '@virtex/shared/offline-signing';
import { CompanyKey, companyKey, sealedKit, useWebCrypto } from '../../testing/signing-kit';
import type { CartLine } from './cart';
import { DocumentRefused } from './document-refused';
import { DocumentedSale, openDocumentIssuer } from './till-document';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  productId: 'p1', name: 'Champú «Brisa» & sal', sku: null, price: 13.25, quantity: 2, taxRate: 0.18, kind: 'GOOD', stock: 9, ...over,
});

/** R-05: the document a till issues by itself, with a key it can use and cannot read. */
describe('the documents a till signs', () => {
  let crypto: WebCrypto;
  let company: CompanyKey;
  let device: WebCryptoKeyPair;
  let publicKey: string;

  beforeAll(async () => {
    crypto = useWebCrypto();
    company = companyKey();
    device = await createDeviceKeyPair(crypto);
    publicKey = await devicePublicKey(crypto, device);
  });

  const issuer = async (over: Parameters<typeof sealedKit>[2] = {}) => openDocumentIssuer(crypto, sealedKit(company, publicKey, over), device.privateKey);
  const sale = (over: Partial<DocumentedSale> = {}): DocumentedSale => ({
    saleId: '0b6a1f7e-5d5c-4b52-9d8e-6b4f1a2c3d4e',
    fiscalNumber: 'E320000000051',
    numberExpiresOn: null,
    issuedAt: new Date('2026-12-22T21:04:05.678Z'),
    buyerTaxId: null,
    buyerName: null,
    lines: [line()],
    payments: [{ method: 'cash', amount: 50 }],
    changeDue: 18.73,
    ...over,
  });
  const field = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];

  it('takes a buyer whose check digit is wrong only when the authority lists them all the same', async () => {
    const credit = sale({ fiscalNumber: 'E310000000011', numberExpiresOn: '2099-12-31', buyerTaxId: '199000014', buyerName: 'QA-Con otro dígito SRL' });
    const strict = await issuer();
    expect([strict?.accepts('1-99-00001-3'), strict?.accepts('199000014')]).toEqual([true, false]);
    await expect(strict?.issue(credit)).rejects.toMatchObject({ messageKey: 'einvoicing.do.buyer_rnc_national_id_must_have' });
    const told = await openDocumentIssuer(crypto, sealedKit(company, publicKey), device.privateKey, (taxId) => taxId === '199000014');
    expect([told?.accepts('199000014'), told?.accepts('199000015')]).toEqual([true, false]);
    expect(field((await told?.issue(credit))?.payload ?? '', 'RNCComprador')).toBe('199000014');
  });

  it('signs the ticket it prints, at the hour of the company, with the key it was lent', async () => {
    const document = await (await issuer())?.issue(sale());
    const xml = document?.payload ?? '';

    expect(field(xml, 'eNCF')).toBe('E320000000051');
    expect(field(xml, 'NumeroFacturaInterna')).toBe('0B6A1F7E5D5C4B529D8E');
    expect(field(xml, 'MontoTotal')).toBe('31.27');
    expect(field(xml, 'MontoPago')).toBe('31.27');
    expect(field(xml, 'FechaHoraFirma')).toBe('22-12-2026 17:04:05');
    // The signature, checked with the company's public key and none of the product's code.
    const signedInfo = /<SignedInfo>[\s\S]*<\/SignedInfo>/.exec(xml)?.[0] ?? '';
    const canonical = signedInfo.replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">').replace(/<(\w+)( [^<>]*)\/>/g, '<$1$2></$1>');
    const value = field(xml, 'SignatureValue') ?? '';
    expect(createVerify('RSA-SHA256').update(canonical).verify(company.publicKey, value, 'base64')).toBe(true);
    expect(field(xml, 'DigestValue')).toHaveLength(createHash('sha256').digest('base64').length);

    expect(document?.stamp).toMatchObject({
      documentType: 'E32',
      status: 'CONTINGENCY',
      securityCode: value.slice(0, 6),
      signedAt: '22-12-2026 17:04:05',
      contingencyLegendKey: 'invoice.pdf.contingency_legend_do',
    });
    expect(document?.stamp.verificationUrl).toContain('ConsultaTimbreFC?RncEmisor=131246753&ENCF=E320000000051&MontoTotal=31.27');
    expect(document?.stamp.qrDataUri).toMatch(/^data:image\/png;base64,/);
  });

  it('issues a crédito fiscal to a buyer who gives an RNC and a name', async () => {
    const document = await (await issuer())?.issue(
      sale({ fiscalNumber: 'E310000000007', numberExpiresOn: '2027-12-31', buyerTaxId: '101-12345-1', buyerName: 'Ferretería Sol SRL' }),
    );
    expect(field(document?.payload ?? '', 'RNCComprador')).toBe('101123451');
    expect(field(document?.payload ?? '', 'FechaVencimientoSecuencia')).toBe('31-12-2027');
    expect(document?.stamp.verificationUrl).toContain('/ConsultaTimbre?');
  });

  it('refuses a sale the authority would not take, saying which rule it breaks', async () => {
    const till = await issuer();
    const large = till?.issue(sale({ lines: [line({ price: 250_000, quantity: 1 })], payments: [{ method: 'card', amount: 295_000 }], changeDue: 0 }));
    await expect(large).rejects.toBeInstanceOf(DocumentRefused);
    await expect(large).rejects.toMatchObject({ messageKey: 'einvoicing.do.consumo_above_threshold_requires_buyer' });
    await expect(till?.issue(sale({ lines: [line({ taxRate: 0.11 })] }))).rejects.toMatchObject({ messageKey: 'einvoicing.do.item_tax_rate_not_in_force' });
  });

  it('signs nothing in a format it does not know, nor with a kit made for another device', async () => {
    expect(await issuer({ format: 'do.ecf.2' })).toBeNull();
    expect(await issuer({ format: 'constructor' })).toBeNull();
    const other = await createDeviceKeyPair(crypto);
    await expect(openDocumentIssuer(crypto, sealedKit(company, publicKey), other.privateKey)).rejects.toThrow();
  });
});
