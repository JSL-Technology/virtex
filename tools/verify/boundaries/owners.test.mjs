// De quién es cada tabla, y en qué no coinciden el catálogo y la base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogProblems, ownershipProblems, shortName, tableOwners } from './owners.mjs';
import { entity, factsOf } from './test-support.mjs';

const PRODUCTS = {
  'a/product.entity.ts': entity('Product', 'products'),
  'b/catalog-product.entity.ts': entity('CatalogProduct', 'products', 'control_plane'),
};

test('la dueña es la carpeta que declara la tabla, con su esquema, o la que dice la lista', (t) => {
  const owners = tableOwners(factsOf(t, PRODUCTS), { 'public.legacy': 'c' });
  assert.deepEqual([...owners], [
    ['public.legacy', { folder: 'c', file: null }],
    ['public.products', { folder: 'a', file: 'a/product.entity.ts' }],
    ['control_plane.products', { folder: 'b', file: 'b/catalog-product.entity.ts' }],
  ]);
  assert.deepEqual(['public.products', 'control_plane.products'].map(shortName), ['products', 'control_plane.products']);
});

test('una tabla tiene una sola dueña: ni dos carpetas ni una entrada de la lista que ya tiene entidad', (t) => {
  assert.deepEqual(ownershipProblems(factsOf(t, PRODUCTS), {}), []);
  const shared = factsOf(t, { ...PRODUCTS, 'a/copy.entity.ts': entity('Copy', 'products'), 'c/other.entity.ts': entity('Other', 'products') });
  assert.deepEqual(ownershipProblems(shared, {}), ['products la declaran dos carpetas: a/copy.entity.ts y a/product.entity.ts y c/other.entity.ts']);
  // Dos entidades de la misma carpeta sobre una tabla no la reparten.
  assert.deepEqual(ownershipProblems(factsOf(t, { ...PRODUCTS, 'a/copy.entity.ts': entity('Copy', 'products') }), {}), []);
  assert.deepEqual(ownershipProblems(factsOf(t, PRODUCTS), { 'public.products': 'a' }), ['products ya la declara a/product.entity.ts: quítala de TABLES_WITHOUT_ENTITY']);
});

test('el catálogo y la base coinciden, o se dice en qué no', (t) => {
  const { tables } = factsOf(t, PRODUCTS);
  const listed = [
    { owner: 'c', reason: 'x', tables: ['legacy'] },
    { owner: 'c', reason: 'x', tables: ['vectors'], requires: 'vector' },
  ];
  const catalog = { tables, listed, withoutTable: {} };
  const relations = ['control_plane.products', 'public.legacy', 'public.products'];
  assert.deepEqual(catalogProblems(catalog, { relations, extensions: [] }), [], 'sin la extensión, su tabla no se espera');
  assert.deepEqual(catalogProblems(catalog, { relations: [...relations, 'public.vectors'], extensions: ['vector'] }), []);
  assert.deepEqual(catalogProblems(catalog, { relations, extensions: ['vector'] }), ['vectors está en TABLES_WITHOUT_ENTITY y ya no existe']);
  assert.deepEqual(catalogProblems(catalog, { relations: ['control_plane.products', 'public.stray'], extensions: [] }), [
    'stray no tiene dueña: declárala con una entidad o añádela a TABLES_WITHOUT_ENTITY',
    'legacy está en TABLES_WITHOUT_ENTITY y ya no existe',
    'products, de a/product.entity.ts, no la crea ninguna migración',
  ]);
});

test('una entidad sin tabla se anota, y la nota caduca', (t) => {
  const { tables } = factsOf(t, PRODUCTS);
  const problems = (withoutTable, relations) => catalogProblems({ tables, listed: [], withoutTable }, { relations, extensions: [] });
  assert.deepEqual(problems({ products: 'pendiente' }, ['control_plane.products']), []);
  assert.deepEqual(problems({ products: 'pendiente', gone: 'x' }, ['control_plane.products', 'public.products']), [
    'products sobra en ENTITIES_WITHOUT_TABLE: ya existe',
    'gone sobra en ENTITIES_WITHOUT_TABLE: ninguna entidad la declara',
  ]);
});
