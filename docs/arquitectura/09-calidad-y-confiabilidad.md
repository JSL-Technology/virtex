# 09 · Calidad, confiabilidad y criterios de salida

Decisiones: [ADR-0015](adr/0015-calidad-y-criterios-de-salida.md) y
[ADR-0016](adr/0016-confiabilidad-y-observabilidad.md). Un módulo no está terminado porque sus
pantallas funcionan o porque sus pruebas unitarias pasan.

## 1. Pruebas obligatorias

| Tipo | Qué verifica | Hoy | Destino |
|---|---|---|---|
| Unitarias | Reglas de negocio | Jest en API y clientes | Igual |
| Integración | Base de datos, transacciones, servicios | 369 suites de API contra PostgreSQL real (4.690 pruebas) | Igual, más pruebas de concurrencia en cada transición que contabiliza (patrón SP-07 de la auditoría) |
| Contratos | Compatibilidad entre módulos y APIs | `verify:auth-contract`, `verify:message-params`, contratos en `contracts/` | Esquemas versionados de eventos e integración comprobados en CI; diferencia de OpenAPI que rompe la compatibilidad bloquea |
| E2E | Flujos empresariales completos | Verificadores vivos (`tools/verify/*`): facturación, libro mayor, compras, cobros, activos fijos, tasas de cambio…, como dueño y como `virtex_app` | Más pruebas de navegador (Playwright) de los flujos críticos de cada producto |
| Seguridad | Autorización, aislamiento, vulnerabilidades | `verify:security` (once controles), `verify:rls` (todos los esquemas de la aplicación), `verify:rls-runtime`, `verify:tenancy-migration` (diferencia de permisos de cada migración de tenencia), CodeQL, `verify:dependency-advisories` (SCA de npm y PyPI con umbral) | SAST, análisis de imágenes, DAST, pruebas de penetración ([05 §4](05-seguridad-y-cumplimiento.md)) |
| Rendimiento | Latencia, concurrencia, throughput | Una prueba ligera manual (auditoría, familia PLTA) | Escenarios versionados con presupuestos por endpoint, ejecutados en cada versión |
| Carga | Comportamiento bajo demanda alta | — | Volúmenes reales (≥ 1 M de líneas de asiento, ventas de un día de una cadena) antes de cada lanzamiento |
| Estrés | Más allá de la capacidad normal | — | Punto de saturación de una celda conocido y documentado |
| Resiliencia | Fallos de dependencias e infraestructura | — | Caída de Redis, de la réplica, del plano de control y del IdP con el comportamiento esperado probado |
| Recuperación | Restauración y continuidad | — | Ejercicio de restauración medido ([06 §8](06-infraestructura-y-operacion.md)) |
| Arquitectura | Fronteras y dependencias | `verify:boundaries`, `verify:table-owners`, `verify:file-size`, `verify:country-neutrality`, `verify:tenant-scope`, `verify:boot`, `verify:architecture-docs`, `verify:advertised-products` | Metas por fase ([03 §5](03-dominios-y-contextos.md)) y reglas nuevas (entidades como respuesta, SDK fuera de adaptadores) |

Ninguna prueba se desactiva para pasar la integración. Una prueba que falla se arregla o se corrige
el código.

## 2. Criterios de salida de un módulo o capacidad

Una capacidad se publica cuando cumple **todos**:

1. **Funcional**: sus reglas probadas en unitarias e integración, y su flujo en un verificador vivo
   o una prueba E2E.
2. **Integridad**: los importes y el inventario cuadran (asientos balanceados y conciliados con el
   subledger); las transiciones de estado resisten la concurrencia.
3. **Seguridad**: permisos declarados y probados (incluido el 403), aislamiento probado como
   `virtex_app`, step-up donde el permiso es sensible.
4. **Recuperación**: sus datos están en las copias y su restauración está cubierta por el ejercicio.
5. **Observabilidad**: trazas, métricas y registros con el identificador de correlación; alertas para
   sus fallos conocidos.
6. **Localización**: declarada en la cobertura de cada mercado; neutral en el núcleo.
7. **Documentación**: el capítulo de este plan que la toca, actualizado en el mismo commit.
8. **Puertas**: todas en verde.

## 3. Objetivos de confiabilidad

Objetivos de ingeniería, **no** promesas comerciales. Un SLA se ofrece solo con meses de medición
que lo respalden.

| Indicador | Objetivo inicial |
|---|---|
| Disponibilidad de las aplicaciones principales | 99,95 % |
| Disponibilidad de las operaciones críticas del POS | 99,95 % (más la operación sin conexión) |
| RPO de los servicios críticos | ≤ 5 minutos |
| RTO de los servicios críticos | ≤ 60 minutos |
| Trazabilidad de las operaciones financieras | 100 % |
| Aislamiento entre tenants en las pruebas de seguridad | 100 % |
| Restauraciones verificadas | 100 % de los ejercicios programados |

Cada SLO tiene su indicador medido (SLI), su ventana (28 días), su presupuesto de error y una
política: con el presupuesto agotado, las versiones de ese servicio se limitan a correcciones de
confiabilidad.

## 4. Criticidad por dominio

| Nivel | Servicios | RPO | RTO |
|---|---|---|---|
| 0 | Autenticación, venta en el POS, emisión y transmisión fiscal | ≤ 5 min (cero para lo emitido ante la autoridad) | ≤ 30 min |
| 1 | Contabilidad, inventario, compras, cobros, tesorería | ≤ 5 min | ≤ 60 min |
| 2 | Nómina, flujos, notificaciones | ≤ 15 min | ≤ 4 h |
| 3 | Reportes, analítica, IA | ≤ 24 h | ≤ 24 h |

Los valores definitivos se fijan con la medición de los ejercicios de restauración y se registran
en un ADR.

## 5. Observabilidad

- **OpenTelemetry** en la API, los workers y el motor de IA: trazas W3C de punta a punta (petición,
  cola, outbox, webhook), métricas y registros estructurados con el identificador de traza.
- **Tableros** por producto y servicio; **alertas** con responsable, severidad y runbook;
  **presupuestos de error** visibles para el equipo que despliega.
- Hoy hay métricas Prometheus (`metrics`, `prom-client`) e identificador de petición
  (`shared/observability/request-id.ts`); faltan trazas y alertas.

## 6. Ejercicios

Simulacros de incidente y de restauración al menos dos veces al año, con el resultado y las
acciones correctivas registradas.
