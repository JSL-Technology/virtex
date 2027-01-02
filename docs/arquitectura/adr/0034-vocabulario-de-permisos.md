# ADR-0034 · El vocabulario de permisos es un contrato compartido, por contexto y por recurso

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0007](0007-autorizacion.md), [05 §2](../05-seguridad-y-cumplimiento.md), [03](../03-dominios-y-contextos.md), hallazgo ARQ-10 de la auditoría arquitectónica de 2026-12-09

## Contexto

Había tres problemas con los permisos.

| Problema | Evidencia | Consecuencia |
|---|---|---|
| Plataforma enumeraba el vocabulario de todos los dominios | `apps/backend/api/src/app/shared/permissions/{auth,accounting,treasury,invoices,…}.permissions.ts` | Contradice la definición de plataforma, que no conoce ningún dominio. Los permisos de proveedores y compras estaban además en el vocabulario de facturas (`git show 188003ef^:apps/backend/api/src/app/shared/permissions/invoices.permissions.ts`), dentro de `SALES_PERMISSIONS` |
| Compras tenía un solo permiso de escritura | `PROCUREMENT_MANAGE` en 23 rutas: requisiciones, órdenes, recepciones, cotizaciones, acuerdos marco y costos de importación | No se podían separar funciones. Quien solo tiene que recibir mercancía podía también crear y enviar órdenes de compra |
| El cliente copiaba los permisos como literales | 312 literales en 57 archivos `.ts` y los enlaces `*appHasPermission` de las plantillas | Si la API renombraba un permiso, el cliente no se enteraba: el botón quedaba oculto para siempre y nadie lo reporta |

## Decisión

1. **El vocabulario vive en `@virtex/shared/types`, un archivo por contexto.** Los archivos son
   `libs/shared/types/src/lib/permissions/*.permissions.ts`:

   | Archivo | Contexto |
   |---|---|
   | `iam` | Identidad y acceso |
   | `accounting` | Contabilidad |
   | `finance` | Tesorería |
   | `sales` | Facturas y clientes |
   | `purchasing` | Proveedores, compras y cuentas por pagar |
   | `inventory` | Inventario |
   | `payroll` | Nómina |
   | `reports` | Informes |
   | `config` | Configuración |
   | `ai` | IA |
   | `platform` | El nivel de plataforma, que antes estaba en `security/platform-permissions.ts` |

   Un permiso es una palabra en la que tienen que coincidir tres capas: el guard que la exige, la
   pantalla de roles que la concede y el cliente que oculta lo que no se puede hacer. Por eso es
   contrato de la frontera entre front y back, igual que una clave de i18n. En la API,
   `shared/permissions` queda como una reexportación; no define nada.
2. **Compras se divide por recurso.** `procurement:manage` se retira y lo sustituyen seis permisos:

   | Permiso | Cubre |
   |---|---|
   | `requisitions:manage` | Requisiciones |
   | `purchase_orders:manage` | Órdenes de compra, el agente de reabastecimiento y la herramienta de copiloto que redacta órdenes |
   | `goods_receipts:manage` | Recepciones, incluida `POST purchase-orders/:id/receive` |
   | `rfqs:manage` | Solicitudes de cotización |
   | `purchase_agreements:manage` | Acuerdos marco |
   | `landed_costs:manage` | Costos de importación |

   Siguen sin cambios `procurement:view` y `procurement:approve`; aprobar sigue separado de
   redactar. Una acción que crea una orden desde otro recurso exige también
   `purchase_orders:manage`:
   - convertir una requisición;
   - liberar contra un acuerdo, que pide `purchase_agreements:manage` **y** `purchase_orders:manage`.
3. **Nadie gana ni pierde acceso el día del cambio.**
   - `1790140300000-SplitProcurementManage` guardó la palabra en los roles con los seis, la que
     comprobaba la versión anterior, y la aplicación la leía como los seis.
   - Esa versión nunca se publicó. `1790202800000-ProcurementManageRetired` escribe cada rol que
     guardaba la palabra como los seis, en su misma posición y sin duplicados, y retira el
     disparador que los guardaba juntos.
   - El vocabulario ya no conoce la palabra: un rol, una sesión o una clave que la lleve no recibe
     nada por ella. El único comparador (`hasPermission`, `@virtex/shared/util-auth`), que usan la
     API y el navegador, compara lo concedido tal cual.
   - El `down` de la división vuelve a juntarlos solo si el rol tiene los seis. Un rol con algunos
     los pierde y no se ensancha: volver atrás no puede darle a un recepcionista el derecho a enviar
     órdenes.
4. **El cliente nombra los permisos a través del vocabulario.** Los campos de permiso usan el tipo
   `RequiredPermission`:
   - manifiestos;
   - `AccessRequirement`;
   - menú contextual;
   - pestañas;
   - `*appHasPermission`.

   Por eso, una palabra que la API no conoce no compila. Las plantillas no se comprueban en modo
   estricto (`strictTemplates` está desactivado); las lee `core/modules/permission-vocabulary.spec.ts`,
   que además prohíbe volver a copiar literales en `.ts`.

## Alternativa descartada: un `PermissionRegistry` en tiempo de ejecución

La auditoría proponía que cada módulo de la API registrara su catálogo en un registro de plataforma
al arrancar. Resuelve la propiedad, pero solo en el servidor. El cliente necesita el vocabulario al
compilar, porque fue ahí donde se perdía la coherencia. Un registro en tiempo de ejecución le
llegaría como datos sin tipo, y volveríamos a tener literales. La librería de contratos da las dos
cosas:
- cada contexto es dueño de su archivo;
- un solo tipo comprueba la API, la pantalla de roles y el cliente.

## Consecuencias

- Añadir un permiso se hace en el archivo de su contexto. Necesita traducción del grupo
  (`permissions.groups.<recurso>`); `roles/permission-catalogue.spec.ts` falla si falta.
- Retirar o dividir un permiso exige dos cosas: una migración que reescriba los roles guardados y
  cambiar el cliente. La spec de la migración compara su lista con el vocabulario.
- Una sesión toma sus permisos de la caché de usuarios, que los lee de sus roles y los guarda hasta
  `AUTH_CACHE_TTL` (15 minutos por defecto). Tras una división en producción, una sesión en caché
  puede llevar la palabra retirada durante ese tiempo, y se le niega lo que la palabra concedía:
  falla cerrado. Si eso no es aceptable, el despliegue vacía la caché de usuarios.
- Los roles personalizados de los clientes quedan con los seis permisos y su administrador puede
  ya quitarlos por separado.
