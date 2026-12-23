/**
 * Executable proof of the public API (audit 2026-12-18, R-16; ADR-0017), as an integrator meets it:
 * over HTTP, with an API key and nothing else, against the published contract.
 *
 * Every answer — the refusals too — is checked against `docs/api/public-api-v1.openapi.json`: the
 * status has to be one the operation declares, in the media type it declares, and the body has to
 * satisfy its schema. A contract nobody holds the running application to is a description of what
 * somebody meant.
 *
 * Runs in CI, and again as `virtex_app`, so that every read and write meets row-level security.
 */
import 'reflect-metadata';

// The probe signs with a certificate it makes on the spot; see `CertificateVaultService.testCertificatesAllowed`.
process.env['SIGNING_ALLOW_TEST_CERTIFICATES'] = 'true';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020, { ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { DataSource } from 'typeorm';
import { PUBLIC_API_SCOPES } from '../../apps/backend/api/src/app/shared/permissions/public-api-scopes';
import { FiscalRegimeSettingsService } from '../../apps/backend/api/src/app/einvoicing/services/fiscal-regime-settings.service';
import { SigningCertificateService } from '../../apps/backend/api/src/app/einvoicing/services/signing-certificate.service';
import { PublicApiContract } from '../../apps/backend/api/src/app/integrations/public-api/openapi.controller';
import { OrganizationsService } from '../../apps/backend/api/src/app/organizations/organizations.service';
import { runAsTenantJob } from '../../apps/backend/api/src/app/shared/tenancy/tenant-job';
import { WebhookDispatcher } from '../../apps/backend/api/src/app/integrations/webhooks/webhook-dispatcher.service';
import { WebhookTransport } from '../../apps/backend/api/src/app/integrations/webhooks/webhook-transport';
import { makeTestCertificate } from './support/test-certificate';
import { ReceivedMessage, WebhookReceiver } from './support/webhook-receiver';
import { QA_OWNER_PASSWORD, bootApplication, qaCompanySession } from './support/qa-company-session';

const failures: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail && !ok ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
}

type Json = Record<string, unknown>;
interface Operation {
  responses: Record<string, { content?: Record<string, unknown> }>;
}
interface Contract {
  paths: Record<string, Record<string, Operation>>;
  webhooks: Record<string, unknown>;
  components: Json;
}
interface Answer<T> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | number | undefined>;
}
interface Problem {
  code: string;
  detail: string;
  requestId: string;
  errors?: Array<{ field: string; detail: string }>;
}
interface Page<T> {
  data: T[];
  nextCursor: string | null;
}
interface InvoiceView {
  id: string;
  status: string;
  number: string;
  fiscalNumber: string | null;
  fiscal: { status: string } | null;
  total: number;
  tax: number;
  externalReference: string | null;
  lines: Array<{ description: string; quantity: number; taxAmount: number }>;
}

const contract: Contract = JSON.parse(readFileSync('docs/api/public-api-v1.openapi.json', 'utf8'));
const ajv = addFormats(new Ajv2020({ strict: false, allErrors: true }));
ajv.addSchema({ $id: 'contract', ...contract } as Json);
const validators = new Map<string, ValidateFunction>();

/** What is wrong with an answer by the contract; null when it keeps it. */
function brokenPromise(method: string, url: string, status: number, mediaType: string, body: unknown): string | null {
  const path = url.split('?')[0];
  const template = Object.keys(contract.paths).find((candidate) => new RegExp(`^${candidate.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path));
  const operation = template && contract.paths[template][method.toLowerCase()];
  if (!template || !operation) return 'the contract has no such operation';
  const declared = operation.responses[status];
  if (!declared) return `${status} is not declared`;
  if (!declared.content?.[mediaType]) return `${status} is not declared as ${mediaType}`;
  const pointer = ['paths', template, method.toLowerCase(), 'responses', String(status), 'content', mediaType, 'schema']
    .map((step) => encodeURIComponent(step.replace(/~/g, '~0').replace(/\//g, '~1')))
    .join('/');
  const validate = validators.get(pointer) ?? ajv.compile({ $ref: `contract#/${pointer}` });
  validators.set(pointer, validate);
  return validate(body) ? null : ajv.errorsText(validate.errors);
}

/** What is wrong with a message by the contract; null when it is as described. */
function brokenMessage(message: ReceivedMessage): string | null {
  if (!contract.webhooks[message.type]) return `the contract has no event ${message.type}`;
  const pointer = ['webhooks', message.type, 'post', 'requestBody', 'content', 'application~1json', 'schema'].map(encodeURIComponent).join('/');
  const validate = validators.get(pointer) ?? ajv.compile({ $ref: `contract#/${pointer}` });
  validators.set(pointer, validate);
  return validate(message) ? null : ajv.errorsText(validate.errors);
}

async function main(): Promise<void> {
  const receiver = new WebhookReceiver();
  await receiver.listen();
  const app = await bootApplication([{ provide: WebhookTransport, useValue: receiver.transport }]);
  app.get(PublicApiContract, { strict: false }).serve(app);
  const ds = app.get(DataSource);
  const server = app.getHttpAdapter().getInstance();
  const company = await qaCompanySession(app, 'PublicApi');
  check('una empresa recién creada entra en la aplicación', company.signedIn);
  const { organizationId } = company;

  /** One request of an integrator: a key and nothing else. Its answer is held to the contract. */
  async function call<T = Json>(
    key: string,
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Answer<T>> {
    const url = `/api/v1/public${path}`;
    const response = await server.inject({
      method,
      url,
      payload: body as never,
      headers: { authorization: `Bearer ${key}`, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}), ...headers },
    });
    const parsed = JSON.parse(response.body || 'null');
    const broken = brokenPromise(method, url, response.statusCode, String(response.headers['content-type']).split(';')[0], parsed);
    if (broken) check(`${method} ${path} cumple el contrato`, false, `${response.statusCode} ${broken} · ${response.body.slice(0, 300)}`);
    return { status: response.statusCode, body: parsed as T, headers: response.headers };
  }

  // ── The contract itself ──────────────────────────────────────────────────────
  const served = await server.inject({ method: 'GET', url: '/api/v1/public/openapi.json' });
  check('el contrato se publica sin credenciales y es el del repositorio', served.statusCode === 200 && JSON.stringify(JSON.parse(served.body)) === JSON.stringify(contract), String(served.statusCode));

  // ── Issuing a key, as a person does ──────────────────────────────────────────
  const request = { name: 'Tienda en línea', scopes: [...PUBLIC_API_SCOPES], expiresInDays: 90 };
  const unproven = await company.call('POST', '/api/v1/integrations/api-keys', request);
  check('emitir una clave exige verificar la identidad', unproven.statusCode === 401, String(unproven.statusCode));
  const issueKey = async (over: Json = {}) => {
    await company.call('POST', '/api/v1/auth/step-up', { scope: 'manage_integrations', password: QA_OWNER_PASSWORD });
    const issued = await company.call('POST', '/api/v1/integrations/api-keys', { ...request, ...over });
    if (issued.statusCode !== 201) check('se emite la clave', false, `${issued.statusCode} ${issued.body.slice(0, 300)}`);
    return { ...issued.json<{ token: string; key: { id: string } }>(), noStore: issued.headers['cache-control'] === 'no-store' };
  };
  const issued = await issueKey();
  const key = issued.token;
  check('la clave se entrega una vez, en una respuesta que nadie guarda en caché', /^vtxk_[0-9A-Za-z]{71}$/.test(key) && issued.noStore);
  const listed = await company.call('GET', '/api/v1/integrations/api-keys');
  check('y ninguna lista la vuelve a mostrar', listed.statusCode === 200 && !listed.body.includes(key.slice(5, 40)));

  const me = await call<{ company: { id: string; currency: string }; apiKey: { scopes: string[] } }>(key, 'GET', '/me');
  check('la clave dice de quién es y qué puede', me.body.company.id === organizationId && me.body.company.currency === 'DOP' && me.body.apiKey.scopes.length === PUBLIC_API_SCOPES.length, JSON.stringify(me.body));

  // ── A key opens the public API and nothing else; a session, the opposite ──────
  const internal = await server.inject({ method: 'GET', url: '/api/v1/customers', headers: { authorization: `Bearer ${key}` } });
  check('la clave no abre las rutas de las pantallas', internal.statusCode === 403 && JSON.parse(internal.body).messageKey === 'integrations.route_not_public', `${internal.statusCode} ${internal.body.slice(0, 200)}`);
  const session = await company.call('GET', '/api/v1/public/me');
  check('una sesión no abre la API pública', session.statusCode === 401 && String(session.headers['content-type']).startsWith('application/problem+json'), String(session.statusCode));
  const none = await call<Problem>('vtxk_x', 'GET', '/me');
  check('sin una clave que funcione responde 401 y dice cómo autenticarse', none.status === 401 && String(none.headers['www-authenticate']).startsWith('Bearer'));
  const elsewhere = await call<Problem>(key, 'GET', '/me', { headers: { 'x-virtex-organization': randomUUID() } });
  check('la clave no puede nombrar otra empresa', elsewhere.status === 403, String(elsewhere.status));

  // ── A webhook, before anything happens ───────────────────────────────────────
  const eventTypes = Object.keys(contract.webhooks).filter((type) => type !== 'webhook.test');
  const endpointRequest = { name: 'Tienda en línea', url: `https://1.1.1.1${receiver.path}?canal=virtex`, events: eventTypes };
  const proveIdentity = (scope = 'manage_integrations') => company.call('POST', '/api/v1/auth/step-up', { scope, password: QA_OWNER_PASSWORD });
  const asOnce = () => ({ 'idempotency-key': randomUUID() });
  await proveIdentity();
  const inward = await company.call('POST', '/api/v1/integrations/webhooks', { ...endpointRequest, url: 'https://[::ffff:169.254.169.254]/latest/meta-data' });
  check('un webhook no puede apuntar a la red interna, se escriba como se escriba', inward.statusCode === 400 && inward.json<{ messageKey: string }>().messageKey === 'integrations.webhook_url.private_address', `${inward.statusCode} ${inward.body.slice(0, 200)}`);
  await proveIdentity();
  const added = await company.call('POST', '/api/v1/integrations/webhooks', endpointRequest);
  check('se crea un webhook, y su secreto se entrega una vez', added.statusCode === 201 && added.headers['cache-control'] === 'no-store', `${added.statusCode} ${added.body.slice(0, 300)}`);
  const { endpoint, secret } = added.json<{ endpoint: { id: string }; secret: string }>();
  receiver.secrets = [secret];
  const webhook = `/api/v1/integrations/webhooks/${endpoint.id}`;
  /** Everything that is due, sent now instead of within five seconds. */
  const deliver = async () => {
    // The application's own scheduler may have taken some a moment ago: wait until none is on its way.
    for (let round = 0; round < 40; round++) {
      await app.get(WebhookDispatcher, { strict: false }).run(organizationId);
      const [{ due }] = await company.query<{ due: number }>(`SELECT count(*)::int AS due FROM webhook_deliveries WHERE organization_id = $1 AND status = 'PENDING' AND log = '[]'`, [organizationId]);
      if (due === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const tried = await company.call('POST', `${webhook}/test`, {});
  await deliver();
  check('una prueba llega firmada al servidor del integrador', tried.statusCode === 202 && receiver.of('webhook.test').length === 1 && receiver.refused.length === 0, `${tried.statusCode} ${receiver.refused.join()}`);

  // ── Customers ────────────────────────────────────────────────────────────────
  const create = (path: string, body: unknown, idempotencyKey = randomUUID()) => call<Json>(key, 'POST', path, { body, headers: { 'idempotency-key': idempotencyKey } });
  const once = randomUUID();
  const buyer = { name: 'Colmado La Esquina', country: 'DO', email: 'compras@example.test', city: 'Santiago', paymentTermDays: 15 };
  const customer = await create('/customers', buyer, once);
  check('se crea un cliente', customer.status === 201 && customer.body['name'] === buyer.name && customer.body['paymentTermDays'] === 15, JSON.stringify(customer.body));
  const repeated = await create('/customers', buyer, once);
  check('repetir la petición con su clave de idempotencia no lo duplica', repeated.status === 201 && repeated.body['id'] === customer.body['id']);
  const reused = await create('/customers', { ...buyer, name: 'Otro' }, once);
  check('y usarla para otra cosa se rechaza', reused.status === 409);
  const unnamed = await call<Problem>(key, 'POST', '/customers', { body: buyer, headers: { 'idempotency-key': '' } });
  check('crear sin clave de idempotencia se rechaza', unnamed.status === 400, String(unnamed.status));

  const wrong = await call<Problem>(key, 'POST', '/customers', { body: { country: 'DO', email: 'no es un correo', color: 'rojo' }, headers: { 'accept-language': 'en' } });
  const fields = (wrong.body.errors ?? []).map(({ field }) => field).sort();
  check('un cuerpo inválido nombra cada campo, también el que no existe', wrong.status === 400 && fields.join() === 'color,email,name', JSON.stringify(wrong.body));
  const inPortuguese = await call<Problem>(key, 'GET', `/customers/${randomUUID()}`, { headers: { 'accept-language': 'pt-BR' } });
  const inEnglish = await call<Problem>(key, 'GET', `/customers/${randomUUID()}`, { headers: { 'accept-language': 'en' } });
  check('lo que no existe es 404, explicado en el idioma pedido', inPortuguese.status === 404 && inEnglish.status === 404 && inPortuguese.body.detail !== inEnglish.body.detail && !/[{}]|customers\./.test(inEnglish.body.detail), `${inPortuguese.body.detail} | ${inEnglish.body.detail}`);
  check('cada error lleva el identificador de la petición', !!inEnglish.body.requestId && inEnglish.body.requestId !== inPortuguese.body.requestId);

  const renamed = await call(key, 'PATCH', `/customers/${customer.body['id']}`, { body: { phone: '809-555-0100' } });
  check('se corrige un dato sin tocar los demás', renamed.status === 200 && renamed.body['phone'] === '809-555-0100' && renamed.body['email'] === buyer.email);

  const limited = await company.call('PATCH', `/api/v1/customers/${customer.body['id']}`, { automaticReminders: false });
  const passing = await create('/customers', { name: 'De paso', country: 'DO' });
  const removed = await company.call('DELETE', `/api/v1/customers/${passing.body['id']}`);
  await deliver();
  const about = (type: string, id: unknown) => receiver.of(type).filter(({ data }) => data['id'] === id);
  check(
    'el integrador se entera del cliente creado, corregido y borrado, con lo mismo que lee en la API',
    about('customer.created', customer.body['id']).length === 1 && about('customer.updated', customer.body['id'])[0]?.data['phone'] === '809-555-0100' && about('customer.deleted', passing.body['id']).length === 1,
    `${limited.statusCode} ${removed.statusCode} ${JSON.stringify(receiver.received.map(({ type }) => type))}`,
  );
  check('y no de lo que solo importa a la empresa, como si le recuerda sus pagos', limited.statusCode === 200 && about('customer.updated', customer.body['id']).length === 1);

  for (let n = 0; n < 5; n++) await create('/customers', { name: `Cliente ${n}`, country: 'DO' });
  // The same instant to the microsecond, which is what a page boundary has to survive.
  await company.query(`UPDATE customers SET created_at = '2026-01-01 10:00:00.123456' WHERE organization_id = $1 AND "companyName" LIKE 'Cliente %'`, [organizationId]);
  const walked: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Answer<Page<{ id: string }>> = await call(key, 'GET', `/customers?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
    walked.push(...page.body.data.map(({ id }) => id));
    cursor = page.body.nextCursor;
  } while (cursor && walked.length < 50);
  const [{ n }] = await company.query<{ n: number }>(`SELECT count(*)::int AS n FROM customers WHERE organization_id = $1`, [organizationId]);
  check('la lista se recorre entera, sin repetir ni saltarse ninguno creado en el mismo instante', walked.length === n && new Set(walked).size === n, `${walked.length} de ${n}`);
  const forged = await call<Problem>(key, 'GET', '/customers?cursor=abc');
  check('un cursor inventado se rechaza', forged.status === 400, String(forged.status));

  // ── Products ─────────────────────────────────────────────────────────────────
  const productAnswer = await company.call('POST', '/api/v1/inventory', { name: 'Consultoría', kind: 'SERVICE', price: 1000, cost: 400, unitOfMeasure: 'HR', taxTreatment: 'TAXED', sku: 'CONS-1' });
  check('la empresa tiene un servicio en su catálogo', productAnswer.statusCode === 201, `${productAnswer.statusCode} ${productAnswer.body.slice(0, 300)}`);
  const products = await call<Page<{ id: string; sku: string; price: number; stock: number | null }>>(key, 'GET', '/products?search=CONS-1');
  check('el catálogo se consulta por su código, sin decir lo que costó', products.body.data.length === 1 && products.body.data[0].price === 1000 && products.body.data[0].stock === null && !JSON.stringify(products.body).includes('cost'), JSON.stringify(products.body));
  const productId = products.body.data[0]?.id;

  // ── Invoices ─────────────────────────────────────────────────────────────────
  await app.get(OrganizationsService, { strict: false }).update(organizationId, { fiscalProfile: { tipoIngreso: '01' } } as never);
  const [{ taxId }] = await company.query<{ taxId: string }>(`SELECT tax_id AS "taxId" FROM organizations WHERE id = $1`, [organizationId]);
  await runAsTenantJob(ds, organizationId, async () => {
    const ranges = app.get(FiscalRegimeSettingsService, { strict: false });
    await ranges.registerRange(organizationId, { documentType: 'E32', startsAt: 1, endsAt: 100, validUntil: `${new Date().getFullYear() + 1}-12-31` });
    await ranges.registerRange(organizationId, { documentType: 'E34', startsAt: 1, endsAt: 100, validUntil: `${new Date().getFullYear() + 1}-12-31` });
    const certificate = makeTestCertificate('SONDA API PUBLICA', 30, taxId);
    await app.get(SigningCertificateService, { strict: false }).upload(organizationId, { pfx: certificate.pfx, password: certificate.password, alias: 'Sonda' });
  });
  const today = new Date().toISOString().slice(0, 10);
  const order = {
    customerId: customer.body['id'],
    issueDate: today,
    dueDate: today,
    externalReference: 'PEDIDO-1042',
    lines: [{ productId, quantity: 2 }, { description: 'Traslado', quantity: 1, unitPrice: 250.5, isService: true }],
  };
  const draft = (await create('/invoices', order)) as unknown as Answer<InvoiceView>;
  check('una factura nace como borrador, sin número fiscal, con sus importes', draft.status === 201 && draft.body.status === 'DRAFT' && draft.body.fiscalNumber === null && draft.body.lines.length === 2 && draft.body.total === 2655.59, JSON.stringify(draft.body));
  const found = await call<Page<InvoiceView>>(key, 'GET', '/invoices?externalReference=PEDIDO-1042');
  check('se encuentra por la referencia del otro sistema', found.body.data.length === 1 && found.body.data[0].id === draft.body.id);
  const issue = randomUUID();
  const issuedInvoice = await call<InvoiceView>(key, 'POST', `/invoices/${draft.body.id}/issue`, { body: { fiscalDocumentType: 'E32' }, headers: { 'idempotency-key': issue } });
  check('al emitirla toma su e-NCF y queda por enviar a la autoridad', issuedInvoice.status === 200 && issuedInvoice.body.status === 'PENDING' && issuedInvoice.body.fiscalNumber === 'E320000000001' && !!issuedInvoice.body.fiscal, JSON.stringify(issuedInvoice.body).slice(0, 600));
  const again = await call<InvoiceView>(key, 'POST', `/invoices/${draft.body.id}/issue`, { body: { fiscalDocumentType: 'E32' }, headers: { 'idempotency-key': issue } });
  check('repetir la emisión devuelve la misma factura', again.status === 200 && again.body.fiscalNumber === 'E320000000001');
  const twice = await call<Problem>(key, 'POST', `/invoices/${draft.body.id}/issue`, { body: {} });
  check('y emitirla de nuevo se rechaza', twice.status === 409, `${twice.status} ${twice.body.detail}`);
  const direct = (await create('/invoices', { ...order, externalReference: 'PEDIDO-1043', issue: true, fiscalDocumentType: 'E32' })) as unknown as Answer<InvoiceView>;
  check('se puede crear y emitir en un paso', direct.status === 201 && direct.body.fiscalNumber === 'E320000000002', JSON.stringify(direct.body).slice(0, 400));
  const pending = await call<Page<InvoiceView>>(key, 'GET', `/invoices?status=PENDING&issuedFrom=${today}`);
  check('la lista filtra por estado y fecha', pending.body.data.length === 2, String(pending.body.data.length));
  const priceless = await create('/invoices', { ...order, lines: [{ description: 'Sin precio', quantity: 1 }] });
  check('una línea sin artículo ni precio se rechaza con su motivo', [400, 422].includes(priceless.status), `${priceless.status} ${JSON.stringify(priceless.body)}`);

  // ── What the integrator is told of them ───────────────────────────────────────
  // Its preview issues it for real and undoes it, so it writes the event too, and undoes that as well.
  const undecided = await create('/invoices', { ...order, externalReference: 'PEDIDO-1044' });
  const preview = await company.call('POST', `/api/v1/invoices/${undecided.body['id']}/issue/preview`, { fiscalDocumentType: 'E32' });
  await deliver();
  const told = about('invoice.issued', draft.body.id);
  check('la factura emitida llega una sola vez, con su e-NCF y la referencia del otro sistema', told.length === 1 && told[0].data['fiscalNumber'] === 'E320000000001' && told[0].data['externalReference'] === 'PEDIDO-1042', JSON.stringify(told));
  check('el borrador y la vista previa no avisan de nada', preview.json<{ canExecute: boolean }>().canExecute && receiver.of('invoice.issued').length === 2, `${preview.body.slice(0, 300)} ${receiver.of('invoice.issued').length}`);

  // The authority answers. No path of the product may change a standing in silence, so the change
  // is made where every path ends.
  await company.query(`UPDATE fiscal_submissions SET status = 'SENT', tracking_id = 'TRK-1' WHERE invoice_id = $1`, [draft.body.id]);
  await company.query(`UPDATE fiscal_submissions SET status = 'ACCEPTED', messages = '["Aceptado"]' WHERE invoice_id = $1`, [draft.body.id]);
  await deliver();
  const standings = receiver.of('invoice.fiscal_status_changed').filter(({ data }) => data['invoiceId'] === draft.body.id);
  const accepted = standings.find(({ data }) => data['status'] === 'ACCEPTED');
  check(
    'cada cambio ante la autoridad llega con el estado que publica la API y el anterior',
    accepted?.data['previousStatus'] === 'SENT' && accepted.data['trackingId'] === 'TRK-1' && accepted.data['fiscalNumber'] === 'E320000000001' && JSON.stringify(accepted.data['authorityMessages']) === '["Aceptado"]',
    JSON.stringify(standings),
  );

  const [{ id: bankLedgerId }] = await company.query<{ id: string }>(`SELECT id FROM accounts WHERE organization_id = $1 AND system_role = 'BANK' AND "isPostable" ORDER BY code LIMIT 1`, [organizationId]);
  await proveIdentity('manage_bank_accounts');
  const bank = await company.call('POST', '/api/v1/treasury/bank-accounts', { name: 'Banco de la sonda', currencyCode: 'DOP', glAccountId: bankLedgerId });
  const receipt = await company.call('POST', '/api/v1/customer-payments', {
    customerId: customer.body['id'], paymentDate: today, bankAccountId: bank.json<{ id: string }>().id, amountReceived: 1000, reference: 'TRF-77', lines: [{ invoiceId: draft.body.id, amount: 1000 }],
  }, asOnce());
  const paymentId = receipt.json<{ id: string }>().id;
  const bounced = await company.call('POST', `/api/v1/customer-payments/${paymentId}/void`, { reason: 'Transferencia devuelta' }, asOnce());
  await deliver();
  const [payment, reversal] = [about('customer_payment.received', paymentId)[0]?.data, about('customer_payment.voided', paymentId)[0]?.data];
  check(
    'el cobro llega con lo que saldó de cada factura, y su anulación también',
    payment?.['amount'] === 1000 && payment['reference'] === 'TRF-77' && JSON.stringify(payment['applications']) === JSON.stringify([{ amount: 1000, discount: 0, invoiceId: draft.body.id, taxWithheld: 0, incomeTaxWithheld: 0 }]) && reversal?.['status'] === 'VOID',
    `${bank.statusCode} ${receipt.statusCode} ${bounced.statusCode} ${JSON.stringify(payment)} ${receipt.body.slice(0, 200)}`,
  );

  const credited = await company.call('POST', `/api/v1/invoices/${draft.body.id}/credit-note`, { reason: 'Devolución' }, asOnce());
  await deliver();
  const note = receiver.of('invoice.issued').find(({ data }) => data['type'] === 'CREDIT_NOTE');
  check('una nota de crédito total avisa de la nota y de la factura que deja sin efecto', note?.data['originalInvoiceId'] === draft.body.id && about('invoice.voided', draft.body.id).length === 1, `${credited.statusCode} ${credited.body.slice(0, 300)}`);

  // ── A server that fails, a secret that changes ───────────────────────────────
  receiver.answerWith = 500;
  await create('/customers', { name: 'Durante la avería', country: 'DO' });
  await deliver();
  type Delivery = { id: string; type: string; status: string; nextAttemptAt: string | null; lastAttempt: { httpStatus: number } | null };
  // By its type: the note above is still on its way to the authority, and what becomes of it may be waiting too.
  const waiting = (await company.call('GET', `${webhook}/deliveries?status=PENDING`)).json<Page<Delivery>>().data;
  const stuck = waiting.find(({ type }) => type === 'customer.created');
  check('si el servidor falla, el registro lo dice y cuándo se vuelve a intentar', stuck?.lastAttempt?.httpStatus === 500 && !!stuck.nextAttemptAt, JSON.stringify(stuck));
  receiver.answerWith = 200;
  await proveIdentity();
  const rotated = await company.call('POST', `${webhook}/rotate-secret`, { overlapHours: 24 });
  const resent = await company.call('POST', `${webhook}/deliveries/${stuck?.id}/resend`, {});
  await app.get(WebhookDispatcher, { strict: false }).run(organizationId);
  await deliver();
  check('se reenvía a mano, y el secreto cambia sin que el integrador rechace nada', resent.statusCode === 202 && receiver.of('customer.created').some(({ data }) => data['name'] === 'Durante la avería') && receiver.refused.length === 0, `${resent.statusCode} ${receiver.refused.join()}`);
  receiver.secrets = [rotated.json<{ secret: string }>().secret];
  await company.call('POST', `${webhook}/test`, {});
  await deliver();
  check('y con solo el secreto nuevo también verifica', receiver.of('webhook.test').length === 2 && receiver.refused.length === 0, receiver.refused.join());

  const broken = receiver.received.map((message) => ({ type: message.type, problem: brokenMessage(message) })).filter(({ problem }) => problem);
  const kinds = new Set(receiver.received.map(({ type }) => type));
  check('cada tipo de evento del contrato llegó, y ninguno se aparta de él', broken.length === 0 && Object.keys(contract.webhooks).every((type) => kinds.has(type)), JSON.stringify({ broken: broken.slice(0, 3), missing: Object.keys(contract.webhooks).filter((type) => !kinds.has(type)) }));
  const ids = receiver.received.map(({ id }) => id);
  check('ninguno se repitió', new Set(ids).size === ids.length, `${ids.length} mensajes, ${new Set(ids).size} distintos`);

  const [trail] = await company.query<{ api_key_id: string; user_id: string }>(
    `SELECT api_key_id, user_id FROM audit_logs WHERE organization_id = $1 AND entity = 'invoices' AND entity_id = $2 ORDER BY created_at LIMIT 1`,
    [organizationId, direct.body.id],
  );
  check('la auditoría dice con qué clave se creó y por quién respondía', trail?.api_key_id === issued.key.id && !!trail.user_id, JSON.stringify(trail));

  // ── What a key was not given, and one that ends ──────────────────────────────
  const reader = await issueKey({ name: 'Solo lectura', scopes: ['invoices:view'] });
  const refused = await call<Problem>(reader.token, 'POST', '/invoices', { body: order });
  check('una clave de solo lectura no factura', refused.status === 403 && (await call(reader.token, 'GET', '/invoices')).status === 200);
  check('cada respuesta dice cuántas peticiones quedan', Number(me.headers['x-ratelimit-remaining']) > 0 && Number(me.headers['x-ratelimit-limit']) > 0, JSON.stringify(me.headers));
  const revoked = await company.call('POST', `/api/v1/integrations/api-keys/${reader.key.id}/revoke`, {});
  check('revocada, deja de funcionar en la petición siguiente', revoked.statusCode === 200 && (await call(reader.token, 'GET', '/invoices')).status === 401, String(revoked.statusCode));

  // ── The limit is of each key ─────────────────────────────────────────────────
  const busy = await issueKey({ name: 'Sincronización sin freno', scopes: ['products:view'] });
  const limit = Number(me.headers['x-ratelimit-limit']);
  let stopped: Answer<Problem> | undefined;
  for (let sent = 0; sent <= limit && !stopped; sent += 25) {
    const burst = await Promise.all(Array.from({ length: 25 }, () => call<Problem>(busy.token, 'GET', '/me')));
    stopped = burst.find(({ status }) => status === 429);
  }
  check('pasado el límite responde 429 y dice cuánto esperar', stopped?.status === 429 && Number(stopped.headers['retry-after']) > 0, JSON.stringify(stopped?.headers));
  check('y el de una clave no frena a las demás', (await call(key, 'GET', '/me')).status === 200);

  await proveIdentity();
  const gone = await company.call('DELETE', webhook);
  const [{ left }] = await company.query<{ left: number }>(`SELECT count(*)::int AS left FROM webhook_deliveries WHERE organization_id = $1`, [organizationId]);
  check('borrar el webhook borra también lo que le quedaba por enviar', gone.statusCode < 300 && left === 0, `${gone.statusCode} ${gone.body.slice(0, 200)} ${left}`);

  await receiver.close();
  await ds.destroy().catch(() => undefined);
  await app.close().catch(() => undefined);
  if (failures.length > 0) {
    console.error(`\n${failures.length} comprobación(es) fallaron:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log('\nLA API PÚBLICA CUMPLE SU CONTRATO');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
