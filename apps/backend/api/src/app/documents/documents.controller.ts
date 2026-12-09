import { UploadDocumentFieldsDto } from './dto/upload-document.dto';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { storedFileResponse } from '../common/http/file-response';
import type { HttpResponse } from '../common/http/http.types';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { DocumentsService } from './documents.service';
import {
  CreateFolderDto,
  ListDocumentsDto,
  MoveDocumentDto,
  RenameDocumentDto,
  UpdateDocumentDto,
} from './dto/documents.dto';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The tenant's document repository.
 *
 * There was no controller: the repository screen listed six files invented in the browser and its
 * upload button uploaded nothing. See {@link DocumentsService} for what the tree guarantees.
 */
@ApiTags('Documents')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @HasPermission(PERMISSIONS.DOCUMENTS_VIEW)
  @ApiOperation({ summary: 'Lista el contenido de una carpeta, o busca en todo el árbol.' })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListDocumentsDto) {
    return this.documents.list(user.organizationId, query);
  }

  @Get(':id/breadcrumb')
  @HasPermission(PERMISSIONS.DOCUMENTS_VIEW)
  @ApiOperation({ summary: 'La cadena de carpetas desde la raíz hasta este nodo.' })
  breadcrumb(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.breadcrumb(id, user.organizationId);
  }

  @Get(':id/download')
  @HasPermission(PERMISSIONS.DOCUMENTS_VIEW)
  @ApiOperation({ summary: 'Descarga el archivo, en streaming.' })
  async download(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<StreamableFile> {
    const { node, file } = await this.documents.stream(id, user.organizationId);
    // The type recorded at upload, not what storage infers from the object (a local filesystem has
    // nothing to infer it from).
    return storedFileResponse(
      reply,
      { stream: file.stream, fileSize: file.fileSize, fileName: node.name, mimeType: node.mimeType || file.mimeType },
      'download',
    );
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.DOCUMENTS_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.findOne(id, user.organizationId);
  }

  @Post('folders')
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Crea una carpeta.' })
  createFolder(@Body() dto: CreateFolderDto, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.createFolder(dto, user.organizationId, user.id);
  }

  @Post('upload')
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Sube un archivo a una carpeta (hasta 25 MB).' })
  // 25 MB, of the kinds a business keeps as a document (`UPLOAD_POLICIES.document`). The route used
  // to announce 50 MB while the multipart plugin refused anything above 10.
  @ReceivesFile('file', 'document')
  upload(
    @UploadedFile() file: InspectedFile<'document'>,
    @Body() body: UploadDocumentFieldsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.upload(
      file,
      {
        parentId: body?.parentId || undefined,
        templateType: body?.templateType,
        description: body?.description,
      },
      user.organizationId,
      user.id,
    );
  }

  @Patch(':id/rename')
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  rename(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: RenameDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.rename(id, dto, user.organizationId);
  }

  @Patch(':id/move')
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  move(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: MoveDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.move(id, dto, user.organizationId);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Marca un archivo como plantilla, o cambia su descripción.' })
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.update(id, dto, user.organizationId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Borra un nodo y todo lo que cuelga de él, objetos incluidos.' })
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.remove(id, user.organizationId);
  }
}
