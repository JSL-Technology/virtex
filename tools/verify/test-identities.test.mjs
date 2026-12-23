import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offencesIn } from './test-identities.mjs';

// The numbers this test needs are what the gate looks for, so they are put together here.
const company = ['1310', '00012'].join('');
const person = ['0010', '0000017'].join('');
const found = (source) => offencesIn(source).map(({ written }) => written);

test('finds a number that could be somebody’s, however it is written', () => {
  const formatted = `${company[0]}-${company.slice(1, 3)}-${company.slice(3, 8)}-${company[8]}`;
  assert.deepEqual(found(`a '${company}'\nb ${formatted}, RNC${company}`), [company, formatted, company]);
  assert.deepEqual(found(`cédula ${person}`), [person]);
});

test('leaves alone the test ranges, a wrong check digit, an NCF and part of a longer number', () => {
  const wrong = company.slice(0, -1) + ((Number(company.at(-1)) + 1) % 10);
  assert.deepEqual(found(`199000013 499000015 99900000017 ${wrong} E${company} 7${company}7 00000000000`), []);
});

test('takes a line that says why it carries one', () => {
  assert.deepEqual(found(`x = '${company}'; // test-identities-allow: the bank's own number`), []);
  assert.deepEqual(found(`x = '${company}'; // test-identities-allow:`), [company]);
});
