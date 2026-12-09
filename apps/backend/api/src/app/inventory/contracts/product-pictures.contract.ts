import type { EntityManager } from 'typeorm';

/** A product, as far as its picture is concerned. */
export interface PictureSubject {
  id: string;
  /** An address the picture already has elsewhere: typed in, or found in a barcode database. */
  imageUrl?: string | null;
}

/**
 * What a product shows as its picture, for every read that shows one.
 *
 * Its first uploaded photo (`product_images.is_primary`), as a link good for a few hours; else the
 * address the product was given (`products.image_url`); else nothing. Never a stored URL: the first
 * photo's URL used to be copied into `image_url` when the product was created, and on S3 that was a
 * presigned URL dead fifteen minutes later — a till showed a broken image for every product created
 * from a photo.
 */
export abstract class ProductPicturesPort {
  /** Each product's picture, by product id. One query for the lot, whatever their number. */
  abstract urlsFor(
    organizationId: string,
    products: ReadonlyArray<PictureSubject>,
    manager?: EntityManager,
  ): Promise<Map<string, string | null>>;
}
