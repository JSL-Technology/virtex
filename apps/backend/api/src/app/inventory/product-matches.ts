/** A product matches what was typed by its name, its code or the code on its packaging; over `:term`. */
export const PRODUCT_MATCHES = '(product.name ILIKE :term OR product.sku ILIKE :term OR product.barcode ILIKE :term)';
