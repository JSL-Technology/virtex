# Remediación de los hallazgos de la auditoría del 13-dic-2026

Rama `claude/peaceful-heisenberg-ssuhsd` (PR #205). Cada corrección ataca la causa, no el síntoma, y
queda fijada por pruebas que fallarían si el defecto volviera.

| Hallazgo | Severidad | Estado | Commit |
|---|---|---|---|
| I-01 — ITBIS de la factura ≠ ITBIS del e-CF | ALTO | Corregido | `ecd0daed` |
| I-02 — CI de `main` en rojo | ALTO | Corregidos los 3 pasos. El ruleset sigue **sin aplicar** (requiere un administrador) | `c8ecab98` |
| I-03 — `storage_pending_deletions` sin clasificar | MEDIO | Corregido | `c8ecab98` |
| I-04 — El comprador sin correo ni contacto | BAJO | Corregido | `afdff802` |
| I-05 — `ActividadEconomica` tomada de `industry` | BAJO | Corregido | `afdff802` |

## I-01 — Una sola fuente de verdad para los montos

**Causa.** Dos cálculos del mismo impuesto:
- El motor de facturación (`computeDocument`) redondea el ITBIS por línea y suma las líneas.
- El generador del XML lo recalculaba por grupo de tasa sobre las bases sumadas.

**Corrección.**
- `EcfXmlBuilderService` declara el ITBIS que la venta registró en cada línea (`itbisMonto`) y lo suma por grupo. Rechaza una línea cuyo ITBIS se aparte más de un centavo de base × tasa (`einvoicing.do.line_itbis_does_not_follow_from_line`). El centavo es lo que puede dejar la última devolución parcial de una línea en el POS.
- En moneda extranjera, el ITBIS de cada línea se convierte con su línea. El total en pesos es el total del documento convertido.
- `assertDeclaresTheSale` (adaptador DGII) rechaza **antes de firmar** un e-CF cuyo `MontoTotal` o `TotalITBIS` difiera de los de la factura (`einvoicing.do.declared_amounts_differ_from_sale`).
- `EcfValidatorService` compara los pagos con el total en la moneda en que están expresados. Antes convertía los pagos y los comparaba con una suma de líneas convertidas una a una, y esa diferencia crece con el número de líneas.
- Las ventas y devoluciones del POS pasan al e-CF el ITBIS que cobró la caja en cada línea.

**Pruebas.**
- `invoice-ecf-amounts.property.spec.ts` encadena el motor real, el adaptador real, el generador real y el XSD oficial. Recorre 300 canastas con semilla fija (DOP y USD, descuentos de línea y de documento, 18 %, 16 %, exento, propina) y exige igualdad exacta de total e ITBIS.
- La misma prueba incluye el caso del informe (40 × RD$12,25 → 578,40) y el rechazo de una línea con ITBIS ajeno.

## I-02 / I-03 — CI

- **Tokens.** Se sustituyen `--border-danger`, `--surface-danger-subtle` y `--vx-space-4`, inexistentes, por los tokens del sistema `--error-border`, `--error-surface` y `--space-4`.
- **RLS.** `storage_pending_deletions` se clasifica como fontanería global, con el motivo documentado en `tenant-table-classification.ts`.
- **Fronteras.** Las aserciones sobre DTO de identidad salen de `common/phone/e164.spec.ts` y pasan a `auth/dto/phone-fields.spec.ts`. El total vuelve a 1095, igual a la línea base.
- **Pendiente.** Aplicar `.github/rulesets/main.json` en GitHub para que ningún PR se fusione sin «CI required» en verde. Es la causa de fondo de I-02 y requiere permisos de administrador.

## I-04 / I-05 — Partes del comprobante

- El envío fiscal carga el cliente de la factura. El e-CF incluye `CorreoComprador` y `ContactoComprador` (nombre / teléfono) en los tipos cuyo XSD los admite.
- Nuevo campo opcional del perfil fiscal dominicano, `actividadEconomica`: la actividad registrada en el RNC. `ActividadEconomica` sale de ahí y nunca de `industry`.
- Las pruebas de `dgii-adapter-parties.spec.ts` usan el generador real y el XSD oficial.

## Verificación ejecutada

| Verificación | Resultado |
|---|---|
| `tsc` (aplicación) | Sin errores |
| Jest: einvoicing, invoices, pos, markets, organizations, auth, common, i18n, shared | 197 suites, 2700 pruebas, todas pasan |
| `verify:ecf`, `verify:invoicing`, `verify:markets`, `verify:fiscal-identity`, `verify:rls`, `verify:boundaries`, `i18n:verify` | Todos pasan |
| `lint:design-system` | Sin tokens indefinidos; WCAG 2.1 150/150 |

## Fuera de esta remediación

Estas son funcionalidades nuevas, no defectos:
- RST (Ley 30-26).
- IR-1 e IR-18.
- La licencia comercial de Handsontable.

Requieren confirmación normativa o una decisión de negocio, y quedan como la siguiente fase de la hoja de ruta (§18 del informe).
