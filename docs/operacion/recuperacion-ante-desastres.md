# Recuperación ante desastres

Qué hacer si se pierde la base de datos, el servidor o la región, y cómo se comprueba que funciona (auditoría 2026-12-18, R-14).

## 1. Objetivos y estado

| Medida | Objetivo | Medido |
|---|---|---|
| **RPO**: escrituras confirmadas que se pueden perder | ≤ 5 min | Simulacro semanal en CI, con archivado cada 10 s y el desastre justo antes de archivar |
| **RTO**: del desastre a la API lista | ≤ 60 min | Simulacro semanal en CI, sobre una base pequeña |
| Recuperación en AWS, con una base del tamaño de producción | Los mismos | **Sin medir.** Requiere las cuentas de AWS (§7) |

Los objetivos son los de [ADR-0016](../arquitectura/adr/0016-confiabilidad-y-observabilidad.md). El simulacro prueba el procedimiento y el producto. No prueba al proveedor, ni cuánto tarda en restaurar cientos de gigabytes.

## 2. Qué se guarda y dónde

| Dato | Cómo se recupera |
|---|---|
| PostgreSQL: libros, comprobantes, XML firmados, rangos, certificados cifrados | Recuperación puntual (PITR) hasta cualquier segundo de los últimos 35 días; copias diarias inmutables en otra región; réplica en la región de recuperación |
| Archivos subidos (S3) | Versiones anteriores del objeto; réplica en la región de recuperación |
| Redis: sesiones, límites, colas | No se restaura. Todos vuelven a iniciar sesión. Los correos y avisos en cola se pierden; los envíos fiscales no, porque su cola está en PostgreSQL |
| Secretos y claves (`SIGNING_*`, `ENCRYPTION_SECRET`, `JWT_*`) | Gestor de secretos, replicado en la región de recuperación. **Sin `SIGNING_*` los certificados restaurados no se descifran** |
| Imágenes de la versión que corría | GHCR, por el digest que da su release (`releases-y-reversion.md`) |

La infraestructura que lo hace así está en `deploy/terraform/`. Los pasos de este manual, con las órdenes de AWS, están en `deploy/terraform/README.md` (§6 y §7).

## 3. Qué recuperación corresponde

| Qué pasó | Hasta cuándo se recupera |
|---|---|
| Se perdió el servidor de la base o se corrompió el disco | Hasta lo último archivado |
| Alguien borró o cambió datos por error | Hasta un instante antes del error. **Lo posterior se pierde para todas las empresas de la base.** Si el daño es de una empresa o de pocas filas, restaura una copia aparte (§6), toma de ahí los datos y corrige sin parar a nadie |
| Cayó la región | Se promueve la réplica de la región de recuperación |
| Ataque que cifró o borró la base y sus copias | La última copia inmutable: hasta 24 h de pérdida |

Antes de restaurar, comprueba si hace falta. Una zona caída no lo necesita: la base conmuta sola a su instancia en espera.

## 4. Procedimiento

1. **Declara el incidente** y anota la hora en UTC del último documento que se pudo emitir. Es `--lost-until` en el paso 5.
2. **Para la API y los procesos en segundo plano.** Nada debe escribir en la base que se abandona ni en la nueva. Las cajas con firma autorizada siguen vendiendo sin conexión.
3. **Recupera la base** en una instancia nueva. No sobrescribas la dañada: puede hacer falta para investigar.
4. **Comprueba hasta dónde llegó.** En AWS lo dice la restauración. En cualquier PostgreSQL:

   ```sql
   SELECT greatest((SELECT max(created_at) FROM fiscal_submissions), (SELECT max("createdAt") FROM pos_sales), (SELECT max(created_at) FROM invoices));
   ```

   Si pediste un instante, es ese. Es `--restored-to` en el paso 5.
5. **Aparta los números fiscales que pudieron salir** (§5). Obligatorio antes de arrancar la API:

   ```bash
   npm run db:after-recovery -- --restored-to 2026-12-23T14:00:00Z --lost-until 2026-12-23T14:06:00Z
   ```

   La imagen `virtex-api-migrate` lo lleva: se ejecuta con ella y con las variables de las migraciones. Añade `--dry-run` para ver antes qué haría.
   Si la causa fue un ataque, cambia también las contraseñas de los roles de la base: `npm run db:role-passwords`, en la misma imagen y con las nuevas en `APP_DB_PASSWORD` y `AI_ENGINE_DB_PASSWORD`. La base restaurada trae las antiguas.
6. **Arranca la API** contra la base nueva y espera a `/api/v1/health/ready`.
7. **Comprueba**: una factura, una venta de caja, y que `fiscal_submissions_backlog` baja.
8. **Avisa a las empresas** (§5.2).
9. **Registra el acta**: horas de cada paso, RPO y RTO medidos, y lo que se perdió.

## 5. Los números fiscales

### 5.1 Por qué no se puede arrancar sin más

El contador de cada rango autorizado vive en la base. Al restaurarla retrocede, pero los comprobantes emitidos en los minutos perdidos ya están en manos del cliente y de la DGII. Sin el paso 5, el siguiente comprobante repetiría un e-NCF. La DGII lo rechazaría por duplicado, y el producto, al consultar por ese e-NCF, encontraría el comprobante perdido y tomaría su veredicto como el del nuevo.

`tools/db/after-recovery.ts` recorre todas las empresas y, en cada rango activo:

- **Adelanta el contador** más allá de lo que la empresa pudo emitir en ese tiempo: el doble de su periodo más intenso de esa duración en los últimos 90 días, más 5.
- **Guarda los números saltados** como números que solo pueden anularse. Ningún comprobante los toma.
- Hace lo mismo con los que estaban libres para reutilizar.
- Los deja de forma que tampoco los emita la versión anterior, si después se revierte.

Es una cota, no una certeza: una empresa que emitiera de golpe mucho más que nunca podría repetir alguno. Si un rango se queda sin números, la herramienta lo dice: esa empresa necesita otro para emitir.

Se puede repetir si se interrumpe: la empresa ya hecha no se toca dos veces.

### 5.2 Qué debe hacer cada empresa

| Qué | Dónde |
|---|---|
| **Volver a registrar lo que emitió en los minutos perdidos.** La DGII lo tiene, con su XML; el producto no | Oficina Virtual de la DGII, para saber cuáles son. El producto no tiene una pantalla para cargar un comprobante propio ya emitido: se registra con un asiento, y se añade a mano al 607 y al IT-1 del período |
| **Decidir sobre los números apartados** | Configuración › Comprobantes fiscales, «Números que no vas a usar». Los que la DGII tenga no se anulan; los demás, sí |
| **Conectar las cajas sin conexión** | Lo que una caja firmó sin conexión llega con su número y se acepta, aunque la base ya no recuerde haberlo reservado |
| **Volver a registrar un rango** autorizado en esos minutos | Configuración › Comprobantes fiscales. Empieza en el primer número sin usar, no en el primero del rango |
| **Pedir de nuevo los e-CF recibidos** en esos minutos | Al proveedor, que tiene el acuse |

Si la caída dura, se puede emitir en papel con una contingencia declarada (Configuración › Comprobantes fiscales).

### 5.3 Una copia lógica (`pg_restore`)

Restáurala sin `--no-owner`, para que cada función conserve el rol con el que debe correr. Si el propietario del esquema se llama de otra forma en el destino, ejecuta `SELECT virtex_let_owner_maintain()` conectado con él. Si no es superusuario, añade `--enable-row-security` a `pg_restore`.

## 6. Una copia restaurada para investigar o recuperar datos sueltos

Una copia de producción **no debe hablar con nadie**: tiene los certificados de los clientes y comprobantes pendientes de envío. Arráncala con `NODE_ENV=test` y `EXTERNAL_EFFECTS=none`, en una red sin salida, y bórrala al terminar.

## 7. Simulacros

| Simulacro | Cada cuánto | Qué prueba |
|---|---|---|
| `tools/db/recovery-drill.sh`, workflow `recovery-drill.yml` | Semanal, y en cada cambio del esquema o de estas herramientas | Destruye un PostgreSQL mientras las cajas venden, justo antes de archivar, que es cuando más se pierde. Lo recupera desde la copia y el archivo, aparta los números, cambia las contraseñas de los roles, arranca la API y vuelve a facturar. El propietario del esquema no es superusuario, como en un proveedor gestionado. También recupera hasta un instante antes de un error humano. Falla si se pasa de un objetivo o si algo no cuadra |
| `tools/db/restore-test.sh` | En cada cambio en CI; mensual sobre producción | Un volcado se restaura completo |
| Recuperación de la celda en AWS | **Trimestral. Pendiente**: requiere las cuentas | Los pasos de §4 con una base del tamaño real, en la misma región y en la de recuperación |

El acta de cada simulacro de CI queda como artefacto de su ejecución. La primera, con lo que mide y lo que no, está en `docs/operacion/actas/2026-12-23-simulacro.md`; ahí se guardan también las de los simulacros con el proveedor.

## 8. Pendiente (requiere las cuentas de AWS)

- Aplicar `deploy/terraform/` y configurar los secretos.
- El primer simulacro trimestral, que mide el RPO y el RTO reales. Hasta entonces son objetivos.
- Decidir quién declara el incidente y quién lo sustituye.
