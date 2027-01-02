import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty } from '@nestjs/swagger';
import { PublicApi } from '../../common/public-api/public-api.decorators';
import { ApiProblems } from '../../common/public-api/problem-details';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { InModule } from '../../shared/product-scope/product-scope';
import { ApiKey } from '../api-keys/api-key.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { organizationFiscalIdentity } from '../../organizations/contracts/fiscal-identity.contract';
import { organizationMarket } from '../../organizations/contracts/market.contract';

export class PublicApiCompany {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ example: 'DO', description: 'ISO 3166-1 alpha-2. Every company is in a market.' })
  country: string;

  @ApiProperty({ type: String, nullable: true, example: 'DOP', description: 'The currency of its books, ISO 4217.' })
  currency: string | null;
}

export class PublicApiKeyInUse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: [String], example: ['invoices:view'], description: 'What it can do now: what it was given, less what the person who issued it no longer has.' })
  scopes: string[];

  @ApiProperty({ type: String, format: 'date-time', description: 'When it stops working. Replace it before.' })
  expiresAt: string;
}

export class PublicApiIdentity {
  @ApiProperty({ type: PublicApiCompany })
  company: PublicApiCompany;

  @ApiProperty({ type: PublicApiKeyInUse })
  apiKey: PublicApiKeyInUse;
}

@PublicApi('Account')
@InModule('configuracion')
@Controller('public/me')
export class MePublicController {
  constructor(private readonly db: TenantUnitOfWork) {}

  @Get()
  @AuthenticatedOnly('Answers a key only about itself and the company it belongs to: what an integration checks first.')
  @ApiOperation({ summary: 'Whose key this is', description: 'The company the key belongs to and what it may do.' })
  @ApiOkResponse({ type: PublicApiIdentity })
  @ApiProblems()
  async whoAmI(@CurrentUser() user: AuthenticatedUser): Promise<PublicApiIdentity> {
    const [{ legalName }, { country, baseCurrency }] = await Promise.all([
      organizationFiscalIdentity(this.db.manager, user.organizationId),
      organizationMarket(this.db.manager, user.organizationId),
    ]);
    const company: PublicApiCompany = { id: user.organizationId, name: legalName, country, currency: baseCurrency };
    const key = await this.db.manager.findOneByOrFail(ApiKey, { id: user.apiKey?.id, organizationId: user.organizationId });
    return { company, apiKey: { id: key.id, name: key.name, scopes: user.permissions, expiresAt: key.expiresAt.toISOString() } };
  }
}
