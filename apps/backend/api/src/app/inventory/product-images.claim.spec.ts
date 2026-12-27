import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ProductKind } from '@virtex/shared/types';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { InventoryService } from './inventory.service';
import { Product } from './entities/product.entity';
import { ProductImage } from './entities/product-image.entity';
import { ProductImagesService } from './product-images.service';

/**
 * The photo of a product that already exists, against the real database.
 *
 * The form showed the new photo, saved, and lost it: an update did not take `imageIds`, and the screen
 * did not send them either. A photo is now stored first and becomes the product's picture with the
 * rest of the edit, or not at all.
 */
describeWithDb('a new photo for a product that exists', () => {
  jest.setTimeout(60_000);
  let dataSource: DataSource;
  let inventory: InventoryService;
  let organizationId: string;
  let product: Product;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    inventory = new InventoryService(
      dataSource.getRepository(Product),
      dataSource,
      {} as never,
      { assertUsable: async () => undefined } as never,
      {} as never,
      new ProductImagesService(dataSource.getRepository(ProductImage), dataSource.getRepository(Product), {} as never, {} as never, {} as never, dataSource),
      {} as never,
    );
  });

  afterAll(async () => {
    for (const id of companies.slice(1)) await dataSource.query('DELETE FROM organizations WHERE id = $1', [id]);
    await dropTestOrganization(dataSource, companies[0]);
  });

  const companies: string[] = [];
  const company = async () => {
    const id = await createTestOrganization(dataSource, 'QA-FOTO');
    companies.push(id);
    return id;
  };
  const photo = async (values: Partial<ProductImage> = {}) => {
    const repository = dataSource.getRepository(ProductImage);
    const saved = await repository.save(
      repository.create({
        organizationId,
        productId: null,
        storageKey: `product-images/${organizationId}/${randomUUID()}.jpg`,
        mimeType: 'image/jpeg',
        fileSize: 10,
        sha256: randomUUID().replaceAll('-', '').repeat(2),
        isPrimary: false,
        ...values,
      }),
    );
    return saved.id;
  };
  const gallery = async () => {
    const images = await dataSource.getRepository(ProductImage).find({ where: { organizationId, productId: product.id } });
    return Object.fromEntries(images.map((image) => [image.id, image.isPrimary]));
  };

  beforeEach(async () => {
    organizationId = await company();
    const repository = dataSource.getRepository(Product);
    product = await repository.save(
      repository.create({ organizationId, name: 'QA-Café', price: 100, cost: 60, stock: 0, kind: ProductKind.GOOD }),
    );
  });

  it('becomes the picture, and the one it had stays in the gallery', async () => {
    const first = await photo({ productId: product.id, isPrimary: true });
    const second = await photo();

    await inventory.update(product.id, { imageIds: [second] }, organizationId, null);

    expect(await gallery()).toEqual({ [first]: false, [second]: true });
  });

  it('leaves the picture alone when the edit carries no photo', async () => {
    const first = await photo({ productId: product.id, isPrimary: true });
    await inventory.update(product.id, { name: 'QA-Café molido' }, organizationId, null);
    expect(await gallery()).toEqual({ [first]: true });
  });

  it("refuses another company's photo, and undoes the whole edit with it", async () => {
    const first = await photo({ productId: product.id, isPrimary: true });
    const foreign = await photo({ organizationId: await company() });

    await expect(inventory.update(product.id, { name: 'QA-Otro', imageIds: [foreign] }, organizationId, null)).rejects.toThrow();

    expect(await gallery()).toEqual({ [first]: true });
    expect((await dataSource.getRepository(Product).findOneByOrFail({ id: product.id })).name).toBe('QA-Café');
  });
});
