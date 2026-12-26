import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Logger, Patch, Post, UploadedFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Repository } from 'typeorm';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { StorageService } from '../storage/storage.service';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { StorageLinks } from '../storage/storage-links';
import { UserCacheService } from '../auth/modules/user-cache.service';
import { Organization } from './entities/organization.entity';
import { OrgSettingsService } from './services/org-settings.service';
import { InModule } from '../shared/product-scope/product-scope';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

/** The typefaces the client can draw. Anything else would fall back silently to the default. */
export const BRANDING_FONTS = [
  'Inter', 'Roboto Slab', 'Source Code Pro', 'Lato', 'Montserrat', 'Merriweather', 'Poppins', 'Roboto', 'Open Sans', 'Playfair Display', 'Nunito',
] as const;

export class UpdateBrandingDto {
  /** `#rrggbb`. The client recomputes contrast from it; anything else is refused, not guessed. */
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'validation.constraints.matches' })
  @IsOptional()
  accentColor?: string;

  @IsIn(BRANDING_FONTS)
  @IsOptional()
  fontFamily?: string;

  @IsInt()
  @Min(0)
  @Max(24)
  @IsOptional()
  borderRadius?: number;
}

/**
 * The company's branding: what every member's browser draws the company with.
 *
 * Read by every member (the shell needs it to paint itself, like the company header); changed only
 * with `settings:edit_branding`. Before this, branding lived in one browser's storage and nothing
 * on the server held it.
 */
@ApiTags('Organizations')
@InModule('identidad')
@Controller('organizations/branding')
export class BrandingController {
  private readonly logger = new Logger(BrandingController.name);

  constructor(
    private readonly settings: OrgSettingsService,
    private readonly storage: StorageService,
    private readonly reclaimer: StorageReclaimer,
    private readonly links: StorageLinks,
    private readonly userCache: UserCacheService,
    @InjectTenantRepository(Organization) private readonly organizations: Repository<Organization>,
  ) {}

  @Get()
  @AuthenticatedOnly('Every member draws the company with its branding — colour, typeface, logo — which is shown to anyone signed in and is not sensitive.')
  @ApiOperation({ summary: 'La marca de la empresa: color, tipografía, radio y logo.' })
  async get(@CurrentUser() user: AuthenticatedUser) {
    return this.view(user.organizationId);
  }

  @Patch()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_BRANDING)
  @ApiOperation({ summary: 'Cambia la marca de la empresa.' })
  async update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateBrandingDto) {
    const current = (await this.settings.getForOrg(user.organizationId))?.branding ?? {};
    const next = { ...current };
    if (dto.accentColor !== undefined) next.accentColor = dto.accentColor.toLowerCase();
    if (dto.fontFamily !== undefined) next.fontFamily = dto.fontFamily;
    if (dto.borderRadius !== undefined) next.borderRadius = dto.borderRadius;
    await this.settings.update(user.organizationId, { branding: next });
    return this.view(user.organizationId);
  }

  @Delete()
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_BRANDING)
  @ApiOperation({ summary: 'Vuelve a la marca predeterminada (el logo se conserva).' })
  async reset(@CurrentUser() user: AuthenticatedUser) {
    await this.settings.update(user.organizationId, { branding: null });
    return this.view(user.organizationId);
  }

  @Post('logo')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_BRANDING)
  @ApiOperation({ summary: 'Sube el logo de la empresa (PNG, JPEG o WebP, 2 MB).' })
  // Drawn in every member's browser and on every document the company issues, so it is decoded and
  // rewritten as a PNG of at most 1024 px before it is kept: what is stored is pixels, never the
  // file that was sent (`UPLOAD_POLICIES.logo`).
  @ReceivesFile('file', 'logo')
  async uploadLogo(@CurrentUser() user: AuthenticatedUser, @UploadedFile() logo: InspectedFile<'logo'>) {
    // Kept as a key under the company's own prefix; the URL stored here used to stop working.
    const stored = await this.storage.upload(logo, user.organizationId);
    let previousKey: string | null;
    try {
      previousKey = await this.replaceLogo(user.organizationId, stored.storageKey);
    } catch (error) {
      // Not recorded anywhere: nothing would ever delete it.
      await this.reclaimer.release([stored.storageKey], 'organizations.logo_not_recorded');
      throw error;
    }
    if (previousKey) await this.reclaimer.release([previousKey], 'organizations.logo_replaced');
    return this.view(user.organizationId);
  }

  @Delete('logo')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_BRANDING)
  @ApiOperation({ summary: 'Quita el logo de la empresa.' })
  async removeLogo(@CurrentUser() user: AuthenticatedUser) {
    // The object goes with it: it was only ever this company's logo.
    const previousKey = await this.replaceLogo(user.organizationId, null);
    if (previousKey) await this.reclaimer.release([previousKey], 'organizations.logo_removed');
    return this.view(user.organizationId);
  }

  /**
   * Set the company's logo to `storageKey` (or none) and return the key it replaces, so the caller
   * deletes that object once this has committed. The row is locked while it is read and written:
   * of two uploads racing, the second replaces — and deletes — the first's, never the current one.
   *
   * Every member's cached session carries its copy of the company, logo included, so the copies are
   * dropped once this has committed: kept, they would show the logo just replaced — whose object is
   * about to be deleted — as a broken image until they expired.
   *
   * It throws only when nothing was written: the upload deletes its object on a failure, so a
   * failure after the commit would delete the logo the row now names.
   */
  private async replaceLogo(organizationId: string, storageKey: string | null): Promise<string | null> {
    const previousKey = await this.organizations.manager.transaction(async (manager) => {
      const rows: Array<{ key: string | null }> = await manager.query(
        `SELECT "logo_storage_key" AS "key" FROM "organizations" WHERE "id" = $1 FOR UPDATE`,
        [organizationId],
      );
      await manager.update(Organization, { id: organizationId }, { logoStorageKey: storageKey });
      return rows[0]?.key ?? null;
    });
    await this.forgetCachedCompany(organizationId);
    return previousKey && previousKey !== storageKey ? previousKey : null;
  }

  /**
   * Drop every member's cached copy of the company. Not part of the change: the logo is saved, and
   * a cache that cannot be reached shows the previous one until the copies expire — which the log
   * says, rather than failing a change that was made.
   */
  private async forgetCachedCompany(organizationId: string): Promise<void> {
    try {
      await this.userCache.clearOrganizationMembers(organizationId);
    } catch (error) {
      this.logger.error(
        `The cached sessions of company ${organizationId} keep the previous logo: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private async view(organizationId: string) {
    const [settings, organization] = await Promise.all([
      this.settings.getForOrg(organizationId),
      this.organizations.findOne({ where: { id: organizationId }, select: { id: true, logoStorageKey: true } }),
    ]);
    const branding = settings?.branding ?? {};
    return {
      accentColor: branding.accentColor ?? null,
      fontFamily: branding.fontFamily ?? null,
      borderRadius: branding.borderRadius ?? null,
      // A link made now, good for a few hours: the row keeps the key, never a URL.
      logoUrl: this.links.displayUrl(organization?.logoStorageKey),
    };
  }
}
