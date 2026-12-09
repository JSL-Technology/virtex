import sharp from 'sharp';
import { ProductImagesService } from './product-images.service';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { inspectedFile } from '../common/uploads/testing/inspected-file';
import { samplePdf } from '../common/uploads/testing/sample-files';

/**
 * What happens to a photo on its way into the catalogue — run against the real image library and
 * the real inspection, because "the metadata is stripped" is only true if the bytes say so.
 */
describe('ProductImagesService.storeImage', () => {
  const build = () => {
    const uploads: Array<{ file: InspectedFile; owner: string }> = [];
    const images = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((row) => row),
      save: jest.fn(async (row) => ({ ...row, id: 'img-1' })),
    };
    const storage = {
      upload: jest.fn(async (file: InspectedFile, owner: string) => {
        uploads.push({ file, owner });
        return { storageKey: `product-images/${owner}/1780000000000-00112233445566778899aabbccddeeff.jpg`, fileSize: file.size, mimeType: file.mimeType };
      }),
    };
    const service = new ProductImagesService(images as never, {} as never, {} as never, storage as never, {} as never, {} as never);
    return { service, uploads, images };
  };

  /** A 3000×2000 photo carrying a GPS position and an "rotate 90°" orientation flag. */
  const phonePhoto = () =>
    sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 120, b: 40 } } })
      .withExif({ IFD0: { Make: 'PhoneCo' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 28/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

  /** The photo as the catalogue routes hand it over. */
  const uploaded = async (name = 'p.jpg', bytes?: Buffer) => inspectedFile('productPhoto', name, bytes ?? (await phonePhoto()));

  it('stores the photo with every piece of metadata gone, GPS included', async () => {
    const { service, uploads } = build();
    const original = await phonePhoto();
    expect((await sharp(original).metadata()).exif).toBeDefined();

    await service.storeImage('org-1', 'user-1', await uploaded('p.jpg', original));

    const stored = await sharp(uploads[0].file.buffer).metadata();
    expect(stored.exif).toBeUndefined();
    expect(uploads[0].file.buffer.includes(Buffer.from('PhoneCo'))).toBe(false);
  });

  it('stores it turned the way it was taken and no larger than a model reads, under the company', async () => {
    const { service, uploads } = build();
    const result = await service.storeImage('org-1', null, await uploaded());
    // Orientation 6 is a portrait photo stored sideways: once applied, it is taller than wide.
    expect(result.height).toBe(1568);
    expect(result.width).toBeLessThan(result.height);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(uploads[0].owner).toBe('org-1');
    expect(uploads[0].file.purpose).toBe('productPhoto');
  });

  it('refuses a file inspected for anything but the catalogue, whatever a caller claims it is', async () => {
    const { service, uploads } = build();
    const document = await inspectedFile('document', 'foto.jpg', samplePdf());
    await expect(service.storeImage('org-1', null, document as unknown as InspectedFile<'productPhoto'>)).rejects.toThrow(
      'as UploadInspector rewrote it for the catalogue',
    );
    expect(uploads).toHaveLength(0);
  });

  it('stores the same picture once, however many times it is uploaded', async () => {
    const { service, uploads, images } = build();
    const photo = await phonePhoto();
    await service.storeImage('org-1', null, await uploaded('a.jpg', photo));
    images.findOne.mockResolvedValue({ id: 'img-1', sha256: 'x' });
    const again = await service.storeImage('org-1', null, await uploaded('a.jpg', photo));
    expect(again.id).toBe('img-1');
    expect(uploads).toHaveLength(1);
  });
});

/**
 * What a product shows as its picture: its first uploaded photo, as a link made when it is read;
 * else the address it was given; else nothing. Never a stored URL — the copied one died fifteen
 * minutes after the product was created.
 */
describe('ProductImagesService.urlsFor', () => {
  const ORG = '2f0c1d9e-0000-4000-8000-000000000001';
  const PRIMARY = `product-images/${ORG}/1780000000000-00112233445566778899aabbccddeeff.jpg`;
  const LATER = `product-images/${ORG}/1780000000001-0123456789abcdef0123456789abcdef.jpg`;

  const build = (rows: Array<{ productId: string; storageKey: string }>) => {
    const manager = { find: jest.fn().mockResolvedValue(rows) };
    const links = { displayUrl: jest.fn((key: string | undefined, fallback: string | null | undefined) => (key ? `link:${key}` : fallback ?? null)) };
    const service = new ProductImagesService({} as never, {} as never, {} as never, {} as never, links as never, { manager } as never);
    return { service, manager, links };
  };

  it('shows the first primary photo over the address typed in, the address when there is no photo, else nothing', async () => {
    const { service } = build([
      { productId: 'p-1', storageKey: PRIMARY },
      { productId: 'p-1', storageKey: LATER },
    ]);
    const urls = await service.urlsFor(ORG, [
      { id: 'p-1', imageUrl: 'https://cdn.example/typed.jpg' },
      { id: 'p-2', imageUrl: 'https://cdn.example/barcode.jpg' },
      { id: 'p-3', imageUrl: null },
    ]);
    expect([...urls]).toEqual([
      ['p-1', `link:${PRIMARY}`],
      ['p-2', 'https://cdn.example/barcode.jpg'],
      ['p-3', null],
    ]);
  });

  it('asks once, for this company’s primary photos of exactly these products, oldest first', async () => {
    const { service, manager } = build([]);
    const transaction = { find: jest.fn().mockResolvedValue([]) };
    await service.urlsFor(ORG, [{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-1' }], transaction as never);

    expect(manager.find).not.toHaveBeenCalled();
    expect(transaction.find).toHaveBeenCalledTimes(1);
    const [, options] = transaction.find.mock.calls[0];
    expect(options.where.organizationId).toBe(ORG);
    expect(options.where.isPrimary).toBe(true);
    expect(options.where.productId.value).toEqual(['p-1', 'p-2']);
    expect(options.order).toEqual({ createdAt: 'ASC' });
  });

  it('asks nothing for no products', async () => {
    const { service, manager } = build([]);
    expect((await service.urlsFor(ORG, [])).size).toBe(0);
    expect(manager.find).not.toHaveBeenCalled();
  });
});
