import { SetMetadata } from '@nestjs/common';
import type { ProductCode } from '@virtex/shared/types';

/**
 * The modules of the platform, as the boundaries gate knows them (`MODULE_OF_FOLDER` in
 * `tools/verify/module-boundaries.config.mjs`). A product runs on some of them
 * (`PRODUCT_DEFINITIONS`), and a route belongs to exactly one.
 */
export const PLATFORM_MODULES = [
  'plataforma',
  'identidad',
  'configuracion',
  'contabilidad',
  'finanzas',
  'ventas',
  'compras',
  'inventario',
  'rrhh',
  'reportes',
  'inteligencia',
] as const;

export type PlatformModule = (typeof PLATFORM_MODULES)[number];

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
