import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { createHash } from 'node:crypto';
import { wordsAsWritten } from '@virtex/shared/formats';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { ProductImage } from './entities/product-image.entity';
import { Product } from './entities/product.entity';
import { ProductCategory } from './entities/product-category.entity';
import { StorageService } from '../storage/storage.service';
import { StorageLinks } from '../storage/storage-links';
import { PictureSubject, ProductPicturesPort } from './contracts/product-pictures.contract';
import { NotFoundError } from '../i18n/localized.exception';
import { standardSalesTaxRate } from '../taxes/contracts/document-tax-rates.contract';
import {
  CatalogContext,
  PricingHint,
  ProductCatalogPort,
  ProductMatch,
  StoredProductImage,
} from './contracts/product-catalog.contract';
import { likeTerm } from '../common/database/search-term';

/**
 * Product photos, and the catalogue questions a photo-assisted form needs answered.
 *
 * Every photo is re-encoded before it is stored — by `UploadInspector`, under the `productPhoto`
 * purpose, before this service ever sees it. That is not a cosmetic step:
 *
 *  - **Privacy.** A phone photo carries EXIF, often with the GPS position of the shop or the
 *    employee's home. Re-encoding drops all of it; nothing of the original file survives.
 *  - **Safety.** The bytes are decoded by an image library before anything else trusts them, so a
 *    file that merely claims to be a JPEG is refused, and the pixel limit stops decompression bombs.
 *  - **Orientation.** The EXIF rotation is applied to the pixels first, so a portrait photo is not
 *    stored — and read by a model — on its side.
 *  - **Cost.** A 12-megapixel photo is resized to the size vision models read at anyway.
 *
 * It used to be done here, and again — with different limits — by the supplier-bill reader; the
 * rules now live in one table (`UPLOAD_POLICIES`).
 */
@Injectable()
export class ProductImagesService implements ProductCatalogPort, ProductPicturesPort {
  constructor(
    @InjectRepository(ProductImage) private readonly images: Repository<ProductImage>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ProductCategory) private readonly categories: Repository<ProductCategory>,
    private readonly storage: StorageService,
    private readonly links: StorageLinks,
    private readonly dataSource: DataSource,
  ) {}

  async storeImage(
    organizationId: string,
    userId: string | null,
    photo: InspectedFile<'productPhoto'>,
  ): Promise<StoredProductImage> {
    // The type says so; this says so at run time too, for a caller that built one by hand.
    if (photo.purpose !== 'productPhoto' || !photo.image) {
      throw new Error('A product photo is stored as UploadInspector rewrote it for the catalogue.');
    }
    const { width, height } = photo.image;
    const sha256 = createHash('sha256').update(photo.buffer).digest('hex');
    const kept = (id: string): StoredProductImage => ({ id, sha256, mimeType: photo.mimeType, width, height, data: photo.buffer });

    // The same picture uploaded again — a retry, a double click — is the same stored object.
    const existing = await this.images.findOne({ where: { organizationId, sha256, productId: IsNull() } });
    if (existing) return kept(existing.id);

    const stored = await this.storage.upload(photo, organizationId);
    const image = await this.images.save(
      this.images.create({
        organizationId,
        productId: null,
        storageKey: stored.storageKey,
        mimeType: stored.mimeType,
        fileSize: stored.fileSize,
        width,
        height,
        sha256,
        isPrimary: false,
        uploadedByUserId: userId,
      }),
    );
    return kept(image.id);
  }

  /**
   * Give a product its photos: the ones it was created from, or new ones added while editing it.
   *
   * Only images of this tenant that no product has claimed yet: an image id from another tenant is
   * invisible here, and one already on a product cannot be stolen by naming it. The first becomes
   * the primary image, which every read of the product shows (`urlsFor`); the one that was primary
   * stays in its gallery. Its URL is not copied onto
   * the product: that copy was a presigned URL, and it died fifteen minutes later.
   */
  async claimImages(
    manager: EntityManager,
    organizationId: string,
    productId: string,
    imageIds: string[],
  ): Promise<void> {
    if (!imageIds.length) return;
    const unique = [...new Set(imageIds)];
    const images = await manager.find(ProductImage, {
      where: { organizationId, id: In(unique), productId: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (images.length !== unique.length) {
      throw new NotFoundError('inventory.product_image.not_found');
    }
    await manager.update(ProductImage, { organizationId, productId, isPrimary: true }, { isPrimary: false });
    const ordered = unique.map((id) => images.find((image) => image.id === id)!);
    for (const [index, image] of ordered.entries()) {
      image.productId = productId;
      image.isPrimary = index === 0;
    }
    await manager.save(ordered);
  }

  async listForProduct(
    organizationId: string,
    productId: string,
  ): Promise<Array<{ id: string; url: string | null; isPrimary: boolean; width: number | null; height: number | null }>> {
    const images = await this.images.find({
      where: { organizationId, productId },
      order: { isPrimary: 'DESC', createdAt: 'ASC' },
    });
    const now = Date.now();
    return images.map((image) => ({
      id: image.id,
      url: this.links.displayUrl(image.storageKey, null, now),
      isPrimary: image.isPrimary,
      width: image.width,
      height: image.height,
    }));
  }

  async urlsFor(
    organizationId: string,
    products: ReadonlyArray<PictureSubject>,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Map<string, string | null>> {
    const urls = new Map<string, string | null>();
    if (products.length === 0) return urls;
    const primaries = await manager.find(ProductImage, {
      where: { organizationId, productId: In([...new Set(products.map((product) => product.id))]), isPrimary: true },
      select: { id: true, productId: true, storageKey: true },
      order: { createdAt: 'ASC' },
    });
    const keys = new Map<string, string>();
    for (const image of primaries) {
      if (image.productId && !keys.has(image.productId)) keys.set(image.productId, image.storageKey);
    }
    const now = Date.now();
    for (const product of products) {
      urls.set(product.id, this.links.displayUrl(keys.get(product.id), product.imageUrl, now));
    }
    return urls;
  }

  async catalogContext(organizationId: string): Promise<CatalogContext> {
    const categories = await this.categories.find({
      where: { organizationId, isActive: true },
      order: { sortOrder: 'ASC', name: 'ASC' },
    });
    const byId = new Map(categories.map((category) => [category.id, category]));
    const pathOf = (category: ProductCategory): string => {
      const names: string[] = [];
      let cursor: ProductCategory | undefined = category;
      // Bounded: the tree is at most five deep (ProductCategoriesService), and a cycle cannot loop.
      for (let depth = 0; cursor && depth < 8; depth++) {
        names.unshift(cursor.name);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      return names.join(' › ');
    };

    const units: Array<{ symbol: string; category: string }> = await this.dataSource.query(
      `SELECT "symbol", "category" FROM "unit_of_measure" ORDER BY "category", "symbol"`,
    );
    const brands: Array<{ brand: string }> = await this.dataSource.query(
      `SELECT "brand" FROM "products"
        WHERE "organization_id" = $1 AND "brand" IS NOT NULL
        GROUP BY "brand" ORDER BY COUNT(*) DESC, "brand" LIMIT 200`,
      [organizationId],
    );

    return {
      categories: categories.map((category) => ({
        id: category.id,
        name: category.name,
        path: pathOf(category),
      })),
      units,
      brands: brands.map((row) => row.brand),
      standardTaxRate: await standardSalesTaxRate(this.dataSource.manager, organizationId),
    };
  }

  async findLikelyDuplicates(
    organizationId: string,
    probe: { barcode?: string | null; name?: string | null; brand?: string | null },
  ): Promise<ProductMatch[]> {
    const matches = new Map<string, ProductMatch>();
    const toMatch = (product: Product, reason: ProductMatch['reason'], similarity: number): ProductMatch => ({
      id: product.id,
      name: product.name,
      sku: product.sku ?? null,
      barcode: product.barcode ?? null,
      brand: product.brand ?? null,
      imageUrl: product.imageUrl ?? null,
      reason,
      similarity,
    });

    const barcode = probe.barcode?.trim();
    if (barcode) {
      const product = await this.products.findOne({ where: { organizationId, barcode } });
      if (product) matches.set(product.id, toMatch(product, 'barcode', 1));
    }

    const name = probe.name?.trim();
    if (name) {
      // Word overlap, in the database: the significant words of the proposed name, each required.
      // Coarse on purpose — this asks a person "is it one of these?", it does not decide.
      const words = wordsAsWritten(name)
        .filter((word) => word.length >= 3)
        .slice(0, 4);
      if (words.length) {
        const conditions = words.map((_, index) => `lower("name") LIKE $${index + 2}`).join(' AND ');
        const rows: Product[] = await this.products.query(
          `SELECT "id", "name", "sku", "barcode", "brand", "image_url" AS "imageUrl"
             FROM "products" WHERE "organization_id" = $1 AND ${conditions} LIMIT 5`,
          [organizationId, ...words.map(likeTerm)],
        );
        for (const row of rows) {
          if (!matches.has(row.id)) matches.set(row.id, toMatch(row, 'name', 0.6));
        }
      }
    }

    return this.withPictures(organizationId, [...matches.values()].sort((a, b) => b.similarity - a.similarity));
  }

  async describeProducts(organizationId: string, ids: string[]): Promise<ProductMatch[]> {
    if (!ids.length) return [];
    const products = await this.products.find({ where: { organizationId, id: In(ids) } });
    return this.withPictures(
      organizationId,
      products.map((product) => ({
        id: product.id,
        name: product.name,
        sku: product.sku ?? null,
        barcode: product.barcode ?? null,
        brand: product.brand ?? null,
        imageUrl: product.imageUrl ?? null,
        reason: 'name',
        similarity: 0,
      })),
    );
  }

  /** The matches with the picture each product shows, rather than only the address it was given. */
  private async withPictures(organizationId: string, matches: ProductMatch[]): Promise<ProductMatch[]> {
    const urls = await this.urlsFor(organizationId, matches);
    return matches.map((match) => ({ ...match, imageUrl: urls.get(match.id) ?? null }));
  }

  async pricingHint(organizationId: string, categoryId: string | null): Promise<PricingHint> {
    const rows: Array<{ markup: string | null; n: string }> = await this.dataSource.query(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY "price" / "cost") AS "markup", COUNT(*) AS "n"
         FROM "products"
        WHERE "organization_id" = $1 AND "cost" > 0 AND "price" > 0
          AND ($2::uuid IS NULL OR "category_id" = $2::uuid)`,
      [organizationId, categoryId],
    );
    const sampleSize = Number(rows[0]?.n ?? 0);
    const markup = rows[0]?.markup === null || rows[0]?.markup === undefined ? null : Number(rows[0].markup);
    // Fewer than three products is an anecdote, not a typical markup.
    return { typicalMarkup: sampleSize >= 3 ? markup : null, sampleSize };
  }
}
