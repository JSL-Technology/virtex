# Remediación de las auditorías del 13-dic-2026 y pendientes

Este documento cubre dos informes:

- `2026-12-13-auditoria-preparacion-facturacion-RD/INFORME.md`, con los hallazgos A-01…A-08, R-07 y el aviso 607/608.
- `2026-12-13-auditoria-preparacion-facturacion-RD-estandares/INFORME.md`, con los hallazgos F-01…F-10.

Rama: `claude/upbeat-cerf-2wh76w`.

## 1. Estado de los hallazgos de facturación electrónica

| Hallazgo | Estado | Commits | Verificación |
|---|---|---|---|
| F-01, F-02, F-03, F-10, A-03 | Corregido | `06338060` | Pruebas de einvoicing y `verify:ecf` |
| F-04 / A-07 | Corregido | `d4e8676c` | Migración 1790130900000; specs del barrido |
| F-05, A-08 | Corregido | `0c8f8dd1` | Specs del QR v8; las pruebas no salen a la red |
| F-06 | Corregido | `5a85977b`, `0f4a34ab` | Specs de tipo de ingreso y de perfil fiscal |
| F-07 | Corregido | `ad434710`, `0f4a34ab`, `d4e8676c` | `fiscal-regime-environment.spec`; moneda sin valor por defecto (migración 1790130800000) |
| F-08 (aviso 607/608) | Corregido | `8618c135` | Specs de returns |
| A-01, A-02 | Corregido | `009e2128` | Specs de la representación impresa |
| A-04 | Corregido | `d4e8676c` | `einvoicing-environments.spec`; guía `docs/operacion/certificacion-emisor-ecf-RD.md` |
| A-06 | Corregido | `64ac58dd`, `2674300e` | `certificate-vault.spec` (19 pruebas), `signing-key-rotation.integration.spec` (3 pruebas); `ops:rotate-signing-keys` probado contra la base local |
| R-07 | Corregido | `59aa6e7f` | Specs de excise y catálogo; `verify:invoicing` (exit 0); evidencia ISC-01 registrada en `docs/fiscal` |
| **F-09 / A-05** | **Pendiente: requiere a un administrador** | — | `gh api repos/JSL-Technology/virtex/rulesets` devuelve `[]` (13-dic-2026) |

**Qué falta para F-09 / A-05.** Alguien con rol de administrador del repositorio tiene que aplicar el ruleset `.github/rulesets/main.json`, con `tools/ci/apply-branch-ruleset.sh` o desde *Settings → Rules*. Después se comprueba con `gh api repos/JSL-Technology/virtex/rulesets`, que debe listarlo como `active`. Desde esta sesión no se aplicó: es un cambio de configuración del repositorio que necesita permisos de administrador.

## 2. Otros arreglos de esta rama (fuera de los hallazgos, por la regla «sin parches»)

- `17a04bd1`: una única definición de teléfono E.164 válido, con forma canónica (`common/phone/e164.ts`).
- `797be799`: los oyentes del WebSocket ya no se pierden al reconectar. Antes, tras cerrar sesión y volver a entrar, la expulsión forzada (`force-logout`) dejaba de llegar.
- `12536335`: pantalla de edición de borradores (`/invoices/:id/edit`). La factura guarda ahora los términos que se declararon (descuento global, cargo por servicio y retención con excepción), con la migración 1790131100000. `updateDraft` bloquea la fila con `FOR UPDATE` y `PUT` ya no acepta `issue`.
- Commit final de esta rama:
  - sin `as any` en `main.ts` (hook de Swagger tipado), `auth.controller.ts` y `chart-of-accounts.service.ts`;
  - el aviso de verificación en dos pasos llegaba al cliente sin texto, porque se leía un campo inexistente.

## 3. Pendientes registrados (para resolver después)

Ninguno es un hallazgo de las dos auditorías de facturación electrónica. Salieron al revisar el código en busca de soluciones provisionales.

### 3.1 Hoja de cálculo (datasheets): rota de punta a punta

Se empezó a rehacer y se revirtió para no dejar trabajo a medias. Hay que rehacerlo completo:

1. **Las funciones del ERP nunca se registran.** `datasheet-grid.component.ts` llama a `HyperFormula.registerFunction(name, {method, ...})`, pero esa API recibe una *clase* de plugin. Cada llamada lanza un error que el `catch` se traga, y en la hoja toda fórmula del ERP da `#NAME?`.
   - Solución: un `FunctionPlugin` con `implementedFunctions` construido a partir de `GET /datasheets/variables`, registrado con `registerFunctionPlugin` antes de crear el motor.
   - Los valores se guardan en un almacén que el plugin lee, y después de resolverlos se llama a `rebuildAndRecalculate()`.
2. **Claves y formato de los valores no coinciden.** El cliente busca `NAME("a")`, pero el servidor responde bajo `NAME(a)` y con el sobre `{value}|{error}`; el cliente devuelve el sobre tal cual. Además, `refreshData` lee `getData()` (los valores calculados) en lugar de `getSourceData()` (las fórmulas).
3. **Guardar un libro nunca funcionó.** El cliente envía `cells` como array y sin `index`, mientras que `DatasheetSheetInputDto` exige `index` y declara `cells` como `@IsObject()`. El resultado es un 400 en cada guardado.
   - Al actualizar sin `id` de hoja, el servidor crearía una hoja nueva en cada guardado.
   - Falta ordenar `sheets` por `index` en `findOne`.
   - Hace falta una migración: `cells` con valor por defecto `[]` y un CHECK `jsonb_typeof = 'array'` (`NOT VALID`).
4. **La importación desde el ERP está rota.**
   - El cliente espera `{id, nameEn, nameEs, sets}`, pero el servidor envía `{id, set, columns}`.
   - `fetchData` manda un campo `filters` que el servidor rechaza (`forbidNonWhitelisted`).
   - El panel inserta una fórmula `=IMPORTAR_X_Y(...)` que ningún motor conoce.
   - Solución: pedir las páginas de `POST /datasheets/import/data` y escribir los valores en la selección.
5. **Los errores se tragan:** `catchError(() => of([]))` en `datasheet-variables.service.ts` y en `datasheet-import.service.ts`.
6. Las sugerencias de la barra de fórmulas muestran siempre `nameEn` y `descriptionEn`, sea cual sea el idioma. La barra no aplica la fórmula al pulsar Enter.
7. **Licencias (lo decide el negocio, no es técnico):**
   - Handsontable está configurado con `licenseKey: 'non-commercial-and-evaluation'`.
   - HyperFormula se distribuye con GPLv3 o licencia comercial.
   - Para un SaaS comercial hace falta comprar las licencias o sustituir las librerías.

### 3.2 `as any` restantes en el cliente

- Charts del panel: `top-products-chart`, `sales-chart`, `ar-aging-chart`, `invoice-status`, `comparison-chart` y `expenses-chart` (`chartType as any`, `widget.data as any`). Hay que tipar `widget.data` por tipo de widget y el `chartType` con la unión de ECharts.
- `tab-wrapper.component.ts:384`: `(type as any).ɵcmp.inputs`. Se sustituye por `reflectComponentType(type)?.inputs`, la API pública de Angular.
- `login.page.ts:276`: `(err as any)?.status`. Se distingue `HttpErrorResponse` de `DOMException` (WebAuthn).

### 3.3 Otros puntos de la revisión de soluciones provisionales

- Pasar a `vx-fiscal-fields` las plantillas fiscales duplicadas del formulario de cuentas por pagar y del formulario de producto.
- `product-vision`: un `.catch(() => null)` en el embedding oculta los fallos del proveedor.
- `help.service`: un `catch` en `readdir` oculta la falta del directorio de ayuda.

### 3.4 Validadores de identidad de otros mercados (fuera del alcance de RD)

`markets/uy`, `gt`, `ec` y `hn` (`identity.ts`) validan solo el patrón, sin el dígito verificador.

- **Uruguay:** el Decreto 501/1978 (IMPO) solo dice «módulo diez»; no se encontró en una fuente oficial el algoritmo completo con sus pesos.
- **Guatemala, Ecuador y Honduras:** no se investigaron a fondo.

Solo se debe implementar lo que respalde una fuente oficial.

## 4. Verificaciones del cierre

| Comprobación | Resultado |
|---|---|
| tsc de la API, de los specs y del cliente | Pasa |
| Jest de la API | invoices 228/228 · auth y chart-of-accounts 520/520 · common, auth y users 742/742 |
| Jest del cliente | invoices 61/61 · WebSocket y servicios relacionados 55/55 |
| `verify:invoicing` | exit 0, con las comprobaciones nuevas de edición de borradores |
| `check:schema-drift` | Sin deriva |
| i18n | `i18n:build` y `i18n:verify` en verde |
| Jest completo del cliente y todos los `verify:*` en una sola pasada | **No se ejecutaron al cierre**; quedan pendientes antes de fusionar |
