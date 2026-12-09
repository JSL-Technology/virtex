import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Industry, CompanySize } from '@virtex/shared/types';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { InModule } from '../../shared/product-scope/product-scope';

@ApiTags('Config')
@InModule('plataforma')
@Controller('config')
export class ConfigController {
  @Get('registration-options')
  @AuthenticatedOnly(
    'Static options the signup form renders. Carries no tenant data — the same list for everyone.',
  )
  @ApiOperation({ summary: 'Get registration options (industries, company sizes)' })
  @ApiResponse({ status: 200, description: 'Registration options retrieved successfully' })
  getRegistrationOptions() {
    return {
      industries: Object.values(Industry),
      companySizes: Object.values(CompanySize),
    };
  }
}
