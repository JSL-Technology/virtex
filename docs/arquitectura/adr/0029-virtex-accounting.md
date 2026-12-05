# ADR-0029 · VIRTEX Accounting: producto para firmas contables, con acceso delegado multicliente

**Estado:** Aceptada · 2026-11-30
**Decide:** responsable del producto (el producto y su lugar en el catálogo); dirección técnica (el diseño, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0025](0025-marco-de-producto-vertical.md), [ADR-0027](0027-prioridad-de-los-verticales.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0007](0007-autorizacion.md), [ADR-0018](0018-datos-analitica-e-ia.md), [15](../15-productos-verticales.md), [02](../02-tenencia-y-datos.md)

## Contexto

El responsable del producto pidió incorporar un producto para firmas contables. Su público:
- firmas de contadores públicos autorizados;
- despachos independientes;
- outsourcing contable;
- asesoría fiscal;
- auditoría;
- consultoras financieras;
- departamentos externos de contabilidad que llevan varias empresas.

Una firma administra muchos clientes. Lleva la contabilidad de empresas distintas, prepara sus
impuestos y sus nóminas, controla vencimientos, revisa documentos y entrega informes. Además gestiona
su propia operación: capta clientes, presta servicios, factura honorarios y mide su rentabilidad.

VIRTEX ya tiene buena parte de lo que ese trabajo usa:

| Lo que la firma hace | Lo que existe |
|---|---|
| Contabilidad por empresa | Contabilidad multiempresa; plan de cuentas por mercado; asientos; estados financieros; cierres; consolidación |
| Impuestos | Impuestos por mercado; reportes DGII y su presentación con acuse (`fiscal_report_filings`) |
| Comprobantes | Facturación electrónica por el outbox y los constructores de cada mercado |
| Nómina | Nómina dominicana con TSS y su contabilización |
| Bancos | Conciliación bancaria con clasificador y piloto automático (`reconciliation`) |
| Clientes y oportunidades | Prospectos, oportunidades, actividades y cotizaciones (`sales`) |
| Trabajo y tiempos | Proyectos, tareas y partes de horas (`projects`) |
| Documentos | Carpetas y archivos por empresa (`documents`), correo entrante (`inbound-mail`) |
| Flujos y aprobaciones | Políticas de aprobación (`workflows`) y motor de flujos (`workflow-engine`) |
| Portal | Portal del cliente y casos (`customer-service`) |
| Auditoría | Registro de cambios y de accesos; ajustes propuestos con su evidencia (`audit`) |
| Lectura de documentos | Captura de facturas de proveedor por OCR (`bill-capture`) |
| Indicadores | BI y analítica; IA asistida |

**Lo que no existe:**
- **Acceso delegado.** Una firma no puede actuar en la empresa de un cliente sin ser miembro de
  ella. Ser miembro sería un acceso pleno y sin alcance, imposible de auditar como tal.
- **Gestión multicliente.** Falta una cartera con el calendario, las tareas y los vencimientos de
  todos los clientes.
- **Contratos de servicio y honorarios**, incluida la facturación recurrente.
- **Papeles de trabajo de auditoría.**
- **Revisión con segregación de funciones:** preparar, revisar y aprobar.
- **Calendario de obligaciones** por mercado y por empresa.
- **Gestión documental completa:** versiones, retención y solicitudes de documentos.
- **Firma electrónica.**

## Decisión

1. **VIRTEX Accounting es un producto vertical del catálogo** (`accounting`), en `planned` hasta
   que existan sus capacidades, sus pruebas y sus criterios de lanzamiento
   ([ADR-0025](0025-marco-de-producto-vertical.md)).
   - Tiene su módulo de dominio, `practice` (la gestión de la firma), y su aplicación (`accounting.`).
   - Coordina por contrato contabilidad, impuestos, nómina, tesorería, documentos, flujos, CRM,
     analítica e IA. Nunca mantiene copias de sus datos.
   - No es una edición de Retail ni un módulo del Workspace.
2. **La firma es una organización cliente de VIRTEX**, como cualquier otra. Contrata Accounting con
   un plan. Sus datos propios viven en su tenant: prospectos, contratos de servicio, tareas, horas,
   honorarios, su equipo y su rentabilidad.
3. **Cada cliente de la firma conserva su empresa en su propio tenant.** Los libros, los documentos y
   los permisos son del cliente.
   - Cambiar de firma es revocar un acceso y conceder otro, nunca mover datos.
   - Si el cliente no tiene cuenta, la firma crea su empresa en su nombre, en un tenant propio del
     cliente, e invita a su propietario. Hasta que este acepte, la firma actúa con un acceso
     delegado, no como dueña.
4. **Acceso delegado**, una capacidad compartida con dueño en `identidad`. Es una concesión
   firma → empresa del cliente que es:
   - **explícita**: la otorga el propietario o un administrador de la empresa del cliente, o la
     acepta si la propone la firma;
   - **acotada**: por módulo y por acción (contabilidad, impuestos, documentos, nómina, tesorería;
     lectura o escritura), y opcionalmente por período;
   - **con vigencia y revocable** en cualquier momento, por el cliente o por la firma. Al revocarse,
     el acceso cesa en la siguiente petición;
   - **auditada**: quién la concedió, quién la aceptó y cada cambio. Cada acceso de un miembro de la
     firma queda en el registro de auditoría de la empresa del cliente, con la concesión que lo
     permitió;
   - **asignada**: dentro de la firma, solo actúan en un cliente los miembros asignados a él. Su
     permiso efectivo es la intersección del alcance concedido y de su rol en la firma;
   - **nunca automática**: administrar un cliente no da acceso a otro.

   Se resuelve en `ActiveTenantGuard` como una vía de pertenencia más, junto a `user_organizations`.
   La petición actúa con el contexto de la empresa del cliente, así que su aislamiento por filas
   sigue intacto.
5. **Licencia de la firma.**
   - La suscripción `accounting` de la firma cubre su trabajo en las empresas de sus clientes, dentro
     del alcance concedido. El cliente no necesita contratar Accounting.
   - Los límites del plan son:
     - la licencia base;
     - los usuarios internos;
     - las empresas administradas;
     - los módulos adicionales;
     - el almacenamiento;
     - el procesamiento documental y las automatizaciones;
     - el portal;
     - las integraciones.
   - No se cobra solo por usuario.
   - `ProductAccessGuard` decide la petición de un miembro de la firma en la empresa de un cliente
     con la suscripción de la firma y el alcance de la concesión.
6. **Gestión multicliente real.**
   - La cartera de la firma es un modelo de lectura en su propio tenant. Muestra:
     - el calendario fiscal consolidado;
     - las tareas pendientes de todos los clientes;
     - los documentos que faltan;
     - las declaraciones por preparar o por aprobar;
     - los cierres atrasados;
     - las obligaciones vencidas;
     - el rendimiento del equipo.
   - La alimentan los eventos (outbox) de cada empresa cliente, limitados al alcance concedido.
   - Nunca es una consulta que cruce tenants ni que salte el aislamiento.
7. **Revisión por pares, segregación de funciones y auditoría son fundamentales**, no complementos.
   - Preparar, revisar y aprobar los hace siempre gente distinta.
   - Un período cerrado queda bloqueado.
   - Cada revisión deja su rastro.
8. **La IA asiste y no decide** ([ADR-0018](0018-datos-analitica-e-ia.md)).
   - Puede leer documentos, extraer datos, sugerir clasificaciones, detectar anomalías y duplicados,
     alertar de vencimientos y preparar borradores.
   - No contabiliza, no presenta declaraciones ni aprueba nada sin la autorización y la revisión que
     el flujo exige.
9. **República Dominicana primero**, sin limitar la arquitectura a ella.
   - Cubre ITBIS, retenciones, ISR, anticipos, comprobantes y e-CF, los reportes de la DGII, la
     nómina y la TSS, la conciliación fiscal-contable y los plazos de presentación.
   - Cada declaración conserva la evidencia de su presentación y de su aceptación.
   - Lo regulatorio se **verifica con especialistas fiscales dominicanos**. Un formulario que
     parece correcto no basta.
10. **Lugar en la prioridad:** quinto, después de Real Estate
    ([ADR-0027](0027-prioridad-de-los-verticales.md)), hasta que el responsable del producto lo
    fije.

## Consecuencias

- Es el producto que más reutiliza. Su camino crítico es el acceso delegado y la cartera, no la
  contabilidad.
- El acceso delegado es una capacidad de seguridad de primer orden. Se prueba como `virtex_app`:
  - un miembro no asignado no entra;
  - una concesión revocada deja de valer en la petición siguiente;
  - el alcance limita cada ruta;
  - cada acceso queda auditado en la empresa del cliente.
- Las capacidades nuevas que pide, cada una con su dueño, sirven también a otros: la gestión
  documental completa, la firma electrónica, la revisión con segregación y el calendario de
  obligaciones. La facturación recurrente ya la pide Estate.

## Estado en el código

- `accounting` en `PRODUCT_CODES` (`@virtex/shared/types`) y en el catálogo como `planned`
  (`AccountingProductCatalog1789925000000`). Su reversión se niega mientras un plan o una
  suscripción lo nombren.
- Su definición en `PRODUCT_DEFINITIONS`: los módulos `plataforma`, `identidad`, `configuracion`,
  `contabilidad`, `finanzas`, `ventas`, `compras`, `rrhh`, `reportes` e `inteligencia`, y las nueve
  capacidades que requiere.
- Las cinco capacidades nuevas en `SHARED_CAPABILITIES`, cada una con su dueño:

  | Capacidad | Dueño | Estado | Evidencia o lo que falta |
  |---|---|---|---|
  | Acceso delegado | `identidad` | falta | Hoy solo hay pertenencia, que da todo o nada |
  | Gestión documental | `configuracion` | parcial | Carpetas y archivos (`documents`), correo entrante; faltan versiones, retención y solicitudes |
  | Firma electrónica | `plataforma` | falta | — |
  | Revisión y aprobación | `configuracion` | parcial | Políticas de aprobación (`workflows`); falta la segregación preparar/revisar/aprobar como regla y su rastro |
  | Calendario de obligaciones | `ventas` | parcial | Presentaciones con acuse (`fiscal_report_filings`); faltan los vencimientos por mercado y empresa |

- Ya requeridas por otros, y que Accounting también pide: la facturación recurrente (falta), el
  costeo por proyecto (parcial), el portal del cliente y la facturación electrónica (disponibles).

Nada del producto existe todavía: ni el módulo `practice`, ni la aplicación, ni el acceso
delegado. La matriz de [15 §4](../15-productos-verticales.md) lo muestra.

## Cómo se verifica

- `product-catalog.spec.ts` y la matriz de [15 §4](../15-productos-verticales.md): sus capacidades
  y su estado.
- Al construirse, un verificador del acceso delegado por HTTP, como `virtex_app`, con las cuatro
  pruebas de arriba.
