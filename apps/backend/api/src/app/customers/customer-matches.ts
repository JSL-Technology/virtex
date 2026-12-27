/** A customer matches what was typed by its name, its tax number or its e-mail; over `:term`. */
export const CUSTOMER_MATCHES = '(customer.companyName ILIKE :term OR customer.taxId ILIKE :term OR customer.email ILIKE :term)';
