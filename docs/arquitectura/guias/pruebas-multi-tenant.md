# Guía: pruebas multi-tenant contra PostgreSQL

Una prueba de base de datos demuestra algo sobre el aislamiento solo si el código bajo prueba corre
como la aplicación: con el rol `virtex_app`, con RLS aplicada y dentro de la unidad de trabajo de
una empresa. El administrador que migra la base se salta RLS. Una suite que pasa como él no prueba
nada sobre el aislamiento y puede esconder fallos reales.

Pasó tres veces durante la Fase 2: cuota, anulación ANECF y consolidación. Están en
[remediación, fase 2](../remediacion/02-fase-2-configuracion-auditoria-y-pruebas.md).

## El arnés

```ts
import { AppRoleHarness, createTestOrganization, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';

describeWithDb('…', () => {
  let db: AppRoleHarness;
  beforeAll(async () => { db = await openAppRoleHarness(); });
  afterAll(async () => { await db?.close(); });
});
```

| Miembro | Qué es | Para qué |
|---|---|---|
| `db.admin` | pool del administrador (dueño del esquema) | **fixtures**: crear empresas, sembrar filas, leer el estado para comprobarlo, limpiar |
| `db.app` | pool como `virtex_app` (comprueba al abrir que es ese rol y que no tiene `BYPASSRLS`) | lo que se le pasa al **código bajo prueba**: `DataSource`, repositorios, `numberSeriesFor(db.app)` |
| `db.asTenant(org, work)` | una unidad de trabajo real (`runAsTenantJob`): conexión propia, rol de la app, empresa sellada, limpieza verificada al devolverla | envolver cada **llamada del producto** como la haría una petición o un job de esa empresa |
| `db.manager()` | el manager de la unidad de trabajo en curso; falla fuera de `asTenant` | cuando el código bajo prueba recibe un manager |
| `openAppRoleHarness({ subscribers })` | suscriptores registrados en la conexión, como en la aplicación | auditoría y otros suscriptores |

`close()` cierra los dos pools y es idempotente. El verificador exige que toda suite que abre el
arnés lo cierre.

## Reglas

1. **Fixtures como administrador; producto como la aplicación.** Escribir empresas, cuentas o
   asientos en SQL crudo es preparar el terreno: `db.admin`. Llamar a un servicio es el producto:
   `db.app`, dentro de `db.asTenant`.
2. **Cada llamada en la empresa que la hace.** Si un servicio recibe la empresa como argumento,
   envuélvela en la unidad de trabajo de esa empresa. Cuando hay varias empresas, una fachada
   tipada lo deja claro y evita equivocarse:

   ```ts
   let service: Pick<FavoritesService, 'list' | 'add'>;
   service = {
     list: (user, org) => db.asTenant(org, () => favorites.list(user, org)),
     add: (user, org, route) => db.asTenant(org, () => favorites.add(user, org, route)),
   };
   ```

3. **Lo ajeno se pide desde la empresa propia.** «La empresa B no ve lo de A» se prueba así:
   crear como A (`db.asTenant(a, …)`) y pedir como B (`db.asTenant(b, …)`). Nunca leyendo como
   administrador, que lo ve todo.
4. **Concurrencia = varias unidades de trabajo.** Dos peticiones simultáneas son dos conexiones:
   `Promise.all([db.asTenant(org, f), db.asTenant(org, f)])`. Dos transacciones a la vez dentro de
   la misma unidad de trabajo comparten conexión y fallan las dos («savepoint does not exist»). No
   prueban la carrera que importa.
5. **Lo que no pertenece a ninguna empresa, fuera de `asTenant`.** Tasas de mercado, corpus de
   ayuda y webhooks del proveedor de pago corren como `db.app` sin empresa, como en producción.
6. **Los jobs se abren solos.** Un servicio que llama a `runAsTenantJob` o `forEachTenant` recibe
   `db.app` y se llama sin envolver.
7. **Limpiezas como administrador.** Sin contexto, RLS hace que un `DELETE` de la app «pase» sin
   borrar nada, y el estado se filtra a la prueba siguiente. Pasó en el espacio de trabajo de
   usuario.
8. **No se debilita una aserción para que pase.** Si falla como `virtex_app`, primero se mira el
   código del producto. Los tres fallos reales de la Fase 2 salieron así.
9. **Toda empresa que la suite crea, la suite la borra (F-31).** Se crea con
   `createTestOrganization(db.admin, 'Etiqueta', { country, inTenantOf, … })`, la única forma, y se
   borra con `deleteTestOrganizations(db.admin, …ids)` **antes** de `db.close()`. Con la conexión
   cerrada, `deleteTestOrganizations` lanza en vez de no borrar nada. Los ids se sortean por
   ejecución (`randomUUID()`), nunca fijos en el archivo: un id fijo choca con el que dejó la
   ejecución anterior. Al terminar, `jest.global-teardown.cts` compara las empresas de la base con
   las que había al empezar y falla la ejecución si queda alguna, agrupadas por etiqueta.

   ```ts
   let org: string;
   beforeAll(async () => { db = await openAppRoleHarness(); org = await createTestOrganization(db.admin, 'Cobros'); });
   afterAll(async () => { await deleteTestOrganizations(db?.admin, org); await db?.close(); });
   ```

## Suites de administrador por diseño

Algunas pruebas deben correr como el dueño del esquema: migraciones (`up`/`down`), borrado de
empresas, guardas de mismo inquilino en claves foráneas e invariantes del esquema. Estas últimas
prueban que la restricción frena incluso al escritor más privilegiado. Como `virtex_app`, una
denegación de RLS haría pasar una prueba de rechazo sin llegar a la restricción.

Se declaran en la cabecera del archivo:

```ts
// AUDIT-005: administrator by design — <motivo de al menos 30 caracteres>
```

El verificador lista las suites declaradas en cada ejecución, para que se revisen.

## El verificador

`npm run verify:app-role-suites` (`tools/verify/app-role-suites.mjs`) corre en CI y falla cuando:

- una suite de base de datos no usa el arnés y no está declarada;
- una entrada de `tools/verify/app-role-suites.baseline.json` ya no existe, ya está migrada o está
  declarada (la lista solo disminuye; hoy está **vacía**);
- una suite abre el arnés sin cerrarlo;
- una suite crea una empresa por su cuenta (`INSERT INTO organizations`, `save`/`insert`/`create`
  de la entidad `Organization`) en vez de con `createTestOrganization`. Si el `INSERT` es lo que se
  prueba (el trigger que coloca una empresa en su inquilino, por ejemplo), la suite lo declara y el
  verificador la lista en cada ejecución:

  ```ts
  // F-31: inserts companies itself — <motivo>
  ```

## Ejecutar

- Una suite: `npx jest -c apps/backend/api/jest.config.cts <ruta> -w 2`, con `DB_HOST`, `DB_NAME`,
  `DB_USERNAME` y `DB_PASSWORD` del administrador de la base de pruebas.
- Con más de dos workers, la suite completa puede agotar la memoria del contenedor.
- `virtex_app` necesita existir en esa base; la migración `TenantRowLevelSecurity` lo crea si falta. El arnés no
  necesita su contraseña: se conecta como administrador con `-c role=virtex_app` y comprueba el rol
  efectivo.
