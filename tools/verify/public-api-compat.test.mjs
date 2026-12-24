import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { breakingChanges } from './public-api-compat.mjs';

const contract = () => JSON.parse(readFileSync('docs/api/public-api-v1.openapi.json', 'utf8'));
const schemas = (document) => document.components.schemas;

function broken(change) {
  const after = contract();
  change(after);
  return breakingChanges(contract(), after);
}

test('the contract breaks nothing of itself', () => {
  assert.deepEqual(breakingChanges(contract(), contract()), []);
});

test('what adds without taking away is compatible', () => {
  assert.deepEqual(
    broken((document) => {
      document.paths['/api/v1/public/payments'] = { get: { operationId: 'listPayments', responses: {} } };
      const { PublicInvoice, CreatePublicInvoice, PublicProduct } = schemas(document);
      PublicInvoice.properties.reference2 = { type: 'string' };
      PublicInvoice.required.push('reference2');
      PublicInvoice.properties.status.enum.push('OVERDUE');
      CreatePublicInvoice.properties.tags = { type: 'array', items: { type: 'string' } };
      CreatePublicInvoice.properties.externalReference.maxLength = 128;
      CreatePublicInvoice.required = CreatePublicInvoice.required.filter((name) => name !== 'dueDate');
      PublicProduct.properties.sku.type = 'string';
      document.webhooks['invoice.paid'] = { post: document.webhooks['invoice.issued'].post };
      document.paths['/api/v1/public/customers'].get.parameters.push({ name: 'city', in: 'query', required: false, schema: { type: 'string' } });
    }),
    [],
  );
});

const BREAKS = {
  'an operation taken away': [(d) => delete d.paths['/api/v1/public/me'], /the operation is gone/],
  'a permission it did not ask for': [(d) => d.paths['/api/v1/public/me'].get['x-required-scopes'].push('customers:view'), /needs a permission/],
  'a parameter taken away': [(d) => d.paths['/api/v1/public/customers'].get.parameters.splice(0, 1), /parameter limit is gone/],
  'a parameter that becomes required': [(d) => (d.paths['/api/v1/public/customers'].get.parameters[0].required = true), /limit became required/],
  'a new required parameter': [(d) => d.paths['/api/v1/public/me'].get.parameters.push({ name: 'x', in: 'query', required: true, schema: { type: 'string' } }), /new parameter x is required/],
  'a lower maximum': [(d) => (d.paths['/api/v1/public/customers'].get.parameters[0].schema.maximum = 100), /maximum is stricter/],
  'a field to send taken away': [(d) => delete schemas(d).CreatePublicInvoice.properties.notes, /does not take the field notes/],
  'a field to send that becomes required': [(d) => schemas(d).CreatePublicInvoice.required.push('notes'), /field notes is required now/],
  'a shorter text to send': [(d) => (schemas(d).CreatePublicInvoice.properties.notes.maxLength = 100), /maxLength is stricter/],
  'a value to send taken away, in a line': [(d) => schemas(d).CreatePublicInvoiceLine.properties.taxTreatment.enum.pop(), /lines\[\]\.taxTreatment: does not take EXEMPT/],
  'a field to send of another type': [(d) => (schemas(d).CreatePublicInvoiceLine.properties.quantity.type = 'string'), /quantity: does not take number/],
  'an answer that changes its status': [(d) => { const { post } = d.paths['/api/v1/public/customers']; post.responses['200'] = post.responses['201']; delete post.responses['201']; }, /does not answer 201/],
  'a field of an answer taken away': [(d) => delete schemas(d).PublicInvoice.properties.fiscalNumber, /field fiscalNumber is gone/],
  'a field of an answer that may be missing': [(d) => schemas(d).PublicInvoice.required.shift(), /field id is not always there/],
  'a field of an answer that may be null': [(d) => (schemas(d).PublicInvoice.properties.total.type = ['number', 'null']), /total: may be null now/],
  'an object of an answer that may be null': [(d) => (schemas(d).PublicInvoice.properties.customer = { anyOf: [{ $ref: '#/components/schemas/PublicInvoiceCustomer' }, { type: 'null' }] }), /customer: may be null now/],
  'a change inside an object that may be null': [(d) => delete schemas(d).PublicFiscalStanding.properties.trackingId, /fiscal: the field trackingId is gone/],
  'an event that is not sent any more': [(d) => delete d.webhooks['invoice.issued'], /event invoice\.issued: is not sent any more/],
  'a field of an event taken away': [(d) => delete schemas(d).PublicCustomerPayment.properties.amount, /event customer_payment\.(received|voided)\.data: the field amount is gone/],
  'an event without its signature': [(d) => d.webhooks['customer.created'].post.parameters.pop(), /the header webhook-signature is gone/],
  'a number of an answer that becomes text': [(d) => (schemas(d).PublicProduct.properties.price.type = 'string'), /(data\[\]|200)\.price: may be string now/],
};

for (const [name, [change, message]] of Object.entries(BREAKS)) {
  test(`${name} breaks an integration`, () => {
    const found = broken(change);
    assert.ok(found.length > 0, 'nothing was reported');
    assert.ok(found.every((line) => message.test(line)), found.join('\n'));
  });
}
