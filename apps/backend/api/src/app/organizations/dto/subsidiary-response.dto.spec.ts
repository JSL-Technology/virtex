import { plainToInstance } from 'class-transformer';
import { SubsidiaryResponseDto } from './subsidiary-response.dto';

/**
 * The group's structure, as sent: the link and who the subsidiary is — not the other company's
 * account, contacts or storage keys, which the entity carries and the screen never reads.
 */
describe('SubsidiaryResponseDto', () => {
  const link = {
    parentOrganizationId: 'parent-1',
    subsidiaryOrganizationId: 'child-1',
    ownership: 80,
    acquisitionDate: '2026-03-31',
    acquisitionCost: 5000,
    investmentAccountId: 'acc-1',
    controlEndedOn: null,
    parent: { id: 'parent-1', legalName: 'QA Matriz', stripeCustomerId: 'cus_QA' },
    subsidiary: {
      id: 'child-1',
      legalName: 'QA Filial',
      taxId: '131000001',
      country: 'DO',
      stripeCustomerId: 'cus_QA_child',
      stripeSubscriptionId: 'sub_QA_child',
      email: 'qa-billing@virtex.test',
      phone: '+18095550000',
      fiscalProfile: { regime: 'qa' },
      tenantId: 'tenant-1',
      logoStorageKey: 'logos/child-1/1780000000000-00112233445566778899aabbccddeeff.png',
    },
  };

  it('sends the link and the four facts the screen shows about the company', () => {
    const sent = JSON.parse(JSON.stringify(plainToInstance(SubsidiaryResponseDto, link, { excludeExtraneousValues: true })));
    expect(sent).toEqual({
      parentOrganizationId: 'parent-1',
      subsidiaryOrganizationId: 'child-1',
      ownership: 80,
      acquisitionDate: '2026-03-31',
      acquisitionCost: 5000,
      investmentAccountId: 'acc-1',
      controlEndedOn: null,
      subsidiary: { id: 'child-1', legalName: 'QA Filial', taxId: '131000001', country: 'DO' },
    });
  });

  it('sends a list the same way, and a link with no company loaded without one', () => {
    const bare = { ...link, subsidiary: undefined, parent: undefined };
    const sent = JSON.parse(JSON.stringify(plainToInstance(SubsidiaryResponseDto, [link, bare], { excludeExtraneousValues: true })));
    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[0].subsidiary).sort()).toEqual(['country', 'id', 'legalName', 'taxId']);
    expect(sent[1].subsidiary).toBeUndefined();
    expect(JSON.stringify(sent)).not.toMatch(/stripe|cus_QA|tenant|StorageKey|fiscalProfile|qa-billing/);
  });
});
