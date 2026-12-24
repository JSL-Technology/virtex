/**
 * Un registro de cada lista principal en una empresa QA recién creada, por la API HTTP y como su propietario:
 * una pantalla vacía no enseña sus filas, sus enlaces ni sus acciones, y es ahí donde estaban los fallos.
 */
import { randomUUID } from 'node:crypto';
import type { QaCompanySession } from './qa-company-session';

export interface DemoRecords {
  customer: string;
  supplier: string;
  product: string;
  invoice: string;
  quote: string;
  order: string;
  bill: string;
  employee: string;
}

export async function fillDemoCompany(company: QaCompanySession): Promise<DemoRecords> {
  const create = async <T extends { id: string }>(url: string, payload?: unknown): Promise<T> => {
    const response = await company.call('POST', `/api/v1${url}`, payload, { 'idempotency-key': randomUUID() });
    if (response.statusCode >= 300) throw new Error(`POST ${url} → HTTP ${response.statusCode} ${response.body.slice(0, 300)}`);
    return (response.body ? response.json<T>() : {}) as T;
  };
  const today = company.day(0);
  const inAMonth = company.day(30);

  await create('/einvoicing/regime/ranges', {
    documentType: 'B02',
    startsAt: 1,
    endsAt: 100,
    validUntil: `${new Date().getUTCFullYear() + 1}-12-31`,
  });
  await create('/inventory/categories', { name: 'QA Bebidas', code: 'QA-BEB' });
  await create('/wms/warehouses', { name: 'QA Almacén Norte', code: 'QA-N' });
  const customer = await create('/customers', { companyName: 'QA Cafetería del Parque', country: 'DO' });
  const supplier = await create('/suppliers', { name: 'QA Distribuidora del Cibao', country: 'DO' });
  const product = await create('/inventory', {
    name: 'QA Café molido 500 g',
    sku: 'QA-CAF',
    price: 350,
    cost: 210,
    stock: 40,
    kind: 'GOOD',
    taxTreatment: 'TAXED',
    taxRate: 0.18,
    unitOfMeasure: 'UND',
  });
  const line = { productId: product.id, description: 'QA Café molido 500 g', quantity: 3 };
  const invoice = await create('/invoices', {
    customerId: customer.id,
    issueDate: today,
    dueDate: inAMonth,
    lineItems: [{ ...line, unitPrice: 350, taxTreatment: 'TAXED', taxRate: 0.18 }],
  });
  const quote = await create('/sales/quotes', { customerId: customer.id, issueDate: today, expiryDate: inAMonth, lines: [{ ...line, unitPrice: 350 }] });
  const order = await create('/procurement/orders', { supplierId: supplier.id, orderDate: today, lines: [{ ...line, unitPrice: 210, taxRate: 0.18 }] });
  const accounts = (await company.query<{ id: string }>(
    `SELECT id FROM accounts WHERE organization_id = $1 AND type = 'EXPENSE' AND "isPostable" ORDER BY code LIMIT 1`,
    [company.organizationId],
  ))[0];
  const bill = await create('/accounts-payable', {
    vendorId: supplier.id,
    date: today,
    dueDate: inAMonth,
    lines: [{ product: 'QA Servicio de limpieza', quantity: 1, unitPrice: 1500, total: 1500, expenseAccountId: accounts?.id }],
  });
  const department = await create('/hcm/departments', { name: 'QA Administración', costCenter: 'QA-01' });
  const employee = await create('/hcm/employees', {
    firstName: 'QA',
    lastName: 'Empleado',
    email: `qa-empleado-${Date.now()}@example.test`,
    jobTitle: 'Auxiliar',
    departmentId: department.id,
    hireDate: '2026-01-15',
    identityDocument: 'QA1234567',
    identityDocumentType: 'PASSPORT',
  });
  return {
    customer: customer.id,
    supplier: supplier.id,
    product: product.id,
    invoice: invoice.id,
    quote: quote.id,
    order: order.id,
    bill: bill.id,
    employee: employee.id,
  };
}
