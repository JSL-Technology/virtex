import { PRODUCT_CODES, ProductCode } from '@virtex/shared/types';

/**
 * What each product runs on, as the server knows it (docs/arquitectura/08 §3).
 *
 * `modules` are the platform modules of `tools/verify/module-boundaries.config.mjs` — the units the
 * boundaries gate checks — that the product needs to work. A product is enabled for a company
 * together with what it depends on, never without it; a planned product names none until it is
 * designed, rather than guessing.
 */
export interface ProductDefinition {
  readonly code: ProductCode;
  readonly modules: readonly string[];
}

const ALL_BUSINESS_MODULES = [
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

export const PRODUCT_DEFINITIONS: Readonly<Record<ProductCode, ProductDefinition>> = {
  // The suite as it is sold today: every module, the point of sale included.
  erp: { code: 'erp', modules: ALL_BUSINESS_MODULES },
  // Stores and chains (fase 3): selling, stock, cash and the books they post to.
  retail: {
    code: 'retail',
    modules: ['plataforma', 'identidad', 'configuracion', 'contabilidad', 'finanzas', 'ventas', 'inventario', 'reportes'],
  },
  trade: { code: 'trade', modules: [] },
  food: { code: 'food', modules: [] },
  factory: { code: 'factory', modules: [] },
  health: { code: 'health', modules: [] },
};

/** Every product, in catalogue order. */
export const PRODUCT_CATALOGUE: readonly ProductDefinition[] = PRODUCT_CODES.map((code) => PRODUCT_DEFINITIONS[code]);
