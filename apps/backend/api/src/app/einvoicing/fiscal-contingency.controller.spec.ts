import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PERMISSIONS } from '../shared/permissions';
import { ContingencyDocumentsQueryDto, DeclareFiscalContingencyDto, ReissueReplacementDto, ReplacePaperDocumentsDto } from './dto/fiscal-contingency.dto';
import { FiscalContingencyController } from './fiscal-contingency.controller';

/** What the contingency routes accept, whom they let in and which company they answer for (R-03). */
describe('FiscalContingencyController', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const refusedFields = (type: new () => object, body: object) =>
    validateSync(plainToInstance(type, body), { whitelist: true }).map((error) => error.property);

  it.each([
    ['overview', PERMISSIONS.INVOICES_VIEW],
    ['documents', PERMISSIONS.INVOICES_VIEW],
    ['declare', PERMISSIONS.SETTINGS_EDIT_COMPANY],
    ['end', PERMISSIONS.SETTINGS_EDIT_COMPANY],
    ['replace', PERMISSIONS.INVOICES_CREATE],
    ['replaceSome', PERMISSIONS.INVOICES_CREATE],
    ['reissue', PERMISSIONS.INVOICES_CREATE],
  ] as const)('%s takes the permission %s', (route, permission) => {
    const handler = FiscalContingencyController.prototype[route];
    const declared = Reflect.getMetadataKeys(handler).map((key) => Reflect.getMetadata(key, handler)).flat();
    expect(declared).toContain(permission);
  });

  it('answers for the company of the session, whatever the request says', async () => {
    const replacements = { list: jest.fn(), replace: jest.fn(), replaceBatch: jest.fn(), reissue: jest.fn() };
    const controller = new FiscalContingencyController({} as never, replacements as never);
    const user = { id: 'user-1', organizationId: 'org-1' } as never;
    controller.documents(user, { state: 'PENDING' });
    controller.replace({ posSaleId: ID }, user);
    controller.replaceSome(ID, { limit: 10 }, user);
    controller.reissue(ID, { reason: 'RNC corregido' }, user);
    expect(replacements.list).toHaveBeenCalledWith('org-1', { state: 'PENDING' });
    expect(replacements.replace).toHaveBeenCalledWith('org-1', { posSaleId: ID });
    expect(replacements.replaceBatch).toHaveBeenCalledWith('org-1', ID, { limit: 10 });
    expect(replacements.reissue).toHaveBeenCalledWith('org-1', ID, 'RNC corregido', 'user-1');
  });

  it('a partial contingency names its branches; a total one need not', () => {
    const base = { reason: 'Avería eléctrica', startedAt: '2026-12-20T10:00:00Z' };
    expect(refusedFields(DeclareFiscalContingencyDto, { ...base, scope: 'TOTAL' })).toEqual([]);
    expect(refusedFields(DeclareFiscalContingencyDto, { ...base, scope: 'PARTIAL' })).toEqual(['branchIds']);
    expect(refusedFields(DeclareFiscalContingencyDto, { ...base, scope: 'PARTIAL', branchIds: [ID] })).toEqual([]);
    expect(refusedFields(DeclareFiscalContingencyDto, { ...base, scope: 'TODA', reason: 'x', startedAt: 'ayer' })).toEqual(['scope', 'reason', 'startedAt']);
  });

  it('a batch is bounded, and goes on only from a position the server gave', () => {
    expect(refusedFields(ReplacePaperDocumentsDto, {})).toEqual([]);
    expect(refusedFields(ReplacePaperDocumentsDto, { limit: 100, after: `2026-12-20 10:00:00.000001|${ID}` })).toEqual([]);
    expect(refusedFields(ReplacePaperDocumentsDto, { limit: 101, after: "'; DROP TABLE invoices" })).toEqual(['limit', 'after']);
    expect(refusedFields(ReplacePaperDocumentsDto, { after: `2026-02-31 10:00:00.000001|${ID}` })).toEqual(['after']);
  });

  it('a page is bounded, and its state one of the four', () => {
    expect(refusedFields(ContingencyDocumentsQueryDto, { state: 'ATTENTION', limit: '50', offset: '100' })).toEqual([]);
    expect(refusedFields(ContingencyDocumentsQueryDto, { state: 'ACCEPTED', limit: '1000', offset: '-1' })).toEqual(['state', 'limit', 'offset']);
  });

  it('a reissue says why', () => {
    expect(refusedFields(ReissueReplacementDto, { reason: '   ' })).toEqual(['reason']);
  });
});
