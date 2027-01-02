import assert from 'node:assert/strict';
import test from 'node:test';
import { serverCalendarLines } from './server-calendar.mjs';

const lines = (...source) => serverCalendarLines(source.join('\n'));

test('the UTC day of the current instant, cut directly', () => {
  assert.deepEqual(
    lines('const day = new Date().toISOString().slice(0, 10);'),
    [1],
  );
  assert.deepEqual(
    lines("const day = new Date(Date.now()).toISOString().split('T')[0];"),
    [1],
  );
  assert.deepEqual(lines('const year = new Date().getFullYear();'), [1]);
});

test('the UTC day as the fallback of a value that may be missing, cut after the parenthesis (F-50)', () => {
  assert.deepEqual(
    lines('date: (dto.reversalDate ?? new Date().toISOString()).slice(0, 10),'),
    [1],
  );
  assert.deepEqual(
    lines('date: (stated || new Date().toISOString()).substring(0, 7),'),
    [1],
  );
  assert.deepEqual(
    lines(
      'const now = new Date();',
      'date: (dto.date ?? now.toISOString()).slice(0, 10),',
    ),
    [2],
  );
  assert.deepEqual(lines('date: toIsoDate(dto.date ?? new Date()),'), [1]);
});

test('an instant is not a day, and the company calendar is not the server one', () => {
  assert.deepEqual(lines('const at = new Date().toISOString();'), []);
  assert.deepEqual(
    lines(
      'date: (dto.reversalDate ?? (await organizationToday(manager, organizationId))).slice(0, 10),',
    ),
    [],
  );
  assert.deepEqual(
    lines('const key = new Date().toISOString().slice(0, 13);'),
    [],
  );
});

test('a line that says why one UTC day is the point goes through; a comment is not code', () => {
  assert.deepEqual(
    lines(
      '// server-calendar-allow: one run key for every tenant at once',
      'const key = new Date().toISOString().slice(0, 10);',
    ),
    [],
  );
  assert.deepEqual(
    lines('// new Date().toISOString().slice(0, 10) is today in UTC'),
    [],
  );
});
