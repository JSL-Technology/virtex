/**
 * Auditoría visual #33 — documentos QA-33 creados por la API HTTP real, como el propietario de QA-DOCS33,
 * para comprobar en vivo las pantallas de detalle con una persona de solo consulta.
 *   node seed-documentos-33.mjs <company.json> <salida.json>
 * Datos sintéticos, sin efectos externos. Es idempotente por nombre solo a medias: crea documentos nuevos.
 */
import fs from 'node:fs';
const [companyPath, outPath] = process.argv.slice(2);
const API = 'http://localhost:3000/api/v1';
const company = JSON.parse(fs.readFileSync(companyPath, 'utf8'));
const email = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const jar = {};
const keep = (res) => {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
};
let n = 0;
async function call(method, url, body, form) {
  const headers = {
    cookie: Object.entries(jar)
      .map(([k, v]) => `${k}=${v}`)
      .join('; '),
    'x-xsrf-token': jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'] ?? '',
    origin: 'http://localhost:4200',
  };
  if (method !== 'GET')
    headers['idempotency-key'] = `qa-33-doc-${Date.now()}-${n++}`;
  if (body && !form) headers['content-type'] = 'application/json';
  const res = await fetch(API + url, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  keep(res);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* vacío o no JSON */
  }
  return { status: res.status, json, text };
}
const out = { ids: {} };
const step = async (label, promise) => {
  const r = await promise;
  const ok = r.status < 300;
  console.log(
    `${ok ? 'ok ' : 'NO '} ${label} → HTTP ${r.status}${ok ? '' : ' ' + (r.json?.messageKey ?? r.text.slice(0, 220))}`,
  );
  return r.json;
};
const list = (j) =>
  Array.isArray(j) ? j : (j?.items ?? j?.data ?? j?.rows ?? []);
const today = new Date().toISOString().slice(0, 10);
const plus = (d) =>
  new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

const login = await call('POST', '/auth/login', {
  email,
  password: 'QaVerificador!2026',
});
console.log('Propietario inicia sesión → HTTP', login.status);

const accounts = list((await call('GET', '/chart-of-accounts')).json);
const flat = (nodes) => nodes.flatMap((a) => [a, ...flat(a.children ?? [])]);
const postable = flat(accounts).filter(
  (a) => (a.isPostable ?? !a.hasChildren) && a.isActive !== false,
);
const expense = postable.find((a) => a.type === 'EXPENSE') ?? postable[0];
const other =
  postable.find((a) => a.type === 'ASSET' && a.id !== expense?.id) ??
  postable[1];
console.log(
  'Cuentas utilizables:',
  postable.length,
  '· gasto',
  expense?.code,
  '· otra',
  other?.code,
);

const supplier = await step(
  'Proveedor',
  call('POST', '/suppliers', {
    name: 'QA-33 Distribuidora del Cibao',
    country: 'DO',
  }),
);
const product = await step(
  'Producto',
  call('POST', '/inventory', {
    name: 'QA-33 Café molido 500 g',
    sku: `QA33-CAF-${Date.now() % 100000}`,
    price: 350,
    cost: 210,
    stock: 40,
    kind: 'GOOD',
    unitOfMeasure: 'UND',
  }),
);
const north = await step(
  'Almacén',
  call('POST', '/wms/warehouses', {
    name: 'QA-33 Almacén Norte',
    code: `N${Date.now() % 10000}`,
  }),
);
const warehouses = list((await call('GET', '/wms/warehouses')).json);
const from = warehouses.find((w) => w.id !== north?.id);
const transfer = await step(
  'Traslado (borrador)',
  call('POST', '/inventory/transfers', {
    date: today,
    fromWarehouseId: from?.id,
    toWarehouseId: north?.id,
    notes: 'QA-33',
    lines: [{ productId: product?.id, quantity: 2 }],
  }),
);
const requisition = await step(
  'Solicitud de compra',
  call('POST', '/procurement/requisitions', {
    requiredDate: plus(10),
    notes: 'QA-33',
    lines: [
      {
        productId: product?.id,
        description: 'QA-33 Café molido 500 g',
        quantity: 5,
        estimatedUnitPrice: 210,
      },
    ],
  }),
);
await step(
  '  enviada a aprobación',
  call('POST', `/procurement/requisitions/${requisition?.id}/submit`),
);
const order = await step(
  'Orden de compra',
  call('POST', '/procurement/orders', {
    supplierId: supplier?.id,
    orderDate: today,
    lines: [
      {
        productId: product?.id,
        description: 'QA-33 Café molido 500 g',
        quantity: 5,
        unitPrice: 210,
        taxRate: 0.18,
      },
    ],
  }),
);
await step(
  '  enviada a aprobación',
  call('POST', `/procurement/orders/${order?.id}/submit`),
);
const customers = list((await call('GET', '/customers')).json);
const quote = await step(
  'Cotización',
  call('POST', '/sales/quotes', {
    customerId: customers[0]?.id,
    issueDate: today,
    expiryDate: plus(30),
    lines: [
      {
        productId: product?.id,
        description: 'QA-33 Café molido 500 g',
        quantity: 3,
        unitPrice: 350,
      },
    ],
  }),
);
const departments = list((await call('GET', '/hcm/departments')).json);
const employee = await step(
  'Empleado',
  call('POST', '/hcm/employees', {
    firstName: 'QA',
    lastName: 'Empleado33',
    email: `qa-empleado33-${Date.now()}@example.test`,
    jobTitle: 'Auxiliar QA',
    departmentId: departments[0]?.id,
    hireDate: '2026-01-15',
    initialCompensation: { baseSalary: 32000, effectiveFrom: '2026-01-15' },
  }),
);
const run = await step(
  'Nómina',
  call('POST', '/payroll/runs', {
    name: 'QA-33 Nómina diciembre',
    periodYear: 2026,
    periodMonth: 12,
  }),
);
await step('  calculada', call('POST', `/payroll/runs/${run?.id}/calculate`));
const budget = await step(
  'Presupuesto',
  call('POST', '/budgets', {
    name: 'QA-33 Presupuesto diciembre',
    period: '2026-12',
    lines: [{ accountId: expense?.id, amount: 50000 }],
  }),
);
const bill = await step(
  'Factura de proveedor',
  call('POST', '/accounts-payable', {
    vendorId: supplier?.id,
    date: today,
    dueDate: plus(30),
    lines: [
      {
        product: 'QA-33 Servicio de limpieza',
        quantity: 1,
        unitPrice: 1500,
        total: 1500,
        expenseAccountId: expense?.id,
      },
    ],
  }),
);
const priceList = await step(
  'Lista de precios',
  call('POST', '/price-lists', {
    name: 'QA-33 Mayoristas',
    currency: 'DOP',
    validFrom: today,
    validTo: plus(180),
    items: [{ productId: product?.id, price: 330 }],
  }),
);
const template = await step(
  'Plantilla de asiento',
  call('POST', '/journal-entry-templates', {
    name: 'QA-33 Alquiler',
    description: 'QA-33 Alquiler mensual',
    lines: [
      { accountId: expense?.id, type: 'DEBIT', percentage: 100 },
      { accountId: other?.id, type: 'CREDIT', percentage: 100 },
    ],
  }),
);
const banks = list((await call('GET', '/treasury/bank-accounts')).json);
const form = new FormData();
form.append('bankAccountId', banks[0]?.id ?? '');
form.append('startDate', plus(-20));
form.append('endDate', today);
form.append('startingBalance', '0');
form.append('endingBalance', '850');
form.append('dateColumn', 'Fecha');
form.append('descriptionColumn', 'Descripcion');
form.append('amountColumn', 'Monto');
form.append('dateFormat', 'yyyy-MM-dd');
form.append(
  'file',
  new Blob(
    [
      `Fecha,Descripcion,Monto\n${plus(-10)},QA-33 Deposito,1000.00\n${plus(-5)},QA-33 Comision bancaria,-150.00\n`,
    ],
    { type: 'text/csv' },
  ),
  'qa-33-estado.csv',
);
const statement = await step(
  'Estado de cuenta bancario',
  call('POST', '/reconciliation/statements', null, form),
);

out.ids = {
  supplier: supplier?.id,
  product: product?.id,
  transfer: transfer?.id,
  requisition: requisition?.id,
  order: order?.id,
  quote: quote?.id,
  employee: employee?.id,
  run: run?.id,
  budget: budget?.id,
  bill: bill?.id,
  priceList: priceList?.id,
  template: template?.id,
  bankAccount: banks[0]?.id,
  statement: statement?.id ?? statement?.statement?.id,
  customer: customers[0]?.id,
};
const invoices = list((await call('GET', '/invoices')).json);
out.ids.invoice = invoices[0]?.id;
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log(
  'ids guardados:',
  Object.entries(out.ids).filter(([, v]) => v).length,
  'de',
  Object.keys(out.ids).length,
);
