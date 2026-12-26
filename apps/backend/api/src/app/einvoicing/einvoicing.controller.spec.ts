import { PERMISSIONS_KEY } from '../security/decorators/permissions.constants';
import { PERMISSIONS } from '../shared/permissions';
import { EinvoicingController } from './einvoicing.controller';
import { FiscalDocumentEvent, FiscalDocumentEventKind } from './entities/fiscal-document-event.entity';
import { FiscalSubmissionStatus } from './entities/fiscal-submission.entity';

/**
 * QA-15: what the screen that voids unused numbers reads — the stretch as the authority writes it,
 * whether it can be sent again, and the signed declaration, which was kept and nothing served.
 */
describe('EinvoicingController — declarations of unused numbers (QA-15)', () => {
  const user = { id: 'user-1', organizationId: 'org-1' } as never;
  const declaration = (overrides: Partial<FiscalDocumentEvent> = {}): FiscalDocumentEvent =>
    Object.assign(new FiscalDocumentEvent(), {
      id: '4b8f6a52-0a51-4bd0-9b55-1f2f0f0d7f11',
      organizationId: 'org-1',
      countryCode: 'DO',
      kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID,
      documentType: 'E31',
      sequenceFrom: '7',
      sequenceTo: '100',
      stretchClosedAt: new Date('2026-12-22T14:00:00Z'),
      status: FiscalSubmissionStatus.REJECTED,
      payload: '<ANECF/>',
      ...overrides,
    });

  const setup = (events: { list?: jest.Mock; find?: jest.Mock } = {}) => {
    const unused = { voidable: jest.fn().mockResolvedValue(null), declareVoid: jest.fn().mockResolvedValue(declaration()) };
    const controller = new EinvoicingController({} as never, {} as never, events as never, {} as never, unused as never, {} as never);
    return { controller, unused };
  };
  const response = () => ({ header: jest.fn().mockReturnThis() });
  const bodyOf = async (file: { getStream(): NodeJS.ReadableStream }) => {
    const parts: Buffer[] = [];
    for await (const part of file.getStream()) parts.push(Buffer.from(part as Buffer));
    return Buffer.concat(parts).toString('utf8');
  };

  it('writes both ends of a stretch as its authority does, and never the signed document', async () => {
    const { controller, unused } = setup();
    const view = await controller.voidSequenceRange({ type: 'E31', from: 7, to: 100 } as never, user);

    expect(unused.declareVoid).toHaveBeenCalledWith('org-1', { type: 'E31', from: 7, to: 100, declaredBy: 'user-1' });
    expect(view).toMatchObject({ firstNumber: 'E310000000007', lastNumber: 'E310000000100', count: 94, hasDeclaration: true, resendable: true });
    expect(JSON.stringify(view)).not.toContain('ANECF');
  });

  it.each([
    [FiscalSubmissionStatus.PENDING, true],
    [FiscalSubmissionStatus.CONTINGENCY, true],
    [FiscalSubmissionStatus.ERROR, true],
    [FiscalSubmissionStatus.REJECTED, true],
    [FiscalSubmissionStatus.SENT, false],
    [FiscalSubmissionStatus.ACCEPTED, false],
    [FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS, false],
  ])('a declaration that is %s may be sent again: %s', async (status, resendable) => {
    const { controller, unused } = setup();
    unused.declareVoid.mockResolvedValue(declaration({ status }));
    expect(await controller.voidSequenceRange({ type: 'E31', from: 7, to: 100 } as never, user)).toMatchObject({ resendable });
  });

  it('serves the signed declaration, named after its numbers', async () => {
    const find = jest.fn().mockResolvedValue(declaration());
    const { controller } = setup({ find });
    const res = response();

    const file = await controller.downloadMessage('4b8f6a52-0a51-4bd0-9b55-1f2f0f0d7f11', user, res as never);

    expect(find).toHaveBeenCalledWith('org-1', '4b8f6a52-0a51-4bd0-9b55-1f2f0f0d7f11');
    expect(await bodyOf(file as never)).toBe('<ANECF/>');
    expect(JSON.stringify([file.getHeaders(), res.header.mock.calls])).toContain('E310000000007-E310000000100.xml');
  });

  it.each([
    ['none of that id in this company', null],
    ['one that was never signed', declaration({ payload: null as never })],
  ])('has nothing to serve for %s', async (_case, found) => {
    const { controller } = setup({ find: jest.fn().mockResolvedValue(found) });
    await expect(controller.downloadMessage('4b8f6a52-0a51-4bd0-9b55-1f2f0f0d7f11', user, response() as never)).rejects.toMatchObject({
      messageKey: 'einvoicing.events.no_signed_declaration',
    });
  });

  it('reading them takes the right to see invoices; closing numbers, the right to void them', () => {
    const needed = (method: keyof EinvoicingController) => Reflect.getMetadata(PERMISSIONS_KEY, EinvoicingController.prototype[method]);
    expect(needed('voidableNumbers')).toEqual([PERMISSIONS.INVOICES_VIEW]);
    expect(needed('downloadMessage')).toEqual([PERMISSIONS.INVOICES_VIEW]);
    expect(needed('voidSequenceRange')).toEqual([PERMISSIONS.INVOICES_VOID]);
  });
});
