import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { InModule } from '../shared/product-scope/product-scope';
import {
  type ReceivedDocumentAnswer,
  ReceivedDocumentAnswerRegistry,
} from '../contracts/fiscal-records/received-document-answer.contract';
import { ListReceivedDocumentsDto } from './dto/list-received-documents.dto';
import { ReceivedAnswerDto } from './dto/received-answer.dto';
import { ReceivedBillsService } from './received-bills.service';

/**
 * The suppliers' electronic documents the company's receptor accepted, as purchases to enter: each
 * with the bill already entered from it, or a suggested bill read from the signed document.
 *
 * Each may be answered (QA-16): accepted, or formally disputed. That is an act on a purchase, whoever
 * transmits it: it takes the permission of whoever records a supplier's bill, and electronic
 * invoicing signs it and sends it, asked through its contract.
 */
@ApiTags('Accounts Payable')
@ApiBearerAuth()
@InModule('compras')
@Controller('accounts-payable/received-documents')
export class ReceivedBillsController {
  constructor(
    private readonly received: ReceivedBillsService,
    private readonly answers: ReceivedDocumentAnswerRegistry,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  @ApiOperation({
    summary:
      'Suppliers’ electronic documents received, with the bill entered from each.',
  })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListReceivedDocumentsDto) {
    return this.received.list(user.organizationId, query);
  }

  @Post(':id/suggestion')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Read a received electronic document into a suggested bill. Keeps the XML; records no bill.',
  })
  suggest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
  ) {
    return this.received.suggest(user.organizationId, user.id, id);
  }

  @Post(':id/answer')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept or reject a document received from a supplier; tells the supplier and the authority',
  })
  answer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReceivedAnswerDto,
  ): Promise<ReceivedDocumentAnswer> {
    return this.answers.answer(user.organizationId, id, {
      verdict: dto.verdict,
      reason: dto.reason ?? null,
      declaredBy: user.id,
    });
  }

  @Post(':id/answer/resend')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Send the answer given again, now, to whoever has yet to receive it',
  })
  resendAnswer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
  ): Promise<ReceivedDocumentAnswer> {
    return this.answers.resend(user.organizationId, id);
  }
}
