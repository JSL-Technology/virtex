/**
 * Un registro de cada lista en una empresa QA recién creada, por la API HTTP y como su propietario: una
 * pantalla vacía no enseña sus filas, sus enlaces ni sus acciones, y es ahí donde estaban los fallos.
 *
 * Lo que se devuelve es el registro con el que se abre cada ficha (`screens-in-browser.ts`). Los importes y las
 * cantidades no significan nada: son los mínimos con los que la API acepta cada documento.
 */
import { randomUUID } from 'node:crypto';
import { QA_OWNER_PASSWORD, type QaCompanySession } from './qa-company-session';

export interface DemoRecords {
  customer: string;
  supplier: string;
  product: string;
  lot: string;
  adjustment: string;
  transfer: string;
  priceList: string;
  invoice: string;
  draftInvoice: string;
  quote: string;
  requisition: string;
  rfq: string;
  agreement: string;
  order: string;
  draftOrder: string;
  receipt: string;
  bill: string;
  draftBill: string;
  supplierPayment: string;
  debitNote: string;
  bank: string;
  bankAccount: string;
  employee: string;
  payrollRun: string;
  approvalPolicy: string;
  workflow: string;
  workflowRun: string;
  datasheet: string;
  account: string;
  journal: string;
  ledger: string;
  journalEntry: string;
  recurringEntry: string;
  entryTemplate: string;
  budget: string;
  asset: string;
  assetCategory: string;
  /** Una clase llevada a valor razonable, con un activo: es la única que se puede revaluar. */
  revaluedCategory: string;
  depreciationRun: string;
}

export async function fillDemoCompany(company: QaCompanySession): Promise<DemoRecords> {
  const post = async (url: string, payload?: unknown): Promise<Record<string, unknown> & { id: string }> => {
    const response = await company.call('POST', `/api/v1${url}`, payload, { 'idempotency-key': randomUUID() });
    if (response.statusCode >= 300) throw new Error(`POST ${url} → HTTP ${response.statusCode} ${response.body.slice(0, 400)}`);
    return response.body ? response.json() : { id: '' };
  };
  /** Un registro que ya trae la empresa —su plan de cuentas, sus diarios— o que otro dejó. */
  const one = async (sql: string): Promise<string> => {
    const [row] = await company.query<{ id: string }>(sql, [company.organizationId]);
    if (!row) throw new Error(`La empresa de muestra no tiene lo que esta consulta busca: ${sql}`);
    return row.id;
  };
  const accountOf = (type: string, extra = '') =>
    one(`SELECT id FROM accounts WHERE organization_id = $1 AND type = '${type}' AND "isPostable" ${extra} ORDER BY code LIMIT 1`);
  const today = company.day(0);
  const inAMonth = company.day(30);
  const period = today.slice(0, 7);

  // ── Maestros ────────────────────────────────────────────────────────────────────────────────
  await post('/einvoicing/regime/ranges', { documentType: 'B02', startsAt: 1, endsAt: 100, validUntil: `${Number(today.slice(0, 4)) + 1}-12-31` });
  await post('/inventory/categories', { name: 'QA Bebidas', code: 'QA-BEB' });
  const north = await post('/wms/warehouses', { name: 'QA Almacén Norte', code: 'QA-N' });
  const main = await one(`SELECT id FROM warehouses WHERE organization_id = $1 ORDER BY created_at LIMIT 1`);
  const customer = await post('/customers', { companyName: 'QA Cafetería del Parque', country: 'DO' });
  const supplier = await post('/suppliers', { name: 'QA Distribuidora del Cibao', country: 'DO' });
  const goods = { kind: 'GOOD', taxTreatment: 'TAXED', taxRate: 0.18, unitOfMeasure: 'UND' };
  const product = await post('/inventory', { ...goods, name: 'QA Café molido 500 g', sku: 'QA-CAF', price: 350, cost: 210, stock: 40 });
  const tracked = await post('/inventory', { ...goods, name: 'QA Leche entera 1 L', sku: 'QA-LEC', price: 85, cost: 60, trackingMethod: 'LOT' });
  const line = { productId: product.id, description: 'QA Café molido 500 g', quantity: 3 };
  const priceList = await post('/price-lists', { name: 'QA Mayoristas', currency: 'DOP', validFrom: today, validTo: company.day(365), items: [{ productId: product.id, price: 320 }] });
  const bank = await post('/treasury/banks', { name: 'QA Banco del Norte', countryCode: 'DO' });

  // ── Inventario ──────────────────────────────────────────────────────────────────────────────
  const counted = await post('/inventory/adjustments', {
    date: today,
    warehouseId: main,
    reason: 'QA Conteo inicial',
    lines: [{ productId: tracked.id, quantityChange: 24, unitCost: 60, lotCode: 'QA-L01', lotExpiryDate: company.day(90) }],
  });
  await post(`/inventory/adjustments/${counted.id}/post`, {});
  const adjustment = await post('/inventory/adjustments', { date: today, warehouseId: main, reason: 'QA Conteo mensual', lines: [{ productId: product.id, countedQuantity: 38 }] });
  const transfer = await post('/inventory/transfers', { date: today, fromWarehouseId: main, toWarehouseId: north.id, lines: [{ productId: product.id, quantity: 5 }] });

  // ── Ventas ──────────────────────────────────────────────────────────────────────────────────
  const sale = { customerId: customer.id, issueDate: today, dueDate: inAMonth, lineItems: [{ ...line, unitPrice: 350, taxTreatment: 'TAXED', taxRate: 0.18 }] };
  const invoice = await post('/invoices', sale);
  const draftInvoice = await post('/invoices', { ...sale, issue: false });
  const quote = await post('/sales/quotes', { customerId: customer.id, issueDate: today, expiryDate: inAMonth, lines: [{ ...line, unitPrice: 350 }] });

  // ── Compras ─────────────────────────────────────────────────────────────────────────────────
  const requisition = await post('/procurement/requisitions', { requiredDate: inAMonth, lines: [{ ...line, estimatedUnitPrice: 210 }] });
  const purchase = { supplierId: supplier.id, orderDate: today, lines: [{ ...line, unitPrice: 210, taxRate: 0.18 }] };
  const draftOrder = await post('/procurement/orders', purchase);
  const order = await post('/procurement/orders', purchase);
  await post(`/procurement/orders/${order.id}/submit`);
  await post(`/procurement/orders/${order.id}/approve`);
  await post(`/procurement/orders/${order.id}/send`);
  await post('/procurement/receipts', { orderId: order.id });
  const receipt = await one(`SELECT id FROM purchase_order_receipts WHERE organization_id = $1 LIMIT 1`);
  const rfq = await post('/procurement/rfqs', { title: 'QA Café para el trimestre', responseDueDate: inAMonth, supplierIds: [supplier.id], lines: [line] });
  await post(`/procurement/rfqs/${rfq.id}/send`);
  const [asked] = rfq['lines'] as { id: string }[];
  await post(`/procurement/rfqs/${rfq.id}/quotes`, { supplierId: supplier.id, validUntil: inAMonth, leadTimeDays: 3, lines: [{ rfqLineId: asked.id, unitPrice: 205, taxRate: 0.18 }] });
  const agreement = await post('/procurement/agreements', { title: 'QA Café del año', supplierId: supplier.id, validFrom: today, validTo: inAMonth, maxAmount: 50000, lines: [{ description: line.description, unitPrice: 205, taxRate: 0.18, maxQuantity: 100 }] });
  await post(`/procurement/agreements/${agreement.id}/activate`);
  // La primera que la propia pantalla ofrece para una compra, no la primera del plan: esa es el costo de ventas.
  const offered = await company.call('GET', '/api/v1/chart-of-accounts/choices?purpose=purchase&types=EXPENSE&limit=1');
  const expense = (offered.json() as { rows: { id: string }[] }).rows[0].id;
  const serviceFor = (total: number) => ({ vendorId: supplier.id, date: today, dueDate: inAMonth, lines: [{ product: 'QA Servicio de limpieza', quantity: 1, unitPrice: total, total, expenseAccountId: expense }] });
  const draftBill = await post('/accounts-payable', serviceFor(2300));
  const bill = await post('/accounts-payable', serviceFor(1500));
  await post(`/accounts-payable/${bill.id}/submit-for-approval`);
  const debitNote = await post('/vendor-debit-notes', { vendorBillId: bill.id, reason: 'QA Servicio incompleto', amount: 200, expenseAccountId: expense, date: today });
  const bankAccount = await one(`SELECT id FROM bank_accounts WHERE organization_id = $1 LIMIT 1`);
  await post('/auth/step-up', { scope: 'move_funds', password: QA_OWNER_PASSWORD });
  await post('/accounts-payable/payments', { paymentDate: today, bankAccountId: bankAccount, reference: 'QA-TR-1', lines: [{ vendorBillId: bill.id, amount: 500 }] });
  const supplierPayment = await one(`SELECT id FROM payment_batches WHERE organization_id = $1 LIMIT 1`);

  // ── Personas ────────────────────────────────────────────────────────────────────────────────
  const department = await post('/hcm/departments', { name: 'QA Administración', costCenter: 'QA-01' });
  const employee = await post('/hcm/employees', {
    firstName: 'QA',
    lastName: 'Empleado',
    email: `qa-empleado-${Date.now()}@example.test`,
    jobTitle: 'Auxiliar',
    departmentId: department.id,
    hireDate: '2026-01-15',
    identityDocument: 'QA1234567',
    identityDocumentType: 'PASSPORT',
  });
  const payrollRun = await post('/payroll/runs', { periodYear: Number(today.slice(0, 4)), periodMonth: Number(today.slice(5, 7)) });

  // ── Contabilidad ────────────────────────────────────────────────────────────────────────────
  const journal = await one(`SELECT id FROM journals WHERE organization_id = $1 ORDER BY code LIMIT 1`);
  const cash = await accountOf('ASSET', `AND id IN (SELECT gl_account_id FROM bank_accounts WHERE organization_id = $1)`);
  const entry = { journalId: journal, description: 'QA Alquiler', lines: [{ accountId: expense, debit: 900, credit: 0 }, { accountId: cash, debit: 0, credit: 900 }] };
  const journalEntry = await post('/journal-entries', { ...entry, date: today });
  const recurringEntry = await post('/recurring-journal-entries', { ...entry, frequency: 'MONTHLY', startDate: inAMonth });
  const entryTemplate = await post('/journal-entry-templates', {
    name: 'QA Reparto',
    description: 'QA Reparto de un gasto',
    lines: [{ accountId: expense, type: 'DEBIT', percentage: 100 }, { accountId: cash, type: 'CREDIT', percentage: 100 }],
  });
  const budget = await post('/budgets', { name: 'QA Presupuesto', period, lines: [{ accountId: expense, amount: 5000 }] });
  const assetCategory = await one(`SELECT id FROM fixed_asset_categories WHERE organization_id = $1 ORDER BY name LIMIT 1`);
  // Se deprecia un mes ya cerrado por el calendario.
  const lastMonth = company.day(-Number(today.slice(8))).slice(0, 7);
  const byCode = (code: string) => one(`SELECT id FROM accounts WHERE organization_id = $1 AND code = '${code}'`);
  const revaluedCategory = await post('/fixed-assets/categories', {
    code: 'QA-INM',
    name: 'QA Inmuebles',
    measurementModel: 'REVALUATION',
    revaluationSurplusAccountId: await byCode('3250'),
  });
  const assetAt = async (name: string, cost: number, categoryId?: string) =>
    post('/fixed-assets', {
      name,
      acquisitionDate: `${lastMonth}-01`,
      inServiceDate: `${lastMonth}-01`,
      cost,
      usefulLifeMonths: 60,
      assetAccountId: await byCode('1210'),
      accumulatedDepreciationAccountId: await byCode('1220'),
      depreciationExpenseAccountId: await byCode('5500'),
      capitalization: { method: 'POSTED', offsetAccountId: cash, date: `${lastMonth}-01` },
      ...(categoryId ? { categoryId } : {}),
    });
  const asset = await assetAt('QA Cafetera', 60000);
  await assetAt('QA Local', 900000, revaluedCategory.id);
  await post('/fixed-assets/depreciation-runs', { period: lastMonth });
  const depreciationRun = await one(`SELECT id FROM fixed_asset_depreciation_runs WHERE organization_id = $1 LIMIT 1`);

  // ── Procesos y análisis ─────────────────────────────────────────────────────────────────────
  const role = await one(`SELECT id FROM roles WHERE organization_id = $1 ORDER BY created_at LIMIT 1`);
  const approvalPolicy = await post('/workflows/policies', { name: 'QA Facturas grandes', documentType: 'VENDOR_BILL', steps: [{ order: 1, minAmount: 50000, roleId: role }] });
  const workflow = await post('/workflow-engine/definitions', {
    name: 'QA Proceso',
    trigger: { mode: 'manual' },
    graph: {
      nodes: [{ id: 's', type: 'start' }, { id: 'e', type: 'end', name: 'Hecho' }],
      edges: [{ id: '1', from: 's', to: 'e' }],
    },
  });
  await post(`/workflow-engine/definitions/${workflow.id}/publish`, { acknowledgeWarnings: true });
  const workflowRun = await post(`/workflow-engine/definitions/${workflow.id}/start`, {});
  const datasheet = await post('/datasheets', { name: 'QA Hoja', sheets: [{ name: 'Hoja 1', index: 0, cells: { A1: { v: 'QA Ventas' }, B1: { v: '=VENTA_ANIO()' } } }] });

  return {
    customer: customer.id,
    supplier: supplier.id,
    product: product.id,
    lot: await one(`SELECT id FROM stock_lots WHERE organization_id = $1 LIMIT 1`),
    adjustment: adjustment.id,
    transfer: transfer.id,
    priceList: priceList.id,
    invoice: invoice.id,
    draftInvoice: draftInvoice.id,
    quote: quote.id,
    requisition: requisition.id,
    rfq: rfq.id,
    agreement: agreement.id,
    order: order.id,
    draftOrder: draftOrder.id,
    receipt,
    bill: bill.id,
    draftBill: draftBill.id,
    supplierPayment,
    debitNote: debitNote.id,
    bank: bank.id,
    bankAccount,
    employee: employee.id,
    payrollRun: payrollRun.id,
    approvalPolicy: approvalPolicy.id,
    workflow: workflow.id,
    workflowRun: workflowRun.id,
    datasheet: datasheet.id,
    account: expense,
    journal,
    ledger: await one(`SELECT id FROM ledgers WHERE organization_id = $1 LIMIT 1`),
    journalEntry: journalEntry.id,
    recurringEntry: recurringEntry.id,
    entryTemplate: entryTemplate.id,
    budget: budget.id,
    asset: asset.id,
    assetCategory,
    revaluedCategory: revaluedCategory.id,
    depreciationRun,
  };
}
