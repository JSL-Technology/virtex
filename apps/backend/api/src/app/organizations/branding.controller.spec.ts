import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { BrandingController } from './branding.controller';
import { Organization } from './entities/organization.entity';
import type { OrgSettingsService } from './services/org-settings.service';
import type { StorageService } from '../storage/storage.service';
import type { StorageLinks } from '../storage/storage-links';
import type { UserCacheService } from '../auth/modules/user-cache.service';
import type { AuthenticatedUser } from '../security/principal';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { inspectedFile } from '../common/uploads/testing/inspected-file';
import { samplePng } from '../common/uploads/testing/sample-files';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';

/**
 * The company's logo: kept as the key of its object, the object it replaces deleted once the change
 * has committed, and every member's cached copy of the company dropped. The upload deletes its own
 * object only when the row was not written — never the logo the row has just been given.
 */
describe('BrandingController — the logo', () => {
  const ORG = '2f0c1d9e-0000-4000-8000-000000000001';
  const OLD = `logos/${ORG}/1770000000000-00112233445566778899aabbccddeeff.png`;
  const NEW = `logos/${ORG}/1780000000000-0123456789abcdef0123456789abcdef.png`;
  const user = { id: 'u1', organizationId: ORG } as unknown as AuthenticatedUser;
  /** The logo as the route hands it over: inspected, rewritten as a PNG. */
  let file: InspectedFile<'logo'>;
  beforeAll(async () => {
    file = await inspectedFile('logo', 'Logo.PNG', await samplePng({ width: 64, height: 32, alpha: 0.5 }));
  });

  const build = (current: string | null) => {
    let rowKey = current;
    const tx = {
      query: jest.fn(async () => [{ key: rowKey }]),
      update: jest.fn(async (_entity: unknown, _where: unknown, values: { logoStorageKey: string | null }) => {
        rowKey = values.logoStorageKey;
      }),
    };
    const organizations = {
      manager: { transaction: jest.fn((work: (manager: typeof tx) => unknown) => work(tx)) },
      findOne: jest.fn(async () => ({ id: ORG, logoStorageKey: rowKey })),
    };
    const storage = {
      upload: jest.fn(async () => ({ storageKey: NEW, fileSize: 7, mimeType: 'image/png' })),
      delete: jest.fn(async () => undefined),
    };
    const userCache = { clearOrganizationMembers: jest.fn(async () => undefined) };
    const settings = { getForOrg: jest.fn(async () => ({ branding: { accentColor: '#112233' } })) };
    const links = { displayUrl: (key?: string | null) => (key ? `signed:${key}` : null) };
    const controller = new BrandingController(
      settings as unknown as OrgSettingsService,
      storage as unknown as StorageService,
      // The real reclaimer over the fake store: what it deletes is what the store is asked to.
      new StorageReclaimer(storage as unknown as StorageService, {} as never),
      links as unknown as StorageLinks,
      userCache as unknown as UserCacheService,
      organizations as unknown as Repository<Organization>,
    );
    return { controller, tx, storage, userCache, rowKey: () => rowKey };
  };

  afterEach(() => jest.restoreAllMocks());

  it('keeps a new logo as its key under the company, deletes the one it replaced and drops the cached copies', async () => {
    const { controller, tx, storage, userCache, rowKey } = build(OLD);

    const view = await controller.uploadLogo(user, file);

    expect(storage.upload).toHaveBeenCalledWith(file, ORG);
    expect(file).toMatchObject({ purpose: 'logo', fileName: 'Logo.png', mimeType: 'image/png' });
    expect(tx.query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), [ORG]);
    expect(rowKey()).toBe(NEW);
    expect(storage.delete.mock.calls).toEqual([[OLD]]);
    expect(userCache.clearOrganizationMembers).toHaveBeenCalledWith(ORG);
    expect(view).toEqual({ accentColor: '#112233', fontFamily: null, borderRadius: null, logoUrl: `signed:${NEW}` });
  });

  it('deletes its own upload, and nothing else, when the row cannot be written', async () => {
    const { controller, tx, storage, userCache, rowKey } = build(OLD);
    tx.update.mockRejectedValueOnce(new Error('could not write'));

    await expect(controller.uploadLogo(user, file)).rejects.toThrow('could not write');

    expect(rowKey()).toBe(OLD);
    expect(storage.delete.mock.calls).toEqual([[NEW]]);
    expect(userCache.clearOrganizationMembers).not.toHaveBeenCalled();
  });

  it('keeps the logo it saved when the cached copies cannot be dropped, and says so in the log', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { controller, storage, userCache, rowKey } = build(OLD);
    userCache.clearOrganizationMembers.mockRejectedValueOnce(new Error('cache unreachable'));

    const view = await controller.uploadLogo(user, file);

    expect(rowKey()).toBe(NEW);
    expect(view.logoUrl).toBe(`signed:${NEW}`);
    expect(storage.delete.mock.calls).toEqual([[OLD]]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('keep the previous logo'), expect.anything());
  });

  it('removes the logo: the key goes, its object is deleted and the cached copies dropped', async () => {
    const { controller, storage, userCache, rowKey } = build(OLD);

    const view = await controller.removeLogo(user);

    expect(rowKey()).toBeNull();
    expect(storage.delete.mock.calls).toEqual([[OLD]]);
    expect(userCache.clearOrganizationMembers).toHaveBeenCalledWith(ORG);
    expect(view.logoUrl).toBeNull();
  });

  it('deletes nothing when there was no logo to replace', async () => {
    const { controller, storage } = build(null);
    await controller.uploadLogo(user, file);
    await controller.removeLogo(user);
    // The upload replaced nothing; the removal deleted the logo just uploaded, which was the current one.
    expect(storage.delete.mock.calls).toEqual([[NEW]]);
  });
});
