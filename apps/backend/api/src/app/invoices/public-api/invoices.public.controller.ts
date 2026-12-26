import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { cursorPage } from '../../common/public-api/cursor-page';
import { PublicApi, PublicIdempotent } from '../../common/public-api/public-api.decorators';
import { ApiProblems } from '../../common/public-api/problem-details';
import { fiscalStandingOf } from '../../einvoicing/contracts/fiscal-standing.contract';
import { BranchScoped } from '../../organizations/contracts/branch-scope.interceptor';
import { applyBranchScope, loadBranchScope } from '../../organizations/contracts/branch.contract';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { Invoice } from '../entities/invoice.entity';
import { MakesInvoice } from '../invoice-route.decorators';
import { InvoicesService } from '../invoices.service';
import {
  CreatePublicInvoice,
  IssuePublicInvoice,
  ListPublicInvoicesQuery,
  PublicInvoice,
  PublicInvoicePage,
  fromPublicInvoice,
  internalStatusesOf,
  toPublicInvoice,
  toPublicInvoiceSummary,
} from './public-invoice.dto';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Billing, for other programs.
 *
 * Every rule is the invoices service's: the same guards, the same numbering and the same posting as
 * the screens. What is of its own here is only the shape of what goes in and out.
 */
@PublicApi('Invoices')
@InModule('ventas')
@Controller('public/invoices')
@BranchScoped(Invoice)
export class InvoicesPublicController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly db: TenantUnitOfWork,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'List invoices and notes', description: 'Newest first, without their lines.' })
  @ApiOkResponse({ type: PublicInvoicePage })
  @ApiProblems()
  async listInvoices(@Query() query: ListPublicInvoicesQuery, @CurrentUser() user: AuthenticatedUser): Promise<PublicInvoicePage> {
    const { organizationId } = user;
    const { manager } = this.db;
    const found = manager.getRepository(Invoice).createQueryBuilder('invoice').where('invoice.organizationId = :organizationId', { organizationId });
    applyBranchScope(found, 'invoice', await loadBranchScope(manager, organizationId, user.id));
    if (query.customerId) found.andWhere('invoice.customerId = :customerId', { customerId: query.customerId });
    if (query.status) found.andWhere('invoice.status IN (:...statuses)', { statuses: internalStatusesOf(query.status) });
    if (query.externalReference) found.andWhere('invoice.externalReference = :reference', { reference: query.externalReference });
    if (query.issuedFrom) found.andWhere('invoice.issueDate >= :from', { from: query.issuedFrom });
    if (query.issuedTo) found.andWhere('invoice.issueDate <= :to', { to: query.issuedTo });

    const { items, nextCursor } = await cursorPage(found, query);
    const fiscal = await fiscalStandingOf(manager, organizationId, items.map((invoice) => invoice.id));
    return { data: items.map((invoice) => toPublicInvoiceSummary(invoice, fiscal.get(invoice.id))), nextCursor };
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'Get an invoice or note' })
  @ApiOkResponse({ type: PublicInvoice })
  @ApiProblems(404)
  getInvoice(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser): Promise<PublicInvoice> {
    return this.view(id, user);
  }

  @Post()
  @PublicIdempotent()
  @MakesInvoice()
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  @ApiOperation({ summary: 'Create an invoice', description: 'As a draft, or issued in the same step with `issue`.' })
  @ApiCreatedResponse({ type: PublicInvoice })
  @ApiProblems(404, 409, 422)
  async createInvoice(@Body() body: CreatePublicInvoice, @CurrentUser() user: AuthenticatedUser): Promise<PublicInvoice> {
    const { id } = await this.invoices.create(fromPublicInvoice(body), user.organizationId, user.id);
    return this.view(id, user);
  }

  @Post(':id/issue')
  @HttpCode(HttpStatus.OK)
  @PublicIdempotent()
  @MakesInvoice()
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  @ApiOperation({ summary: 'Issue a draft', description: 'Takes the fiscal number, posts the sale and sends the electronic document to the tax authority.' })
  @ApiOkResponse({ type: PublicInvoice })
  @ApiProblems(404, 409, 422)
  async issueInvoice(
    @Param('id', UuidParamPipe) id: string,
    @Body() body: IssuePublicInvoice,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PublicInvoice> {
    await this.invoices.issue(id, user.organizationId, body.fiscalDocumentType);
    return this.view(id, user);
  }

  private async view(id: string, user: AuthenticatedUser): Promise<PublicInvoice> {
    const invoice = await this.invoices.findOne(id, user.organizationId, user.id);
    const fiscal = await fiscalStandingOf(this.db.manager, user.organizationId, [id]);
    return toPublicInvoice(invoice, fiscal.get(id));
  }
}
