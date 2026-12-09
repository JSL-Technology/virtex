import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { lastValueFrom, of } from 'rxjs';
import { StoredPictureLinksInterceptor } from '../../storage/stored-picture-links.interceptor';
import { OrganizationResponseDto, UserResponseDto } from './user-response.dto';
import { OrganizationProfileResponseDto } from '../../organizations/dto/organization-profile-response.dto';
import { StorageLinks } from '../../storage/storage-links';

/**
 * Every person's photo and every company's logo in a response is a link made when it is read, from
 * the key the row keeps — and the key itself never leaves the process. Identity's DTOs declare
 * their pictures (`STORED_PICTURES`); storage links them (ARQ-07).
 */
describe('the pictures a serialised person and company show', () => {
  const NOW = 1_780_000_123_456;
  const USER = '0b8f3c1e-0000-4000-8000-0000000000aa';
  const ORG_A = '2f0c1d9e-0000-4000-8000-000000000001';
  const ORG_B = '2f0c1d9e-0000-4000-8000-000000000002';
  const AVATAR = `avatars/${USER}/1780000000000-00112233445566778899aabbccddeeff.jpg`;
  const LOGO_A = `logos/${ORG_A}/1780000000000-0123456789abcdef0123456789abcdef.png`;
  const LOGO_B = `logos/${ORG_B}/1780000000001-fedcba9876543210fedcba9876543210.webp`;
  const IDP_PHOTO = 'https://lh3.googleusercontent.com/a/photo';

  const links = new StorageLinks({
    get: () => undefined,
    getOrThrow: (name: string) =>
      ({ ENCRYPTION_SECRET: 'qa-only-secret-for-picture-links-0123456789', API_PUBLIC_URL: 'https://api.virtex.test/api/v1' })[name],
  } as unknown as ConfigService);
  const interceptor = new StoredPictureLinksInterceptor(links);

  /** A user serialised the way the twenty call sites do it: from the entity, extraneous values dropped. */
  const serialisedUser = (entity: Record<string, unknown>) =>
    plainToInstance(
      UserResponseDto,
      {
        id: USER,
        email: 'qa-person@virtex.test',
        firstName: 'QA',
        lastName: 'Persona',
        status: 'ACTIVE',
        passwordHash: 'never-sent',
        invitationToken: 'never-sent',
        ...entity,
      },
      { excludeExtraneousValues: true },
    );

  const company = (id: string, logoStorageKey: string | null) => ({ id, legalName: `QA ${id.slice(-1)}`, slug: `qa-${id.slice(-1)}`, logoStorageKey });

  afterEach(() => jest.restoreAllMocks());

  it('links the photo a person uploaded, over the one their identity provider gave', () => {
    const user = serialisedUser({ avatarUrl: IDP_PHOTO, avatarStorageKey: AVATAR });
    interceptor.link(user, NOW);
    expect(user.avatarUrl).toBe(links.objectUrl(AVATAR, NOW));
  });

  it("keeps the identity provider's photo when nothing was uploaded, and shows nothing when there is neither", () => {
    const withIdp = serialisedUser({ avatarUrl: IDP_PHOTO, avatarStorageKey: null });
    const withNone = serialisedUser({});
    interceptor.link({ data: [withIdp, withNone] }, NOW);
    expect(withIdp.avatarUrl).toBe(IDP_PHOTO);
    expect(withNone.avatarUrl).toBeNull();
  });

  it('links the active company’s logo and those of every company the person belongs to', () => {
    const user = serialisedUser({
      organization: company(ORG_A, LOGO_A),
      organizations: [company(ORG_A, LOGO_A), company(ORG_B, LOGO_B), company('2f0c1d9e-0000-4000-8000-000000000003', null)],
    });
    interceptor.link({ user }, NOW);

    expect(user.organization?.logoUrl).toBe(links.objectUrl(LOGO_A, NOW));
    expect(user.organizations.map((organization) => organization.logoUrl)).toEqual([
      links.objectUrl(LOGO_A, NOW),
      links.objectUrl(LOGO_B, NOW),
      null,
    ]);
  });

  it('links a company serialised on its own, as the company profile is', () => {
    const profile = plainToInstance(OrganizationProfileResponseDto, { ...company(ORG_A, LOGO_A), city: 'Santo Domingo' }, { excludeExtraneousValues: true });
    expect(profile).toBeInstanceOf(OrganizationResponseDto);
    interceptor.link(profile, NOW);
    expect(profile.logoUrl).toBe(links.objectUrl(LOGO_A, NOW));
  });

  it('never sends a storage key, nor anything else the DTO does not expose', () => {
    const user = serialisedUser({ avatarStorageKey: AVATAR, organization: company(ORG_A, LOGO_A), organizations: [company(ORG_B, LOGO_B)] });
    interceptor.link(user, NOW);

    const sent = JSON.stringify({ user });
    expect(sent).not.toContain('StorageKey');
    expect(sent).not.toContain(AVATAR);
    expect(sent).not.toContain(LOGO_A);
    expect(sent).not.toContain('never-sent');
    expect(sent).toContain(JSON.stringify(links.objectUrl(AVATAR, NOW)).slice(1, -1));
  });

  it('shows a key no driver made as no picture, instead of failing the session', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const user = serialisedUser({ avatarUrl: IDP_PHOTO, avatarStorageKey: '/uploads/avatars/old.png', organization: company(ORG_A, 'https://bucket.s3.amazonaws.com/x') });
    expect(() => interceptor.link(user, NOW)).not.toThrow();
    expect(user.avatarUrl).toBe(IDP_PHOTO);
    expect(user.organization?.logoUrl).toBeNull();
  });

  it('passes through what holds no person or company', () => {
    for (const body of [null, undefined, 'texto', 42, { items: [1, 2] }, [{ id: 'x' }]]) {
      expect(interceptor.link(body, NOW)).toBe(body);
    }
  });

  it('acts on HTTP responses, and leaves every other kind of call alone', async () => {
    const user = serialisedUser({ avatarStorageKey: AVATAR });
    const handler: CallHandler = { handle: () => of(user) };
    const http = { getType: () => 'http' } as unknown as ExecutionContext;
    const rpc = { getType: () => 'rpc' } as unknown as ExecutionContext;

    const untouched = serialisedUser({ avatarStorageKey: AVATAR });
    await lastValueFrom(interceptor.intercept(rpc, { handle: () => of(untouched) }));
    expect(untouched.avatarUrl).toBeUndefined();

    await lastValueFrom(interceptor.intercept(http, handler));
    expect(user.avatarUrl).toMatch(/^https:\/\/api\.virtex\.test\/api\/v1\/storage\/objects\?key=/);
  });
});
