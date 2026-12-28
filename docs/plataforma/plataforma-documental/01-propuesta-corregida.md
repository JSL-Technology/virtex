# Plataforma documental — propuesta corregida

**Estado:** `planned` · Propuesta · 2026-12-28 · Decisión registrada en [ADR-0048](../../arquitectura/adr/0048-plataforma-documental.md) (propuesta).

Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir nada, con 18 cambios y 10 adiciones aplicados en su sitio. Cada uno queda marcado:

- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.
- **➕ Adición An**: algo que la propuesta no tenía.
- **🔗**: dónde se une con la API Platform y con Business Network.

La justificación completa está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md), con la lista de las 103 líneas del original que cambiaron. La propuesta venía en texto plano: aquí se le dan títulos, tablas y bloques de código, sin tocar una palabra.

**[PC]** marca lo que hay que verificar con contador o abogado local.

---

> ✎ **Corrección C18 — Restos de la conversación.** La primera línea pedía calificar la propuesta: la nota está en [02](02-cambios-y-justificacion.md#la-nota). Se quitan además 24 pies de imágenes de otros productos, los contadores de citas («+1», «+2», «+3») y el botón «Enviar respuestas». Ver [cambio 18](02-cambios-y-justificacion.md#c18).

**Propuesta de arquitectura empresarial para el sistema de plantillas de tu ERP**

Mi recomendación es construir un Document Management & Generation Platform, una plataforma centralizada de gestión y generación documental, integrada con todos los módulos del ERP.

No diseñaría simplemente una pantalla para subir plantillas HTML y generar PDF. Diseñaría una infraestructura documental con capacidades similares a las de SAP, Oracle NetSuite y Odoo, pero con una arquitectura moderna, modular, multiempresa, segura y preparada para crecer.

Y dado que indicas que el costo no es una limitación, no optimizaría esta solución para desarrollar lo mínimo posible. La optimizaría para:

- Escalabilidad a largo plazo.

- Seguridad empresarial.

- Integridad documental.

- Flexibilidad de personalización.

- Multiempresa y multitenancy.

- Trazabilidad y auditoría.

- Rendimiento y disponibilidad.

- Compatibilidad con múltiples formatos.

- Integración con todos los módulos presentes y futuros del ERP.

- Facilidad de mantenimiento y evolución.

Mi propuesta es que esta plataforma sea un subsistema transversal del ERP, no una funcionalidad aislada de Ventas o del repositorio de archivos.

## 1. Arquitectura funcional: separación de responsabilidades

Primero establecería seis dominios funcionales independientes.

Enterprise Document Platform

Plataforma documental centralizada del ERP

1. Document Management

Gestión de archivos y documentos empresariales.

Contratos, soportes, archivos adjuntos, documentos recibidos.

2. Template Management

Administración de plantillas y versiones.

Diseños, formatos, variables, componentes y publicación.

3. Output Management

Determinación de formatos y distribución.

Reglas, asignaciones, impresión, correo y canales.

4. Document Generation

Generación y procesamiento.

HTML, PDF, DOCX, XLSX y procesamiento masivo.

5. Document Archive

Archivo, conservación e integridad.

Documentos emitidos, versiones históricas y retención.

6. Governance & Security

Seguridad, permisos, auditoría y cumplimiento.

Políticas, segregación, validaciones y trazabilidad.

La distinción fundamental es que estos dominios comparten infraestructura, pero no comparten indiscriminadamente sus responsabilidades.

Por ejemplo, una plantilla publicada y una factura generada son dos recursos diferentes, aunque ambos tengan un archivo físico almacenado.

## 2. Ubicación de los módulos en la interfaz

Mantendría la organización que ya tienes, pero ampliaría la arquitectura de navegación.

Esta sería mi propuesta:

#### Estructura del ERP

MI TRABAJO

- Inicio

- Aprobaciones

- Mis tareas

DOCUMENTOS

- Todos los documentos

- Documentos generados

- Documentos compartidos

CONFIGURACIÓN › DOCUMENTOS Y ENVÍO

Diseño de documentos

Diseños, versiones, pruebas y publicación

- Qué diseño usa cada documento

- Piezas comunes: encabezado, pie y condiciones

- Conservación

> ✎ **Corrección C1 — Una sección de Ajustes, no ocho entradas de menú.** Decía además «Archivo histórico», «Reglas de salida documental», «Configuración de impresión», «Políticas de conservación», «Configuración de documentos», «Flujos de trabajo» y «Ejecuciones». Un documento emitido no se muda a un archivo: es un filtro de «Documentos generados». Flujos y ejecuciones ya existen en VIRTEX, para todos los procesos. Y se entra por el tipo de documento («Factura»), que es lo que la persona busca, no por «Plantillas». Ver [cambio 1](02-cambios-y-justificacion.md#c1).

Hay una decisión de diseño importante: no pondría todo dentro de una pantalla gigante de «Plantillas».

Tendría una sección central de gestión, con subsecciones específicas, pero sin convertir cada característica interna en un elemento innecesario del menú lateral.

## 3. Gestión de plantillas: funcionalidad completa

Este sería uno de los módulos principales.

### 3.1 Catálogo de plantillas

La pantalla principal debería tener:

- Buscador.

- Filtros por módulo.

- Filtros por tipo de documento.

- Filtros por estado.

- Filtros por empresa.

- Ordenamiento.

- Paginación.

- Acciones masivas autorizadas.

La tabla tendría esta estructura:

| Plantilla | Módulo | Versión | Estado |
|---|---|---|---|
| Factura corporativa | Ventas | 3 | Publicada |
| Factura internacional | Ventas | 2 | Publicada |
| Cotización estándar | Ventas | 1 | Publicada |
| Orden de compra | Compras | 4 | Publicada |
| Recibo de pago | Tesorería | 2 | Borrador |

Acciones:

- Ver.

- Editar borrador.

- Duplicar.

- Probar.

- Publicar.

- Consultar historial.

- Archivar.

No permitiría editar directamente una versión publicada.

### 3.2 Creación de plantillas

Ofrecería tres maneras de crear una plantilla:

Desde una plantilla prediseñada

Recomendado

El usuario selecciona un diseño proporcionado por el ERP y lo personaliza.

Desde cero El usuario avanzado construye un diseño utilizando HTML/CSS y el catálogo de variables permitido.

Importar una plantilla Permite incorporar formatos compatibles, por ejemplo DOCX, sujeto a validación y conversión o procesamiento por su motor correspondiente.

> ✎ **Corrección C15 — Importar un DOCX es una etapa aparte.** Un DOCX no se convierte en un diseño HTML sin perder cosas: necesita su propio motor, su propio análisis de seguridad y una licencia de pago para tablas con imágenes o HTML. Se ofrece al final, para cartas y contratos, no para facturas. Ver [cambio 15](02-cambios-y-justificacion.md#c15).

La creación debería ser un asistente por etapas:

- Información general.

- Tipo de documento.

- Selección del motor y formato.

- Diseño y variables.

- Configuración de impresión.

- Prueba y validación.

- Publicación.

### 3.3 Editor visual

Esta es una inversión que considero importante si quieres competir con ERPs consolidados.

Ofrecería dos modos:

#### Modo visual

Para usuarios administrativos:

- Arrastrar logo.

- Insertar datos de la empresa.

- Insertar datos del cliente.

- Agregar tabla de productos.

- Insertar subtotal e impuestos.

- Cambiar tipografías.

- Cambiar colores.

- Ajustar márgenes.

- Configurar encabezados y pies de página.

#### Modo avanzado

Para desarrolladores y diseñadores:

- HTML.

- CSS.

- Variables.

- Condiciones.

- Iteraciones.

- Componentes reutilizables.

- Configuración de páginas.

Ambos modos deben utilizar la misma representación interna de la plantilla, siempre que el editor visual pueda expresar esas características.

No permitiría que el modo visual sobrescriba código avanzado que no sabe interpretar.

> ➕ **Adición A2 — Los bloques que exige la autoridad no se pueden quitar.** Un comprobante fiscal tiene partes obligatorias: identificación de las dos partes, número y tipo, código de seguridad, QR, leyendas. Las declara el mercado (`markets/<cc>/documents.ts`), no el diseño. El editor las enseña con un candado: se pueden mover y dar estilo, no borrar ni cambiar su texto. Publicar un diseño sin ellas falla. Ver [adición 2](02-cambios-y-justificacion.md#a2).

> ➕ **Adición A3 — El idioma es del documento, no del diseño.** Un diseño sirve para todos los idiomas: sus rótulos son claves del catálogo, y los textos propios de la empresa se escriben en cada idioma que use. El documento sale en el idioma de quien lo recibe ([ADR-0028](../../arquitectura/adr/0028-idioma-por-pais.md)). Ver [adición 3](02-cambios-y-justificacion.md#a3).

## 4. Motor de plantillas: arquitectura técnica

Aquí está el núcleo de la propuesta.

No desarrollaría un lenguaje de plantillas propio desde cero. Utilizaría tecnologías existentes, pero construiría una capa de abstracción propia para que puedas cambiar el motor en el futuro.

### 4.1 Arquitectura del motor

Business Context Provider

Obtiene datos autorizados de la transacción

Template Resolver

Selecciona plantilla y versión según las reglas

Template Compiler

Valida variables, estructura y dependencias

Rendering Adapter

HTML

DOCX

XLSX

Output Renderer

PDF, HTML, XLSX y otros resultados

Immutable Document Storage

Almacenamiento y registro histórico

### 4.2 Tecnologías recomendadas

| Componente | Elección propuesta |
|---|---|
| Motor de variables | Handlebars con configuración restrictiva (el que ya usa VIRTEX) |
| HTML/CSS | Estándares web |
| PDF | Chromium aislado mediante Puppeteer (el que ya usa VIRTEX), en un proceso aparte |
| DOCX | En la última etapa; motor por decidir con su licencia a la vista |
| XLSX | ExcelJS (ya presente), para exportar datos en el servidor; no es una plantilla |
| Editor visual | Editor basado en bloques y componentes |
| Metadatos | PostgreSQL |
| Archivos | Amazon S3 o almacenamiento S3 compatible |
| Colas | BullMQ sobre Redis para los trabajos; RabbitMQ solo para los eventos entre módulos |
| Caché | Redis |
| Observabilidad | OpenTelemetry |

Estas son elecciones de arquitectura, no requisitos universales. Particularmente, evaluaría el motor DOCX y XLSX mediante pruebas de compatibilidad antes de comprometer el formato de las plantillas.

> ✎ **Corrección C3 — Nunjucks queda descartado.** Su documentación dice que «does not sandbox execution so it is not safe to run user-defined templates» ([mozilla.github.io](https://mozilla.github.io/nunjucks/api.html)). Es justo lo que haría falta. Handlebars ya está en VIRTEX, no ejecuta expresiones y desde la versión 4.6 impide llegar a los prototipos ([handlebarsjs.com](https://handlebarsjs.com/api-reference/runtime-options.html)). Ver [cambio 3](02-cambios-y-justificacion.md#c3).

> ✎ **Corrección C5 — La cola de trabajos ya existe y no es RabbitMQ ni Kafka.** Decía «RabbitMQ o Kafka». [ADR-0022](../../arquitectura/adr/0022-rabbitmq-broker-inicial.md) ya lo decidió: un trabajo interno no es un evento de integración. Generar un PDF es un trabajo, y va por BullMQ, como el correo y los informes de IA. Ver [cambio 5](02-cambios-y-justificacion.md#c5).

> ➕ **Adición A8 — Un PDF accesible y conservable.** Los PDF salen etiquetados, para que un lector de pantalla los lea (Puppeteer ya lo hace por omisión), y con su título y su idioma. Ese PDF no es PDF/A, el formato de archivo a largo plazo: si la conservación legal lo pide **[PC]**, hace falta un paso de conversión y otro de validación. Ver [adición 8](02-cambios-y-justificacion.md#a8).

### 4.3 Una decisión de seguridad innegociable

Las plantillas no deben poder ejecutar código arbitrario en el servidor.

No expondría objetos completos del ERP al motor.

En lugar de esto, utilizaría un contexto de datos explícito:

```json
{
  "document": {
    "number": "F-000125",
    "date": "2026-12-07",
    "currency": "DOP"
  },
  "customer": {
    "name": "Empresa de ejemplo",
    "tax_id": "101000000"
  },
  "items": [],
  "totals": {
    "subtotal": { "amount": "10000.00", "currency": "DOP" },
    "tax": { "amount": "1800.00", "currency": "DOP" },
    "total": { "amount": "11800.00", "currency": "DOP" }
  },
  "company": {
    "name": "Empresa emisora"
  }
}
```

El motor recibe exclusivamente los campos que necesita.

> ✎ **Corrección C13 — Los importes viajan con su moneda y ya redondeados.** Eran números sueltos. El documento ya calculó y redondeó sus importes una vez ([ADR-0030](../../arquitectura/adr/0030-documento-emitido-inmutable-y-redondeo-unico.md)): el diseño los presenta y no vuelve a sumar nada. Cuántos decimales y qué separadores se usan lo decide el escritor de importes de la plataforma, el mismo para el PDF, el correo y la pantalla. Ver [cambio 13](02-cambios-y-justificacion.md#c13).

Esto previene que una plantilla pueda acceder a contraseñas, sesiones, información de otros clientes o funciones internas del ERP.

Además, aplicaría:

- Sandbox de renderizado.

- Restricciones de red saliente.

- Bloqueo de acceso al sistema de archivos.

- Límites de CPU y memoria.

- Tiempo máximo de ejecución.

- Límites de tamaño de salida.

- Restricciones de recursos externos.

- Validación y sanitización de HTML.

- Control de dependencias y recursos gráficos.

Para la generación de PDF utilizaría procesos aislados, con contextos de ejecución independientes y sin credenciales de producción.

> ✎ **Corrección C4 — Puppeteer, en su propio proceso, y con el aislamiento puesto en el contenedor.** Citaba Playwright. VIRTEX ya genera sus PDF con Puppeteer, que controla el mismo Chromium: cambiarlo no aporta nada. Lo que sí cambia: JavaScript apagado, solo recursos incrustados (`data:`), un contexto nuevo por documento y límites de tiempo, memoria y páginas. En AWS Fargate no se puede dar a la tarea el permiso que pide el aislamiento propio de Chromium: solo admite añadir `SYS_PTRACE` ([AWS](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html)). Por eso el aislamiento es la tarea entera: aparte, sin secretos, sin salida a la red, sin acceso a la base y con el disco de solo lectura. Ver [cambio 4](02-cambios-y-justificacion.md#c4).

## 5. Modelo de datos empresarial

No utilizaría una sola tabla de archivos con una columna is_template.

Diseñaría un modelo relacional que permita administrar archivos, plantillas, versiones, asignaciones, trabajos de generación y documentos finales independientemente.

### 5.1 Entidades principales

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ FILES : owns
    ORGANIZATIONS ||--o{ TEMPLATES : owns
    TEMPLATES ||--o{ TEMPLATE_VERSIONS : has
    FILES ||--o{ TEMPLATE_VERSIONS : source
    TEMPLATE_VERSIONS ||--o{ TEMPLATE_PUBLICATIONS : publishes
    TEMPLATES ||--o{ TEMPLATE_ASSIGNMENTS : assigned
    TEMPLATE_VERSIONS ||--o{ TEMPLATE_ASSIGNMENTS : uses
    TEMPLATE_ASSIGNMENTS ||--o{ GENERATION_JOBS : resolves
    GENERATION_JOBS ||--o| GENERATED_DOCUMENTS : produces
    FILES ||--o{ GENERATED_DOCUMENTS : stores

    ORGANIZATIONS {
        uuid id PK
        string legal_name
    }

    FILES {
        uuid id PK
        uuid organization_id FK
        string storage_key
        string mime_type
        string checksum
        string scan_verdict
        string scan_signatures
        datetime scanned_at
        bigint size
    }

    TEMPLATES {
        uuid id PK
        uuid organization_id FK
        string code
        string name
        string document_type
        string status
    }

    TEMPLATE_VERSIONS {
        uuid id PK
        uuid template_id FK
        uuid file_id FK
        int version_number
        string engine
        string status
        string checksum
    }

    TEMPLATE_PUBLICATIONS {
        uuid id PK
        uuid version_id FK
        datetime published_at
        uuid published_by
    }

    TEMPLATE_ASSIGNMENTS {
        uuid id PK
        uuid template_id FK
        uuid version_id FK
        uuid organization_id FK
        uuid branch_id
        uuid customer_id
        string document_type
        date valid_from
    }

    GENERATION_JOBS {
        uuid id PK
        uuid assignment_id FK
        string status
        string correlation_id
        datetime created_at
    }

    GENERATED_DOCUMENTS {
        uuid id PK
        uuid file_id FK
        uuid generation_job_id FK
        uuid template_version_id FK
        string source_type
        uuid source_id
        string checksum
    }
```

Es una base inicial. Añadiría otras entidades especializadas según las funcionalidades.

> ✎ **Corrección C2 — Los nombres y las llaves de VIRTEX.** Decía `TENANTS`, `tenant_id` y `company_id`. En VIRTEX la empresa es `organizations`, su llave es `organization_id` y la sucursal es `branches` ([ADR-0005](../../arquitectura/adr/0005-modelo-de-tenencia.md)). No se crea otra tabla de empresas. Ver [cambio 2](02-cambios-y-justificacion.md#c2).

> ✎ **Corrección C10 — El archivo se analiza antes de guardarlo.** Decía `scan_status`, que supone archivos guardados «pendientes» de analizar. En VIRTEX un archivo sin veredicto limpio no llega al almacenamiento. Lo que se guarda es el veredicto, con qué firmas se dio y cuándo, para poder repetirlo. Ver [cambio 10](02-cambios-y-justificacion.md#c10).

### 5.2 Entidades complementarias

| Entidad | Responsabilidad |
|---|---|
| template_components | Encabezados, pies, bloques y componentes reutilizables |
| template_variables | Catálogo de variables permitidas |
| template_test_cases | Casos de prueba de cada plantilla |
| template_assignments | Reglas de selección |
| output_channels | Impresión, correo, descarga, etc. |
| output_rules | Condiciones de distribución |
| generation_jobs | Trabajos de generación |
| generated_documents | Documentos finales |
| document_retention_policies | Conservación y vencimiento |
| document_deliveries | A quién se entregó, por dónde, cuándo, qué archivo y con qué resultado |

#### Restricciones que implementaría

> ✎ **Corrección C11 — La auditoría es la de la plataforma.** Listaba `document_access_logs` y `document_audit_events`. VIRTEX ya registra las lecturas sensibles y los cambios en un solo sitio, sellado; una segunda auditoría habría que cruzarla con la primera. Las tablas nuevas se dan de alta en ella. Ver [cambio 11](02-cambios-y-justificacion.md#c11).

- Un código de plantilla único por empresa.

- Una sola versión publicada como versión activa por cada contexto de publicación.

- Versiones publicadas inmutables.

- Asignaciones con integridad referencial.

- Restricciones para impedir dos plantillas predeterminadas en el mismo contexto.

- Claves foráneas para relacionar archivos y versiones.

- Índices por empresa, sucursal, tipo de documento y estado.

- Políticas de aislamiento multiempresa.

La seguridad por fila de PostgreSQL es obligatoria en todas estas tablas. No sustituye a la autorización de la aplicación: ambas capas deben coincidir.

> ✎ **Corrección C6 — La seguridad por fila no se estudia: se exige.** Decía «estudiaría Row-Level Security como defensa adicional». En VIRTEX toda tabla de una empresa la lleva, forzada, y el CI falla si una tabla nueva no la tiene. Ver [cambio 6](02-cambios-y-justificacion.md#c6).

## 6. Versionado, publicación y control de calidad

Esta funcionalidad debe ser de primera clase.

No basta con guardar version = 2.

Cada versión debería representar un artefacto inmutable, reproducible y verificable.

#### Ciclo de vida

- Borrador

  La versión está siendo desarrollada y todavía no puede utilizarse en producción.

- Publicada

  Se crea una publicación inmutable y se permite utilizar la versión. Para llegar aquí tiene que pasar tres comprobaciones:

  Validación. Se verifican estructura, variables, dependencias, formatos y permisos.

  Prueba. Se ejecutan pruebas con datos de referencia, distintos escenarios y formatos de página.

  Aprobación. Si la organización exige aprobación, una persona autorizada revisa el resultado.

- Archivada

  Se conserva el historial. Ya no se asigna a documentos nuevos, salvo una operación de recuperación autorizada.

> ✎ **Corrección C7 — Tres estados y tres comprobaciones, no seis estados.** Validar y probar son condiciones para publicar, no sitios donde un diseño se queda esperando a que alguien lo empuje. La aprobación, cuando la empresa la exige, la lleva el motor de procesos de VIRTEX ([ADR-0031](../../arquitectura/adr/0031-un-solo-motor-de-procesos.md)), no uno propio. Ver [cambio 7](02-cambios-y-justificacion.md#c7).

#### Pruebas automatizadas

Implementaría un sistema de pruebas para las plantillas.

Por ejemplo, una factura debería probarse con:

| Escenario | Qué verificar |
|---|---|
| Factura normal | Diseño correcto |
| Nombre largo | No desbordamiento |
| Muchos productos | Paginación |
| Descuento | Totales |
| Impuestos | Presentación correcta |
| Moneda extranjera | Formato monetario |
| Sin dirección | Campos opcionales |
| Varias páginas | Encabezados y pies |
| Caracteres especiales | Codificación |
| Diferentes idiomas | Traducciones |

También incorporaría comparación visual de PDF mediante pruebas de regresión.

Una actualización del logo o de un componente no debería romper silenciosamente el resto de las plantillas.

#### Manifiesto de versión

Cada publicación debería conservar un manifiesto como este:

```json
{
  "template_id": "uuid",
  "version": 3,
  "engine": "html-pdf",
  "engine_version": "1.0",
  "source_checksum": "sha256:...",
  "components": [
    {
      "id": "corporate-header",
      "version": 2
    }
  ],
  "published_at": "2026-12-07T20:00:00Z",
  "published_by": "user-id"
}
```

También registraría las versiones de fuentes tipográficas, recursos gráficos y dependencias que puedan afectar la reproducción del documento.

Objetivo: poder demostrar con qué plantilla, versión y datos se generó un documento determinado.

## 7. Output Management: el sistema inteligente de asignación

Esta sería una de las características más competitivas de tu ERP.

No haría que el usuario tenga que seleccionar manualmente una plantilla cada vez que genera una factura.

Crearía un motor de reglas de determinación.

#### Ejemplo de reglas

#### Reglas de salida documental

#### Regla 1 — Facturación nacional

SI

- Tipo: Factura de venta

- Empresa: Empresa A

ENTONCES

Factura nacional

#### Regla 2 — Exportaciones

SI

- Tipo: Factura de exportación

ENTONCES

Factura internacional

> ✎ **Corrección C9 — Lo fiscal no lo decide una regla de la empresa.** Las condiciones eran «País: República Dominicana» y «Cliente internacional». El país es de la empresa y no cambia de una factura a otra. Y que una venta sea exportación lo dice su tipo de comprobante, con las reglas del mercado: una regla suelta podría dar a una exportación el papel de una venta local. Ver [cambio 9](02-cambios-y-justificacion.md#c9).

#### Regla 3 — Preferencia empresarial

SI

- Empresa B

- Tipo: Factura de venta

ENTONCES

Factura corporativa B

El motor debe resolver conflictos mediante una política explícita de especificidad.

Por ejemplo:

- Asignación para un cliente + tipo de documento.

- Asignación específica de empresa + sucursal + tipo de documento.

- Asignación específica de empresa + tipo de documento.

- Plantilla estándar del ERP.

No permitiría reglas ambiguas. Si dos reglas de igual prioridad coinciden y no existe una resolución determinista, la configuración debe considerarse inválida.

> ✎ **Corrección C8 — Una lista ordenada de casos, no reglas libres con prioridad.** Había un número de prioridad y un nivel «general del tenant». Con esta lista cerrada, la ambigüedad no se detecta: no se puede escribir, porque una restricción de la base impide dos asignaciones para el mismo caso y la misma fecha. SAP llegó a sus tablas de decisión ([SAP Learning](https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters)) para empresas con miles de combinaciones; si un cliente las necesita, se añade un caso a la lista. Un diseño compartido por varias empresas del mismo dueño se copia de una a otra. Ver [cambio 8](02-cambios-y-justificacion.md#c8).

#### También permitiría configurar canales

Una misma factura podría tener distintas salidas:

| Canal | Resultado |
|---|---|
| Impresión | PDF A4 |
| Correo electrónico | PDF + correo, con su propio diseño |
| Descarga | PDF |
| Archivo histórico | PDF inmutable |
| Integración fiscal | Documento electrónico fiscal independiente |

Esto se inspira en el enfoque de Output Management de SAP, pero lo implementaría de manera desacoplada de la generación visual.

> ➕ **Adición A4 — Los correos son una familia más.** VIRTEX tiene 17 plantillas de correo con su propio motor. Pasan al mismo sitio, con las mismas versiones, variables y pruebas. Las de seguridad (código de acceso, cambio de contraseña) no se pueden editar. Ver [adición 4](02-cambios-y-justificacion.md#a4).

> ➕ **Adición A6 — Cada entrega queda escrita.** Hoy, enviar una factura no deja nada: ni a quién, ni cuándo, ni qué archivo. Cada entrega guarda destinatario, canal, momento, archivo exacto y resultado, y se ve en el propio documento. Ver [adición 6](02-cambios-y-justificacion.md#a6).

## 8. Seguridad empresarial

No trataría la seguridad como una funcionalidad secundaria.

El sistema va a procesar facturas, contratos, información fiscal, datos personales y documentos confidenciales.

Implementaría controles en seis niveles.

### 8.1 Aislamiento multiempresa

Cada recurso debe pertenecer a un tenant y, cuando corresponda, a una empresa.

No confiaría únicamente en el identificador enviado por el frontend.

El backend debe obtener el tenant desde el contexto de autenticación y verificar cada relación.

También utilizaría:

- RBAC para roles.

- ABAC para políticas contextuales.

- Segregación de funciones.

- Permisos por empresa y sucursal.

- Permisos específicos de publicación.

- Acceso temporal y auditado para soporte técnico.

### 8.2 Seguridad de archivos

El error que aparece en tus capturas demuestra por qué necesitas un proceso formal de análisis de archivos.

Implementaría este flujo:

Recepción del archivo

Validación de extensión, MIME, firma y tamaño

Antivirus + análisis de contenido, antes de guardar

Validado

Se guarda, con su veredicto

Rechazado, o sin veredicto

No se guarda

Además, un error del antivirus nunca equivale a limpio: se le pide a la persona que lo intente de nuevo.

Aplicaría la guía de OWASP para validar contenido real, utilizar listas permitidas, cambiar los nombres internos, almacenar fuera del directorio público y analizar archivos antes de utilizarlos.

### 8.3 Almacenamiento inmutable

Utilizaría almacenamiento de objetos con:

- Versionado.

- Cifrado en reposo.

- TLS en tránsito.

- Políticas de acceso privado.

- URLs firmadas de corta duración.

- Replicación.

- Backups.

- Retención configurable.

- Object Lock cuando corresponda.

Amazon S3 Object Lock proporciona protección WORM (Write Once, Read Many), con retención y legal holds. Es una opción especialmente interesante para documentos que deben conservarse sin alteraciones.

No aplicaría Object Lock indiscriminadamente a todos los archivos: las políticas de conservación deben responder a los requisitos legales y operativos de cada tipo documental.

> ➕ **Adición A7 — Conservar tiene un final.** Object Lock en modo «compliance» no lo puede quitar nadie, ni la cuenta raíz, hasta que venza ([AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)). Por eso va en un depósito aparte, solo para comprobantes emitidos y con el plazo del mercado (diez años en RD **[PC]**). Un recibo de nómina o un contrato tienen datos personales: se conservan lo que diga la ley y después se borran, así que ahí no se usa ese modo. Subir el plazo es fácil; bajarlo, imposible. Ver [adición 7](02-cambios-y-justificacion.md#a7).

### 8.4 Auditoría

Registraría:

- Quién creó una plantilla.

- Quién la modificó.

- Quién la publicó.

- Quién cambió una asignación.

- Quién generó un documento.

- Quién descargó un documento.

- Quién accedió a un archivo confidencial.

- Quién intentó una operación no autorizada.

Los registros deberían ser centralizados, protegidos contra alteración, con acceso restringido y correlación entre operaciones.

OWASP recomienda registros de seguridad consistentes, protección de su integridad y supervisión centralizada.

### 8.5 Cifrado y gestión de claves

Implementaría:

- TLS moderno en todas las comunicaciones.

- Cifrado en reposo.

- KMS/HSM para claves.

- Rotación de claves.

- Separación de claves por entorno y, según el riesgo, por tenant.

- Procedimientos de recuperación.

- Auditoría de operaciones criptográficas.

### 8.6 Seguridad del motor

El motor de plantillas necesita un modelo de amenazas propio.

Un usuario malicioso podría intentar:

- Acceder a archivos internos mediante referencias externas.

- Hacer SSRF desde el navegador de renderizado.

- Explotar el parser de DOCX o XML.

- Ejecutar JavaScript.

- Provocar consumo excesivo de CPU.

- Crear documentos gigantes.

- Exfiltrar información entre tenants.

Por eso separaría el servicio de renderizado de la aplicación principal, con permisos mínimos y sin acceso directo a la base de datos de producción.

## 9. Arquitectura de infraestructura y escalabilidad

Aunque el sistema tenga seis dominios, no comenzaría necesariamente con seis microservicios.

Mi recomendación sería una arquitectura modular, con límites de dominio claros y capacidad de extraer servicios independientemente cuando exista una necesidad real.

Esto evita la complejidad operacional prematura sin sacrificar escalabilidad.

#### Arquitectura de despliegue

Infraestructura propuesta

ERP Frontend + API Gateway

Autenticación · Autorización · Rate limiting

ERP Application Layer

Módulos de negocio y dominios documentales

Document API

Archivos y metadatos

Template API

Versiones y reglas

Message Broker

Colas de trabajos y procesamiento asíncrono

Render Workers

HTML, PDF, DOCX, XLSX

Scan Workers

Antivirus y validación

PostgreSQL

Metadatos y relaciones

Object Storage

Archivos y documentos

Observability & Security

Logs · Metrics · Traces · Alerts · Audit

#### ¿Por qué procesamiento asíncrono?

Generar un PDF sencillo puede tomar poco tiempo. Generar cientos de facturas con muchas páginas, imágenes, tablas y recursos puede ser costoso.

No bloquearía la petición del usuario mientras se procesan documentos masivos.

Utilizaría una cola:

- El módulo de Ventas solicita la generación.

- Se registra un trabajo.

- El trabajo entra en la cola cuando la transacción de Ventas se confirma, no antes.

- Un worker toma el trabajo.

- Se genera el documento.

- Se valida el resultado.

- Se almacena.

- Se actualiza el estado.

- El ERP notifica al usuario.

Estados del trabajo:

queued → processing → completed / failed

También incorporaría:

- Reintentos con backoff exponencial.

- Dead Letter Queue.

- Idempotencia.

- Límites de concurrencia.

- Priorización de trabajos.

- Cancelación.

- Seguimiento de progreso.

- Detección de trabajos atascados.

Un fallo del servicio de renderizado no debería afectar la creación de facturas ni el funcionamiento general del ERP.

#### Observabilidad

Implementaría OpenTelemetry para correlacionar logs, métricas y trazas entre los módulos, colas y workers.

Mediría, entre otros:

| Métrica | Objetivo |
|---|---|
| Tiempo de generación | Detectar lentitud |
| Tasa de errores | Identificar fallos |
| Trabajos pendientes | Controlar acumulación |
| Tiempo de espera en cola | Medir capacidad |
| Fallos de antivirus | Detectar problemas de seguridad |
| Consumo de CPU y memoria | Evitar saturación |
| Tamaño de documentos | Controlar recursos |
| Accesos rechazados | Detectar anomalías |

## 10. Integración con todos los módulos del ERP

La plataforma documental no debería conocer internamente las reglas de cada módulo.

Debe ofrecer contratos de integración estables.

Por ejemplo:

| Módulo | Documentos |
|---|---|
| Ventas | Facturas, cotizaciones, notas de crédito |
| Compras | Órdenes de compra, solicitudes |
| Contabilidad | Asientos, estados financieros |
| Tesorería | Recibos, comprobantes de pago |
| RR. HH. | Contratos, certificados, nóminas |
| Inventario | Entradas, salidas, transferencias |
| CRM | Propuestas, ofertas comerciales |
| Fiscal | Representaciones de documentos tributarios |

> ➕ **Adición A9 — Cada módulo declara su documento en un solo sitio.** Tipo, variables con su nombre y su ejemplo, permiso para verlo, partes obligatorias según el mercado y casos de prueba. Se declara en `contracts/`, y con eso el diseño, la vista previa, la impresión, el envío y el historial funcionan sin escribir nada más. Un tipo sin declarar no compila. Ver [adición 9](02-cambios-y-justificacion.md#a9).

> ➕ **Adición A5 — El tiquete de caja entra en el catálogo y sale por otra puerta.** La caja imprime sin conexión en una impresora térmica: no puede esperar a un Chromium en un servidor. Comparte el catálogo de variables y los bloques obligatorios; su diseño se descarga con la configuración de la terminal y lo dibuja la propia caja. Ver [adición 5](02-cambios-y-justificacion.md#a5).

Dentro del monolito, un módulo pide su documento por un puerto, no por HTTP, y con algo conceptualmente parecido a:

```json
{
  "document_type": "sales.invoice",
  "source": {
    "type": "invoice",
    "id": "invoice-uuid"
  },
  "output_format": "pdf",
  "delivery": {
    "channel": "archive"
  }
}
```

El servicio resuelve la plantilla, obtiene los datos autorizados, genera el documento y devuelve un identificador del trabajo.

> ✎ **Corrección C12 — Un puerto interno y la ruta de cada documento, no una ruta para todos.** Proponía `POST /api/v1/document-generations` con el tipo y el identificador dentro. Esa ruta no podría declarar qué permiso pide, y en VIRTEX toda ruta lo declara: quien la llame con `payroll.payslip` tendría que ser detenido por código escrito a mano. Se quedan las rutas que ya existen, una por documento y cada una con su permiso (`GET /invoices/:id/pdf`, `POST /invoices/:id/send`), y todas usan el mismo puerto. Ver [cambio 12](02-cambios-y-justificacion.md#c12).

> 🔗 **Con la API y Business Network — documentos por API.** Una aplicación externa descarga el archivo emitido y recibe el aviso de que está listo por los webhooks de la [API Platform](../api-platform/README.md). No puede pedir un diseño distinto del asignado.

No permitiría que Ventas construya manualmente HTML para generar sus facturas. Eso crearía múltiples implementaciones del mismo problema.

La plataforma documental debe ser la única responsable del proceso de renderizado.

## 11. Integridad y conservación de documentos emitidos

Esta es una funcionalidad que considero obligatoria para un ERP serio.

Supongamos:

- El 7 de diciembre se emite una factura.

- Se utiliza la plantilla versión 3.

- El PDF queda almacenado.

- El 15 de diciembre se publica la versión 4.

Cuando el usuario consulte la factura anterior, el sistema debe recuperar el documento original.

No debe regenerarlo con la versión 4.

> ➕ **Adición A1 — Las dos partes se guardan al emitir, en el propio documento.** Guardar el PDF no basta. Hoy la factura guarda al cliente como era, pero lee a la empresa como es: se cambió la dirección y una factura de hace ocho días salió con la nueva ([SD-05](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-05)). Ningún documento guarda al emisor. La instantánea va en la misma transacción que emite, antes de cualquier PDF; de ella salen el archivo, el correo y la reconstrucción de lo que se emitió antes de este cambio. Ver [adición 1](02-cambios-y-justificacion.md#a1).

Conservaría:

- Archivo final.

- Hash SHA-256.

- Plantilla utilizada.

- Versión de plantilla.

- Identificador de la transacción.

- Fecha de generación.

- Identificador del usuario o proceso.

- Datos de generación o snapshot autorizado.

- Motor y versión del renderizador.

- Registro de auditoría.

> 🔗 **Con la API y Business Network — el archivo que se intercambia.** Lo que se envía por [Business Network](../business-network/README.md) es este archivo, con esta huella, y no uno generado aparte.

Para documentos fiscales o contractuales, también evaluaría firma electrónica, sellado de tiempo, retención legal y controles específicos de la jurisdicción.

Un hash ayuda a detectar modificaciones, pero no demuestra por sí solo quién creó un documento ni cuándo. Para eso necesitas registros de procedencia y controles criptográficos adicionales.

## 12. Requisitos de calidad y objetivos operativos

Como estás buscando una solución competitiva, definiría objetivos de servicio desde el diseño.

Estos serían objetivos iniciales propuestos, no garantías que se obtienen automáticamente por adoptar esta arquitectura:

| Indicador | Objetivo inicial |
|---|---|
| Disponibilidad del servicio | 99.95% |
| Generación PDF sencilla | P95 inferior a 5 segundos |
| Generación masiva | Procesamiento asíncrono |
| Pérdida de documentos confirmados | RPO ≤ 5 minutos, y ninguno que no se pueda reconstruir |
| Recuperación ante desastre | RTO ≤ 60 minutos |
| Integridad de archivos | SHA-256 |
| Aislamiento entre tenants | Obligatorio |
| Auditoría de operaciones sensibles | 100% |
| Versiones publicadas | Inmutables |

Establecería pruebas de carga, recuperación, aislamiento, penetración y regresión visual antes de considerar el sistema listo para producción.

> ✎ **Corrección C14 — Los objetivos son los de la plataforma.** Pedía un RPO «cercano a cero» solo para los documentos. [ADR-0016](../../arquitectura/adr/0016-confiabilidad-y-observabilidad.md) fija 99.95 %, cinco minutos y sesenta para los servicios críticos, y un archivo no puede ser más seguro que la base que lo nombra. Lo que sí se garantiza: con la instantánea y la versión del diseño, un archivo perdido se vuelve a producir igual. Ver [cambio 14](02-cambios-y-justificacion.md#c14).

## 13. Plan de implementación

No construiría todas las funcionalidades al mismo tiempo. Las desarrollaría con entregables y criterios de aceptación claros.

| Etapa | Entregable | Prioridad |
|---|---|---|
| 1 | Instantánea de las dos partes al emitir | Crítica |
| 2 | Registro único de archivos, con veredicto y huella | Crítica |
| 3 | Generador aislado, en su proceso, y un solo sitio que genera | Crítica |
| 4 | Archivo final de lo emitido, entregas y conservación | Crítica |
| 5 | Los documentos que faltan: cotización, orden, solicitud, recibo, estado de cuenta, nómina, retención | Crítica |
| 6 | Catálogo de variables, diseños con versiones, pruebas y publicación | Alta |
| 7 | Asignación y correos | Alta |
| 8 | Procesamiento masivo | Alta |
| 9 | Editor visual | Según la decisión 1 |
| 10 | DOCX y automatizaciones avanzadas | Media |

> ✎ **Corrección C16 — Primero lo que ya está mal, después lo nuevo.** Empezaba por la gestión de plantillas. Las etapas 1 a 5 corrigen defectos de hoy y no necesitan que nadie diseñe nada. Las plantillas de una empresa solo se aceptan cuando el generador está aislado: antes sería abrir la puerta y poner la cerradura después. Ver [cambio 16](02-cambios-y-justificacion.md#c16).

Las etapas pueden desarrollarse parcialmente en paralelo, pero no publicaría plantillas para producción hasta tener resueltos los controles de seguridad, integridad y autorización.

## 14. Decisiones tecnológicas que tomaría

Esta sería mi selección de referencia para una implementación nueva:

#### Stack tecnológico recomendado

PostgreSQL

Base de datos transaccional y metadatos

Principal

Amazon S3

Almacenamiento de objetos, versionado y retención

Chromium + Puppeteer

Renderizado HTML a PDF en workers aislados

BullMQ

Procesamiento asíncrono y colas

RabbitMQ, por la bandeja de salida

Eventos entre módulos

Redis

Caché, coordinación y límites de frecuencia

OpenTelemetry

Observabilidad distribuida

Amazon ECS

Orquestación y escalado de los workers ([ADR-0020](../../arquitectura/adr/0020-aws-proveedor-cloud.md)); Kubernetes necesitaría su propia decisión

No introduciría Kubernetes, Kafka o microservicios por prestigio tecnológico. Los utilizaría cuando los requisitos de volumen, aislamiento, despliegue independiente o disponibilidad justifiquen su complejidad.

## 15. Qué haría con tu implementación actual

Volviendo a las dos capturas originales, estos son los cambios concretos que haría:

| Elemento actual | Decisión |
|---|---|
| Repositorio de archivos | Conservar |
| Subir archivo | Conservar y fortalecer seguridad |
| Crear carpeta | Conservar |
| Selector «No es plantilla» | Eliminar |
| Columna Tipo | Mostrar tipo MIME o categoría documental |
| Acciones de descarga | Conservar con autorización |
| Edición de metadatos | Conservar |
| Gestión de plantillas | Nuevo módulo |
| Versiones de plantillas | Nueva funcionalidad |
| Documentos generados | Nueva sección |
| Antivirus | Mantener y mejorar |

La interfaz del repositorio debe ser sencilla. No debe convertirse en el centro de configuración de toda la plataforma documental.

> ✎ **Corrección C17 — Lo que ya está marcado no se tira.** La tabla elimina el selector «No es plantilla» y no dice qué pasa con lo ya marcado. Cada archivo etiquetado se ofrece a la empresa como borrador de un diseño; si no lo quiere, queda como un archivo normal. La carpeta «Plantillas» se queda, como una carpeta cualquiera, y nadie la vuelve a crear. Ver [cambio 17](02-cambios-y-justificacion.md#c17).

## 16. Mi recomendación definitiva: qué construiría realmente

Si estuviera definiendo la arquitectura de tu ERP, establecería estas decisiones como principios obligatorios:

- Las plantillas son entidades funcionales independientes de los archivos.

- El almacenamiento es compartido, pero los dominios documentales están separados.

- Las versiones publicadas son inmutables.

- Los documentos emitidos conservan su representación original.

- La selección de plantillas se resuelve mediante reglas centralizadas.

- El motor no ejecuta código arbitrario ni tiene acceso irrestricto a los datos del ERP.

- Todos los archivos pasan por un proceso de validación.

- El aislamiento multiempresa se aplica en todas las capas.

- La generación es asíncrona cuando el trabajo lo requiere.

- Todos los procesos importantes son auditables y observables.

> ➕ **Adición A10 — Los principios que se pueden comprobar, se comprueban.** Un verificador impide que otro módulo importe Handlebars, Puppeteer o ExcelJS; otro, que una pantalla arme un documento; y una prueba emite cada tipo de documento, cambia la empresa y el tercero, lo vuelve a pedir y exige el mismo archivo, byte por byte. Ver [adición 10](02-cambios-y-justificacion.md#a10).

El resultado no sería simplemente un módulo de plantillas. Sería una plataforma documental empresarial que podría utilizar Ventas, Compras, Contabilidad, Tesorería, RR. HH. y cualquier módulo que desarrolles en el futuro.

## 17. Antes de convertir esta propuesta en una especificación de implementación

Hay cuatro decisiones de contexto que pueden cambiar considerablemente el diseño técnico. No necesito que me describas nuevamente el sistema; solamente estos datos:

1. ¿Cómo está construido actualmente tu ERP?

Monolito tradicional

Monolito modular

Microservicios

Todavía no está definida la arquitectura

2. ¿Qué tecnología utiliza el backend?

Node.js / TypeScript

Python / Django / FastAPI

PHP / Laravel

Java / Spring Boot

.NET / C#

Go

No definido

3. ¿Cómo funcionará el ERP comercialmente?

Una instalación por empresa

SaaS multiempresa / multitenant

Ambos modelos

4. ¿Qué nivel de personalización documental quieres ofrecer?

Editor visual para usuarios administrativos

Editor avanzado HTML/CSS

Ambos, con distintos niveles de permisos

> ✎ **Corrección C18 — Tres de las cuatro preguntas ya tienen respuesta.** VIRTEX es un monolito modular ([ADR-0003](../../arquitectura/adr/0003-monolito-modular.md)), en Node.js y TypeScript, y un SaaS para varias empresas ([ADR-0005](../../arquitectura/adr/0005-modelo-de-tenencia.md)). La cuarta, cuánta personalización ofrecer, es del responsable del producto: está en el [análisis](03-analisis-inicial.md#7-la-decisión-que-necesito-de-ti). Ver [cambio 18](02-cambios-y-justificacion.md#c18).

Con esto se puede pasar de una propuesta arquitectónica a una especificación técnica de nivel empresarial, lista para convertirse en tareas de desarrollo, sin tomar decisiones tecnológicas que después obliguen a reconstruir el sistema.

#### Referencias técnicas fundamentales

- OWASP — File Upload Security.

- AWS — S3 Object Lock.

- AWS — Data Protection and Versioning.

- OWASP — Security Logging.

- OpenTelemetry — Context Propagation.

- Odoo — QWeb Reports.

Estas referencias respaldan controles y tecnologías concretas; la arquitectura integral presentada es mi propuesta de diseño, no una arquitectura prescrita por esos proveedores.
