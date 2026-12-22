/**
 * Auditoría visual #33 — datos QA- para comprobar en vivo qué ve quien solo puede consultar.
 *
 * Sobre la empresa QA-DOCS33 que ya existe (`company.json`):
 *  - el propietario crea, por la API HTTP real, un departamento y una categoría de producto QA-33,
 *    para que esas listas tengan una fila con sus acciones;
 *  - se crea «QA Consulta33», un miembro con un rol de SOLO CONSULTA en varios módulos
 *    (`qaMemberSession` escribe el rol en la base, como en las demás evidencias).
 * Sin efectos externos: correo a localhost:1025, Stripe sin red, datos QA-.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bootApplication,
  qaMemberSession,
  QA_OWNER_PASSWORD,
} from '../../../../../tools/verify/support/qa-company-session';

const DIR = process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33');
mkdirSync(join(DIR, 'visual'), { recursive: true });
const company = JSON.parse(readFileSync(`${DIR}/company.json`, 'utf8')) as {
  organizationId: string;
  people: Array<{ email: string }>;
};
const ownerEmail = company.people.find((p) =>
  p.email.startsWith('qa-docs33'),
)!.email;

const VIEW_ONLY = [
  'hcm:view',
  'products:view',
  'inventory:view_stock',
  'currencies:view',
  'units_of_measure:view',
  'invoices:view',
  'customers:view',
  'suppliers:view',
  'price_lists:view',
  'coa:view',
  'journal_entries:view',
  'accounting:view',
  'dimensions:view',
  'treasury:view',
  'accounts_payable:view',
  'procurement:view',
  'payroll:view',
  'reconciliation:view',
  'workflow_engine:view',
  'documents:view',
  'reports:view_financial',
];

function cookiesOf(
  setCookie: string[] | string | undefined,
): Record<string, string> {
  const list = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  const jar: Record<string, string> = {};
  for (const raw of list) {
    const [pair] = raw.split(';');
    const index = pair.indexOf('=');
    if (index > 0)
      jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
  return jar;
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const server = app.getHttpAdapter().getInstance();
  const remoteAddress = '127.33.0.7';
  const login = await server.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: ownerEmail, password: QA_OWNER_PASSWORD },
    remoteAddress,
  });
  const jar = cookiesOf(login.headers['set-cookie'] as string[] | undefined);
  console.log(
    `Propietario de QA-DOCS33 inicia sesión → HTTP ${login.statusCode}`,
  );
  let n = 0;
  const post = async (url: string, payload: unknown) => {
    const response = await server.inject({
      method: 'POST',
      url,
      payload: payload as never,
      remoteAddress,
      headers: {
        cookie: Object.entries(jar)
          .map(([k, v]) => `${k}=${v}`)
          .join('; '),
        'x-xsrf-token': jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'],
        'idempotency-key': `qa-33-visual-${Date.now()}-${n++}`,
      },
    });
    Object.assign(
      jar,
      cookiesOf(response.headers['set-cookie'] as string[] | undefined),
    );
    return response;
  };
  const department = await post('/api/v1/hcm/departments', {
    name: 'QA-33 Administración',
    costCenter: 'CC-QA33',
  });
  console.log(
    `Departamento «QA-33 Administración» → HTTP ${department.statusCode}`,
  );
  const category = await post('/api/v1/inventory/categories', {
    name: 'QA-33 Bebidas',
    code: 'QA33-BEB',
  });
  console.log(`Categoría «QA-33 Bebidas» → HTTP ${category.statusCode}`);

  const viewer = await qaMemberSession(app, company, 'Consulta33', VIEW_ONLY);
  console.log(
    `Miembro «QA Consulta33» con ${VIEW_ONLY.length} permisos de solo consulta → ${viewer.signedIn ? 'inicia sesión' : 'NO inicia sesión'}`,
  );
  const tryCreate = await viewer.call(
    'POST',
    '/api/v1/hcm/departments',
    { name: 'QA-33 intento de Consulta33' },
    { 'idempotency-key': `qa-33-visual-viewer-${Date.now()}` },
  );
  console.log(
    `La API frente a Consulta33 creando un departamento → HTTP ${tryCreate.statusCode}`,
  );

  const ds = app.get((await import('typeorm')).DataSource);
  const [member] = await ds.query(
    `SELECT u.email FROM users u WHERE u.id = $1`,
    [viewer.userId],
  );
  writeFileSync(
    `${DIR}/visual/visual-company.json`,
    JSON.stringify(
      {
        organizationId: company.organizationId,
        ownerEmail,
        viewerEmail: member.email,
        viewerPermissions: VIEW_ONLY,
        departmentStatus: department.statusCode,
        categoryStatus: category.statusCode,
        viewerCreateStatus: tryCreate.statusCode,
      },
      null,
      2,
    ),
  );
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
