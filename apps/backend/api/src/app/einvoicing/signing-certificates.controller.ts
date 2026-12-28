import { Body, Controller, Delete, Get, Param, Post, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { UploadCertificateFieldsDto } from './dto/upload-certificate.dto';
import { FiscalRegimeSettingsService } from './services/fiscal-regime-settings.service';
import { FiscalSubmissionService } from './services/fiscal-submission.service';
import { SigningCertificateService } from './services/signing-certificate.service';

/**
 * The certificate that signs the company's electronic documents, in every market whose regime uses
 * one. Beside the rest of the e-invoicing configuration, not among the document operations: both
 * change what the company can issue, and both may ask for the password again.
 */
@ApiTags('Facturación electrónica — Configuración')
@ApiBearerAuth()
@InModule('ventas')
@Controller('einvoicing/certificates')
export class SigningCertificatesController {
  constructor(
    private readonly certificates: SigningCertificateService,
    private readonly submissions: FiscalSubmissionService,
    private readonly settings: FiscalRegimeSettingsService,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.certificates.list(user.organizationId);
  }

  @Post()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  // A PKCS#12 by its structure, held in memory only: an upload never touches the filesystem, and
  // this one is the company's private key. It is encrypted at rest by the service, never stored as
  // a file.
  @ReceivesFile('file', 'signingCertificate')
  async upload(
    @UploadedFile() certificate: InspectedFile<'signingCertificate'>,
    @Body() body: UploadCertificateFieldsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const uploaded = await this.certificates.upload(user.organizationId, { pfx: certificate.buffer, password: body.password, alias: body.alias ?? '' });
    // A new certificate is what most often fixes refused credentials: a suspension for the one it
    // replaces lifts on its own (`AuthorityConductService`), and what waited is due now, not in an
    // hour (audit 2026-12-13, F-02).
    const country = await this.settings.countryOf(user.organizationId);
    if (country && (await this.submissions.authoritySuspension(user.organizationId, country)) === null) {
      await this.submissions.requeueNotConfigured(user.organizationId, country);
    }
    return uploaded;
  }

  /**
   * Stop signing with it. Without another one, the company issues no electronic document until it
   * uploads one — and in a market where they are mandatory, no document at all. The password is
   * asked for again, as for the credential the documents travel with (auditoría V-31).
   */
  @Delete(':id')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  @ApiOperation({ summary: 'Desactivar un certificado de firma.' })
  async deactivate(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    await this.certificates.deactivate(user.organizationId, id);
    return { success: true };
  }
}
