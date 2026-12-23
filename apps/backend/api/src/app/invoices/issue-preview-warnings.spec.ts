import { ISSUER_IN_GOOD_STANDING, IssuerStanding, TaxpayerRemark } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import type { Precondition } from '../shared/transitions/transition-preview';
import { Invoice } from './entities/invoice.entity';
import { InvoicesService } from './invoices.service';

/** What the preview says of a document that can be issued all the same (ADR-0034): a warning, never a refusal. */
describe('the warnings of an issue preview', () => {
  const invoice = Object.assign(new Invoice(), { id: 'inv-1', organizationId: 'org-1', customerTaxId: '199000013', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' });
  const source = { authority: 'DGII', publication: 'QA', versionId: 7, publishedOn: '2026-12-19' };

  const preview = async (options: { remarks?: TaxpayerRemark[]; standing?: IssuerStanding; electronic?: boolean } = {}) => {
    const remarksOn = jest.fn(async () => [options.remarks ?? []]);
    const standingOf = jest.fn(async () => options.standing ?? ISSUER_IN_GOOD_STANDING);
    const waiting = new Set(options.electronic ? [invoice.id] : []);
    const service = Object.assign(Object.create(InvoicesService.prototype) as object, {
      taxpayers: { remarksOn }, issuers: { standingOf }, regimeSubmissionsToSend: waiting,
    }) as unknown as { warningsOf(document: Invoice): Promise<Precondition[]> };
    return { warnings: await service.warningsOf(invoice), remarksOn, standingOf, waiting };
  };

  it('says nothing of an active buyer and a company in good standing', async () => {
    const { warnings, remarksOn, standingOf } = await preview();
    expect(warnings).toEqual([]);
    expect(remarksOn).toHaveBeenCalledWith('org-1', 'SALES_DOCUMENT', [{ countryCode: 'DO', documentType: 'RNC', taxId: '199000013' }]);
    // A document that goes to no authority is not held by how the company stands with it.
    expect(standingOf).not.toHaveBeenCalled();
  });

  it('says how the buyer stands', async () => {
    const remark = { code: 'taxpayer_not_active', messageKey: 'taxpayer_registry.notice.suspended', messageParams: { taxId: '199000013', authority: 'DGII', date: '2026-12-19' } };
    expect((await preview({ remarks: [remark] })).warnings).toEqual([{ code: remark.code, status: 'warning', messageKey: remark.messageKey, params: remark.messageParams }]);
  });

  it('says an electronic document will wait while the company is suspended, where it is put right, and leaves nothing to send', async () => {
    const standing: IssuerStanding = { stopped: true, status: 'SUSPENDED', source, overriddenUntil: null };
    const { warnings, waiting } = await preview({ standing, electronic: true });
    expect(warnings).toMatchObject([{ status: 'warning', messageKey: 'invoices.precondition.issuer_not_active', params: { authority: 'DGII', date: '2026-12-19' }, remedy: expect.any(Object) }]);
    expect(waiting.size).toBe(0);
  });
});
