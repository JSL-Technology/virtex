import assert from 'node:assert/strict';
import test from 'node:test';
import { bareOrsIn, hasBareOr } from './where-precedence.mjs';

test('an OR at the top level is bare; inside parentheses, quotes or CASE it is not', () => {
  assert.equal(hasBareOr('a.x IS NULL OR a.x > :now'), true);
  assert.equal(hasBareOr('(a.x IS NULL OR a.x > :now)'), false);
  assert.equal(hasBareOr('(a.x IS NULL) OR (a.x > :now)'), true);
  assert.equal(hasBareOr("a.name = 'this OR that'"), false);
  assert.equal(hasBareOr('CASE WHEN a OR b THEN 1 ELSE 0 END = 1'), false);
  assert.equal(hasBareOr('a.order = 1 AND a.organization = 2'), false);
  assert.equal(hasBareOr('EXISTS (SELECT 1 FROM t WHERE t.a = 1 OR t.b = 2)'), false);
});

test('reads strings, templates and conditional arguments of the query-builder methods', () => {
  const source = [
    "qb.where('a = 1');",
    "qb.andWhere('b = 1 or c = 1');",
    'qb.andWhere(`b = ${x} OR c = 1`);',
    "qb.andWhere(flag ? 'a = 1' : 'b = 1 OR c = 1');",
    "qb.select('a OR b');",
  ].join('\n');
  assert.deepEqual(bareOrsIn(source).map((hit) => hit.line), [2, 3, 4]);
});
