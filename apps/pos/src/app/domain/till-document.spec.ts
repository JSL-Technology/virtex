import { createHash, createVerify } from 'node:crypto';
import { createDeviceKeyPair, devicePublicKey, WebCrypto, WebCryptoKeyPair } from '@virtex/shared/offline-signing';
import { CompanyKey, companyKey, sealedKit, useWebCrypto } from '../../testing/signing-kit';
import { ECF_OFFLINE_FORMAT } from '@virtex/shared/ecf';
import type { Discount } from '@virtex/shared/money';
import { CartLine, PricedLine, priceLines } from './cart';
import { DocumentRefused } from './document-refused';
import { DocumentedSale, openDocumentIssuer } from './till-document';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  productId: 'p1', name: 'Champú «Brisa» & sal', sku: null, price: 13.25, quantity: 2, taxRate: 0.18, kind: 'GOOD', stock: 9, ...over,
});
/** What the till hands over: the lines as they are charged, with the ticket's discount shared out. */
const lines = (over: Partial<CartLine>[] = [{}], ticket: Discount | null = null): PricedLine[] => priceLines(over.map(line), ticket, 'DOP');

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
    lines: lines(),
    payments: [{ method: 'cash', amount: 50 }],
    changeDue: 18.73,
    ...over,
  });
  const field = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];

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

  // A till with a discount rang what the customer paid and signed the price before it.
  it('declares each line\'s discount, and charges the tax on what is left of it', async () => {
    const till = await issuer();
    const priced = lines([{ price: 100, quantity: 1, discount: { kind: 'percent', value: 10 } }, { productId: 'p2', name: 'Café', price: 50, quantity: 1 }], { kind: 'amount', value: 14 });
    // 100 − 10 %, 50, and 14 off the ticket shared between them: 81 and 45.
    expect(priced.map((one) => [one.discount, one.subtotal])).toEqual([[19, 81], [5, 45]]);
    const document = await till?.issue(sale({ lines: priced, payments: [{ method: 'cash', amount: 148.68 }], changeDue: 0 }));
    const xml = document?.payload ?? '';
    const all = (name: string) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(([, value]) => value);
    expect(all('DescuentoMonto')).toEqual(['19.00', '5.00']);
    expect(all('MontoItem')).toEqual(['81.00', '45.00']);
    expect(field(xml, 'TotalITBIS')).toBe('22.68');
    expect(field(xml, 'MontoTotal')).toBe('148.68');
  });

  it('refuses a sale the authority would not take, saying which rule it breaks', async () => {
    const till = await issuer();
    const large = till?.issue(sale({ lines: lines([{ price: 250_000, quantity: 1 }]), payments: [{ method: 'card', amount: 295_000 }], changeDue: 0 }));
    await expect(large).rejects.toBeInstanceOf(DocumentRefused);
    await expect(large).rejects.toMatchObject({ messageKey: 'einvoicing.do.consumo_above_threshold_requires_buyer' });
    await expect(till?.issue(sale({ lines: lines([{ taxRate: 0.11 }]) }))).rejects.toMatchObject({ messageKey: 'einvoicing.do.item_tax_rate_not_in_force' });
  });

  it('signs nothing in a format it does not know, nor with a kit made for another device', async () => {
    // One it no longer writes, given before the kit stated the ITBIS, and one of a later version.
    expect(await issuer({ format: 'do.ecf.1' })).toBeNull();
    expect(await issuer({ format: `${ECF_OFFLINE_FORMAT}0` })).toBeNull();
    expect(await issuer({ format: 'constructor' })).toBeNull();
    const other = await createDeviceKeyPair(crypto);
    await expect(openDocumentIssuer(crypto, sealedKit(company, publicKey), other.privateKey)).rejects.toThrow();
  });
});
