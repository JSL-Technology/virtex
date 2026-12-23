import { DataSource } from 'typeorm';
import { OfflineTaxpayers, OfflineTaxpayersPort } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { PosOfflineTaxpayersService } from './pos-offline-taxpayers.service';

jest.mock('../organizations/contracts/fiscal-identity.contract');

/** ADR-0034: half a megabyte goes to a till once per version of the registry, not each time it asks. */
describe('PosOfflineTaxpayersService', () => {
  const taxpayers: OfflineTaxpayers = { versionId: 7, authority: 'DGII', publishedOn: '2026-12-22', active: 'QQ==', despiteCheckDigit: 'QQ==' };
  const port = { version: jest.fn(), current: jest.fn() };
  const service = new PosOfflineTaxpayersService({ manager: {} } as DataSource, port as unknown as OfflineTaxpayersPort);
  const companyOf = (country: string | null) => jest.mocked(organizationFiscalIdentity).mockResolvedValue(country ? ({ country } as never) : null);

  beforeEach(() => {
    jest.resetAllMocks();
    port.version.mockResolvedValue(7);
    port.current.mockResolvedValue(taxpayers);
    companyOf('DO');
  });

  it('sends the version in force to a till that has another or none, and nothing to one that has it', async () => {
    expect(await service.take('org-1', null)).toEqual({ current: false, taxpayers });
    expect(await service.take('org-1', 6)).toEqual({ current: false, taxpayers });
    port.current.mockClear();
    expect(await service.take('org-1', 7)).toEqual({ current: true, taxpayers: null });
    expect(port.current).not.toHaveBeenCalled();
    expect(port.version).toHaveBeenCalledWith('DO');
  });

  it('tells a till to forget what it had where no registry answers any more', async () => {
    port.version.mockResolvedValue(null);
    port.current.mockResolvedValue(null);
    expect(await service.take('org-1', 7)).toEqual({ current: false, taxpayers: null });
    companyOf(null);
    expect(await service.take('org-1', 7)).toEqual({ current: false, taxpayers: null });
  });
});
