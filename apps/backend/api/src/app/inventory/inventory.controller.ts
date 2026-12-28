
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UploadedFile,
} from '@nestjs/common';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { ProductImagesService } from './product-images.service';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { InventoryService } from './inventory.service';
import { Product } from './entities/product.entity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { ProductChoicesQueryDto } from './dto/product-choices.dto';
import { ProductChoicesService } from './product-choices.service';
import { UnitConversionService } from './unit-conversion.service';

@InModule('inventario')
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly images: ProductImagesService,
    private readonly unitConversions: UnitConversionService,
    private readonly choices: ProductChoicesService,
  ) {}

  /**
   * Store a product photo before the product exists; the create request claims it by id.
   *
   * The image was only ever previewed in the browser and its URL field left empty, so no product in
   * the catalogue had a photo. The bytes are decoded, stripped of metadata (GPS included) and
   * re-encoded before they are stored (`UPLOAD_POLICIES.productPhoto`).
   */
  @Post('images')
  @HasPermission(PERMISSIONS.PRODUCTS_CREATE)
  @ReceivesFile('file', 'productPhoto')
  async uploadImage(@UploadedFile() photo: InspectedFile<'productPhoto'>, @CurrentUser() user: AuthenticatedUser) {
    const image = await this.images.storeImage(user.organizationId, user.id, photo);
    return { id: image.id, width: image.width, height: image.height };
  }

  /**
   * Store a new photo for a product that exists. It is not the product's picture yet: saving the
   * product with its id makes it so (`PATCH /inventory/:id`, `imageIds`), so leaving without saving
   * changes nothing. Whoever may edit the catalogue may do it, without being able to add to it.
   */
  @Post(':id/images')
  @HasPermission(PERMISSIONS.PRODUCTS_EDIT)
  @ReceivesFile('file', 'productPhoto')
  async uploadImageFor(
    @Param('id', UuidParamPipe) id: string,
    @UploadedFile() photo: InspectedFile<'productPhoto'>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.inventoryService.findOne(id, user.organizationId);
    return this.uploadImage(photo, user);
  }

  @Get(':id/images')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  listImages(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.images.listForProduct(user.organizationId, id);
  }

  @Post()
  @HasPermission(PERMISSIONS.PRODUCTS_CREATE)
  async create(@Body() createProductDto: CreateProductDto, @CurrentUser() user: AuthenticatedUser) {
    const product = await this.inventoryService.create(createProductDto, user.organizationId, user.id);
    return (await this.withPictures(user.organizationId, [product]))[0];
  }

  /** The catalogue. */
  @Get()
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.withPictures(user.organizationId, await this.inventoryService.findAll(user.organizationId));
  }

  /** The products a field offers, for what the product is wanted for. */
  @Get('choices')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  chooseFrom(@Query() asked: ProductChoicesQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.choices.page(user.organizationId, asked);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  async findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const product = await this.inventoryService.findOne(id, user.organizationId);
    return (await this.withPictures(user.organizationId, [product]))[0];
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.PRODUCTS_EDIT)
  async update(@Param('id', UuidParamPipe) id: string, @Body() updateProductDto: UpdateProductDto, @CurrentUser() user: AuthenticatedUser) {
    const product = await this.inventoryService.update(id, updateProductDto, user.organizationId, user.id);
    return (await this.withPictures(user.organizationId, [product]))[0];
  }

  /**
   * The units a document line of this product can be in, each with the stock units one of it
   * holds, and its default purchase and sales unit (INV-14). What the line forms offer.
   */
  @Get(':id/units')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  units(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.unitConversions.optionsFor(user.organizationId, id);
  }

  @Get(':id/dependents')
  @HasPermission(PERMISSIONS.PRODUCTS_VIEW)
  dependents(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.inventoryService.dependents(id, user.organizationId);
  }

  @Delete(':id')
  @HasPermission(PERMISSIONS.PRODUCTS_DELETE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.inventoryService.remove(id, user.organizationId, user.id);
  }

  /**
   * The products as the API shows them: `imageUrl` is the picture each one shows — its first
   * photo, linked for a few hours, or else the address it was given — where the column holds only
   * the latter. A copy of the entity, so a link never sits on an instance that could be saved.
   */
  private async withPictures(
    organizationId: string,
    products: Product[],
  ): Promise<Array<Omit<Product, 'imageUrl'> & { imageUrl: string | null }>> {
    const urls = await this.images.urlsFor(organizationId, products);
    return products.map((product) => ({ ...product, imageUrl: urls.get(product.id) ?? null }));
  }
}