/** A supplier matches what was typed by its name, its tax number or its e-mail; over `:term`. */
export const SUPPLIER_MATCHES = '(supplier.name ILIKE :term OR supplier.taxId ILIKE :term OR supplier.email ILIKE :term)';
