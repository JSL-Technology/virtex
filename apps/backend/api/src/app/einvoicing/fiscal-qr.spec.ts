import * as QRCode from 'qrcode';
import { DGII_QR_VERSION, fiscalQrDataUri, fiscalQrLayout } from './fiscal-qr';

/** The printed QR at the version the DGII names, where the URL fits it (audit 2026-12-13, F-05). */
describe('fiscalQrLayout', () => {
  const consumo =
    'https://fc.dgii.gov.do/certecf/consultatimbrefc?RncEmisor=131246753&ENCF=E320000000123&MontoTotal=1180.00&CodigoSeguridad=A1B2C3';
  const ecf =
    'https://ecf.dgii.gov.do/certecf/ConsultaTimbre?RncEmisor=131246753&RncComprador=101123451&ENCF=E310000000007' +
    '&FechaEmision=10-10-2026&MontoTotal=7080.00&FechaFirma=10-10-2026%2010:15:42&CodigoSeguridad=A1B2C3';

  it('draws a consumo summary at version 8, at the level asked for', () => {
    expect(fiscalQrLayout(consumo, 'M')).toEqual({ version: DGII_QR_VERSION, errorCorrectionLevel: 'M' });
    expect(QRCode.create(consumo, { version: 8, errorCorrectionLevel: 'M' }).version).toBe(8);
  });

  it('lowers the error correction before leaving version 8', () => {
    expect(fiscalQrLayout(consumo, 'H')).toEqual({ version: DGII_QR_VERSION, errorCorrectionLevel: 'L' });
  });

  it('fits a short production e-CF into version 8 only at level L', () => {
    const production =
      'https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=131246753&RncComprador=101123451&ENCF=E310000000007' +
      '&FechaEmision=10-10-2026&MontoTotal=7080.00&FechaFirma=10-10-2026%2010:15:42&CodigoSeguridad=A1B2C3';
    expect(fiscalQrLayout(production, 'M')).toEqual({ version: DGII_QR_VERSION, errorCorrectionLevel: 'L' });
  });

  it('draws an e-CF that cannot fit version 8 at the smallest version that holds it, untruncated', async () => {
    // CerteCF host: four characters longer than production, past version 8 at any level.
    expect(fiscalQrLayout(ecf, 'M')).toEqual({ version: undefined, errorCorrectionLevel: 'M' });
    expect(QRCode.create(ecf, { errorCorrectionLevel: 'M' }).version).toBe(10);
    await expect(fiscalQrDataUri(ecf, { width: 240, errorCorrectionLevel: 'M' })).resolves.toMatch(/^data:image\/png;base64,/);
  });
});
