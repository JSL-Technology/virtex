# 11 · Datos, analítica e IA

Decisión: [ADR-0018](adr/0018-datos-analitica-e-ia.md). La analítica no ejecuta consultas pesadas
sobre las tablas transaccionales de producción, y la IA asiste y recomienda pero no ejecuta
operaciones críticas.

## 1. Estado actual

| Elemento | Estado |
|---|---|
| Informes operativos | Sobre la base transaccional: estados financieros, balanza, auxiliares, antigüedad de saldos (`financial-reporting`, `reports`) |
| Analítica | Tabla de hechos `analytical_ledger_facts`, con RLS, que la base mantiene al día en la misma transacción que cambia el libro (ADR-0042); `analytical-reporting`, `bi`, `dashboard` |
| Calidad de datos | Detección de duplicados por contrato (`contracts/data-quality`) |
| IA | Motor en Python con rol de base propio (`apps/ai-engine`), propuestas que una persona revisa (`proposed_audit_adjustments`, sugerencias de duplicados), presupuesto de IA por empresa |

## 2. Plataforma de datos

```text
PostgreSQL de cada celda ──(captura de cambios por replicación lógica)──▶ zona de ingesta
   ──▶ modelo analítico (hechos y dimensiones por dominio) ──▶ almacén analítico
   ──▶ tableros, informes programados, exportaciones, previsión de demanda
```

| Regla | Detalle |
|---|---|
| Separación | Ninguna carga analítica pesada contra la base de producción; las réplicas de lectura sirven a los informes operativos |
| Aislamiento | Cada fila conserva su empresa legal; el acceso analítico aplica el mismo modelo de autorización (filtros por empresa y sucursal) |
| Calidad | Reglas por conjunto de datos (completitud, unicidad, conciliación con el mayor) con alertas |
| Linaje | De cada indicador a sus tablas de origen y transformaciones |
| Consolidación | Entre empresas y monedas, con las mismas reglas del dominio Finance (NIIF 10, NIC 21), nunca una reimplementación |
| Retención | La de los datos de origen ([02 §11](02-tenencia-y-datos.md)) |

Lo que la primera versión de Retail necesita (ventas por sucursal, rentabilidad por producto,
inventario y caja) se sirve con informes operativos sobre réplicas; el almacén analítico entra
cuando el volumen lo justifique, con este diseño.

## 3. Inteligencia artificial: límites

| La IA puede | La IA no puede |
|---|---|
| Sugerir, clasificar, extraer, conciliar, prever, explicar | Contabilizar o modificar asientos |
| Proponer un ajuste, un pago, una orden de compra | Aprobar pagos, emitir comprobantes fiscales o ejecutar operaciones críticas |
| Leer los datos que el usuario que la invoca puede leer | Leer más de lo que ese usuario puede leer |

Cada propuesta de la IA es un documento con su procedencia (modelo, datos usados, momento) que una
persona con el permiso correspondiente acepta o rechaza, y queda auditada. El costo se limita con el
presupuesto por empresa.
