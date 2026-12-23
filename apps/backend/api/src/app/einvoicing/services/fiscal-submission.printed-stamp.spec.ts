import { FiscalSubmissionService } from './fiscal-submission.service';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';

/**
 * What a till receipt prints of its e-CF (*Informe Técnico e-CF* §18.2.3) and, while the DGII has
 * not received it, the contingency legend of Decreto 587-24 art. 40.1.
 */
describe('FiscalSubmissionService.printedStamp', () => {
  const LEGEND_KEY = 'invoice.pdf.contingency_legend_do';
  const serviceWith = (submission: Partial<FiscalSubmission> | null) => {
    const findOne = jest.fn(async () => submission);
    const service = new FiscalSubmissionService(
      { getRepository: () => ({ findOne }) } as never,
      {} as never,
      { translate: (key: string) => (key === LEGEND_KEY ? 'e-CF emitido en modalidad de Contingencia…' : key) } as never,
      {} as never,
      // Printing a stamp never asks about the exchange with the authority.
      {} as never,
      // Nor for the purchase a document backs.
      {} as never,
      // Nor what the authority says of the company.
      {} as never,
    );
    return { service, findOne };
  };
  const sealed: Partial<FiscalSubmission> = {
    countryCode: 'DO',
    documentType: 'E32',
    status: FiscalSubmissionStatus.ACCEPTED,
    documentKey: 'Ab3dE9',
    signatureTime: '20-10-2026 10:00:07',
    verificationUrl: 'https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RncEmisor=131123456&ENCF=E320000000123&MontoTotal=236.00&CodigoSeguridad=Ab3dE9',
    contingencySince: null,
  };

  it('a sale with no electronic document has no stamp', async () => {
    const { service, findOne } = serviceWith(null);
    expect(await service.printedStamp('org-1', { posSaleId: 'sale-1' })).toBeNull();
    expect(findOne).toHaveBeenCalledWith({ where: { posSaleId: 'sale-1', organizationId: 'org-1' } });
  });

  it('a sealed e-CF: its security code, its signing time verbatim, and its QR as a PNG drawn here', async () => {
    const stamp = await serviceWith(sealed).service.printedStamp('org-1', { posSaleId: 'sale-1' });
    expect(stamp).toMatchObject({
      documentType: 'E32',
      securityCode: 'Ab3dE9',
      signedAt: '20-10-2026 10:00:07',
      verificationUrl: sealed.verificationUrl,
      contingencyLegend: null,
    });
    expect(stamp?.qrDataUri).toMatch(/^data:image\/png;base64,/);
  });

  it('a till return is looked up by its own id, not by the sale it credits', async () => {
    const { service, findOne } = serviceWith(null);
    expect(await service.printedStamp('org-1', { posSaleReturnId: 'ret-1' })).toBeNull();
    expect(findOne).toHaveBeenCalledWith({ where: { posSaleReturnId: 'ret-1', organizationId: 'org-1' } });
  });

  it('issued in contingency and not received yet: the legend; once the DGII has it: none', async () => {
    const offline = { ...sealed, status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: new Date() };
    expect((await serviceWith(offline).service.printedStamp('org-1', { posSaleId: 's' }))?.contingencyLegend).toBe('e-CF emitido en modalidad de Contingencia…');
    const received = { ...offline, status: FiscalSubmissionStatus.ACCEPTED };
    expect((await serviceWith(received).service.printedStamp('org-1', { posSaleId: 's' }))?.contingencyLegend).toBeNull();
  });

  it('not sealed yet: every printed field is null, so the ticket says to reprint', async () => {
    const stamp = await serviceWith({ countryCode: 'DO', status: FiscalSubmissionStatus.PENDING }).service.printedStamp('org-1', { posSaleId: 's' });
    expect(stamp).toMatchObject({ securityCode: null, signedAt: null, verificationUrl: null, qrDataUri: null, contingencyLegend: null });
  });

  it('the e-CF that replaces a paper receipt prints nothing on it: the buyer holds the paper one (R-03)', async () => {
    const { service } = serviceWith({ ...sealed, replacesFiscalNumber: 'B0200000007' });
    expect(await service.printedStamp('org-1', { posSaleId: 'sale-1' })).toBeNull();
  });
});
