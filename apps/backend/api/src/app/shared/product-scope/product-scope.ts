import { SetMetadata } from '@nestjs/common';
import type { PlatformModule, ProductCode } from '@virtex/shared/types';

// The platform modules are shared with the client, which gates its menu by the same list.
export { PLATFORM_MODULES, type PlatformModule } from '@virtex/shared/types';

export const PRODUCT_SCOPE_KEY = 'productScope';

/** What a route declares about the products it serves. */
export type ProductScope =
  | { readonly module: PlatformModule; readonly products?: undefined }
  | { readonly products: readonly ProductCode[]; readonly module?: undefined };

/**
 * The platform module a controller is part of: the module of its folder.
 *
 * The products allowed in are the ones whose definition runs on that module
 * (`PRODUCT_DEFINITIONS`), so what a product reaches is decided in one place and every route follows
 * it. Every controller declares it (`verify:product-scope`), and `ProductAccessGuard` refuses a route
 * that does not — a route nobody placed is a route nobody decided who may use.
 */
export const InModule = (module: PlatformModule) => SetMetadata<string, ProductScope>(PRODUCT_SCOPE_KEY, { module });

/**
 * Narrow a route, or a controller, to some products: where a module serves products that a
 * particular screen does not. It replaces what `@InModule` would allow, never adds to it silently:
 * the gate checks that the products named are products of the catalogue.
 */
export const ForProducts = (...products: ProductCode[]) =>
  SetMetadata<string, ProductScope>(PRODUCT_SCOPE_KEY, { products });
