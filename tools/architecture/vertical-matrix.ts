/**
 * The capability matrix of `docs/arquitectura/15-productos-verticales.md`, generated from what the
 * code states: the shared capabilities and their status (`SHARED_CAPABILITIES`) and what each
 * vertical requires of them (`PRODUCT_DEFINITIONS`).
 *
 * The same statement decides at boot whether a vertical may be generally available
 * (`ProductCatalogService`), so the document cannot say a vertical is closer to ready than the
 * product believes it is (innegociable 10). The tables are not written by hand: they are placed
 * between two markers in the document.
 *
 *     npm run architecture:vertical-matrix -- --write   rewrite the tables in the document
 *     npm run architecture:vertical-matrix -- --check   fail when the document differs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERTICAL_PRODUCT_CODES, type VerticalProductCode } from '@virtex/shared/types';
import { PRODUCT_DEFINITIONS } from '../../apps/backend/api/src/app/control-plane/catalog/product-definitions';
import {
  SHARED_CAPABILITIES,
  SHARED_CAPABILITY_CODES,
  type CapabilityStatus,
  type SharedCapabilityCode,
} from '../../apps/backend/api/src/app/control-plane/catalog/shared-capabilities';

const DOCUMENT = join(__dirname, '..', '..', 'docs', 'arquitectura', '15-productos-verticales.md');
const START = '<!-- matriz-verticales:inicio -->';
const END = '<!-- matriz-verticales:fin -->';

/** How the document names each capability. */
const LABELS: Record<SharedCapabilityCode, string> = {
  'point-of-sale': 'Punto de venta',
  'cash-sessions': 'Sesiones de caja',
  'offline-sales': 'Venta sin conexión',
  'store-devices': 'Dispositivos de tienda',
  promotions: 'Promociones',
  'price-lists': 'Listas de precios',
  'electronic-invoicing': 'Facturación electrónica',
  'recurring-billing': 'Facturación recurrente',
  'customer-portal': 'Portal del cliente',
  'party-roles': 'Terceros con rol',
  'inventory-traceability': 'Lotes, series y caducidad',
  'warehouse-management': 'Almacenes y ubicaciones',
  'bills-of-materials': 'Listas de materiales',
  'production-planning': 'Planificación (MRP)',
  'quality-control': 'Control de calidad',
  scheduling: 'Agenda y reservas',
  'work-orders': 'Órdenes de trabajo',
  'operational-assets': 'Activos operativos',
  'project-costing': 'Costeo por proyecto',
  'field-mobility': 'Movilidad en campo',
  'sensitive-data-protection': 'Protección de datos sensibles',
  'delegated-access': 'Acceso delegado',
  'document-management': 'Gestión documental',
  'electronic-signature': 'Firma electrónica',
  'review-signoff': 'Revisión y aprobación',
  'obligations-calendar': 'Calendario de obligaciones',
};

/** How the document names each vertical, and its short column header. */
const VERTICALS: Record<VerticalProductCode, [string, string]> = {
  retail: ['Retail', 'Ret'],
  trade: ['Trade', 'Tra'],
  food: ['Food', 'Foo'],
  factory: ['Factory', 'Fac'],
  build: ['Build', 'Bui'],
  estate: ['Estate', 'Est'],
  stay: ['Stay', 'Sta'],
  logistics: ['Logistics', 'Log'],
  auto: ['Auto', 'Aut'],
  health: ['Health', 'Hea'],
  agro: ['Agro', 'Agr'],
  pharma: ['Pharma', 'Pha'],
  accounting: ['Accounting', 'Acc'],
};

const SYMBOL: Record<CapabilityStatus, string> = { available: '✅', partial: '◐', missing: '—' };

function capabilityMatrix(): string {
  const header = `| Capacidad | Dueño | Estado | ${VERTICAL_PRODUCT_CODES.map((code) => VERTICALS[code][1]).join(' | ')} |`;
  const rule = `|---|---|:-:|${VERTICAL_PRODUCT_CODES.map(() => ':-:').join('|')}|`;
  const rows = SHARED_CAPABILITY_CODES.map((code) => {
    const capability = SHARED_CAPABILITIES[code];
    const cells = VERTICAL_PRODUCT_CODES.map((vertical) => (PRODUCT_DEFINITIONS[vertical].requires.includes(code) ? '●' : ''));
    return `| ${LABELS[code]} | \`${capability.owner}\` | ${SYMBOL[capability.status]} | ${cells.join(' | ')} |`;
  });
  return [header, rule, ...rows].join('\n');
}

function readiness(): string {
  const header = '| Producto | Requiere | ✅ | ◐ | — | Lo que le falta para estar disponible |';
  const rule = '|---|:-:|:-:|:-:|:-:|---|';
  const rows = VERTICAL_PRODUCT_CODES.map((vertical) => {
    const requires = PRODUCT_DEFINITIONS[vertical].requires;
    const count = (status: CapabilityStatus) => requires.filter((code) => SHARED_CAPABILITIES[code].status === status).length;
    const lacking = requires.filter((code) => SHARED_CAPABILITIES[code].status !== 'available').map((code) => LABELS[code]);
    return `| ${VERTICALS[vertical][0]} | ${requires.length} | ${count('available')} | ${count('partial')} | ${count('missing')} | ${lacking.join(', ') || 'Nada'} |`;
  });
  return [header, rule, ...rows].join('\n');
}

export function verticalMatrix(): string {
  return [
    capabilityMatrix(),
    '',
    '✅ disponible · ◐ parcial · — falta · ● la requiere para estar disponible en general',
    '',
    readiness(),
  ].join('\n');
}

function main(): void {
  const mode = process.argv.includes('--write') ? 'write' : 'check';
  const document = readFileSync(DOCUMENT, 'utf8');
  const start = document.indexOf(START);
  const end = document.indexOf(END);
  if (start < 0 || end < start) {
    console.error(`✗ ${DOCUMENT} no tiene los marcadores ${START} … ${END}.`);
    process.exit(1);
  }
  const expected = `${document.slice(0, start + START.length)}\n${verticalMatrix()}\n${document.slice(end)}`;
  if (expected === document) {
    console.log('✓ La matriz de los productos verticales coincide con lo que declaran el catálogo y las capacidades.');
    return;
  }
  if (mode === 'write') {
    writeFileSync(DOCUMENT, expected);
    console.log('✓ Matriz de los productos verticales regenerada.');
    return;
  }
  console.error('✗ La matriz de 15-productos-verticales.md no coincide con PRODUCT_DEFINITIONS y SHARED_CAPABILITIES.');
  console.error('  Regenérala con: npm run architecture:vertical-matrix -- --write');
  process.exit(1);
}

main();
