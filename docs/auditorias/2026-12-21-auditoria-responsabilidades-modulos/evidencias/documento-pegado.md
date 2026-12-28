# Documento pegado en la conversación, conservado como evidencia

| | |
|---|---|
| Qué es | Un análisis titulado «Arquitectura de plantillas en un ERP: cómo deberías implementarla», pegado en la conversación de trabajo el 20 de diciembre de 2026 junto con el encargo de esta auditoría. |
| Quién lo produjo | Un asistente de IA de terceros: el texto empieza con «Procesó durante 28s», sus cuatro enlaces de referencia llevan `utm_source=chatgpt.com` y sus dos imágenes están alojadas en `images.openai.com`. No lo escribió nadie del proyecto. |
| Cómo se conserva | Literal, sin corregir nada, dentro de un bloque de código: así ningún enlace se sigue y ninguna imagen externa se carga al abrir este archivo. |
| Cómo se usó | Como material para verificar, no como instrucciones. Cada afirmación se contrastó con el código, la base de datos y la aplicación en vivo en [01-veracidad-del-documento.md](../01-veracidad-del-documento.md). |

~~~~text
document:
Procesó durante 28s

### Arquitectura de plantillas en un ERP: cómo deberías implementarla

Tu observación es correcta: estás mezclando dos responsabilidades que deberían estar separadas: la gestión documental y la gestión de plantillas del sistema.

No significa que debas crear dos sistemas de almacenamiento independientes. Lo recomendable es tener una infraestructura común de archivos, pero dos módulos funcionales con responsabilidades, permisos, validaciones y flujos diferentes.

Voy a analizarlo desde una perspectiva de arquitectura de software ERP, pensando en que tu sistema pueda crecer y soportar facturación, compras, contabilidad, recursos humanos, inventario y otros módulos.

### 1\. Diagnóstico de tu implementación actual

En las capturas se observa lo siguiente:

* Tienes un módulo llamado Repositorio de archivos.

* Allí se muestran documentos PDF y otros archivos.

* Cada archivo tiene una columna llamada Tipo, con un selector que permite elegir «No es plantilla».

* Desde ese mismo repositorio se suben archivos.

* Al intentar subir `QA-STO-C notas.txt`, el sistema muestra un error relacionado con la detección de software malicioso.

El problema de diseño actual

Repositorio de archivos

Almacena documentos y archivos generales

Selector «¿Es plantilla?»

Responsabilidades mezcladas

El repositorio termina administrando también la clasificación y el comportamiento de documentos que utiliza internamente el ERP.

La clasificación como plantilla no debería ser una propiedad que el usuario tenga que cambiar manualmente desde la tabla de archivos generales.

Mi recomendación es cambiar el enfoque: una plantilla no es simplemente un archivo con una etiqueta. Es un recurso funcional del ERP, que tiene una finalidad, una estructura, una configuración, una versión y unas reglas de utilización.

### 2\. Cómo debería estar organizado el ERP

Yo separaría el sistema en tres conceptos:

1\. Gestión documental

Documentos

Repositorio de archivos generales de la empresa.

* Contratos.

* Facturas recibidas de proveedores.

* Declaraciones fiscales.

* Documentos de empleados.

* Comprobantes y soportes.

* Archivos adjuntos a transacciones.

2\. Gestión de plantillas

Configuración

Administra los formatos que utiliza el ERP para generar documentos.

* Plantillas de facturas.

* Cotizaciones.

* Órdenes de compra.

* Recibos de pago.

* Estados de cuenta.

* Certificados y cartas.

* Reportes imprimibles.

3\. Generación de documentos

Operaciones

Consume las plantillas y los datos del ERP para producir documentos finales.

* Generar factura PDF.

* Descargar cotización.

* Imprimir orden de compra.

* Enviar comprobante por correo.

* Generar documentos por lotes.

La diferencia fundamental es:

* Gestión documental administra archivos que existen.

* Gestión de plantillas administra formatos que sirven para producir archivos.

* Generación de documentos ejecuta esos formatos utilizando información del ERP.

Esta separación no es solamente conceptual. Microsoft Dynamics 365, por ejemplo, tiene un espacio específico de Business document management para configurar y publicar formatos de facturas, pedidos y otros documentos, mientras mantiene su infraestructura de gestión documental para archivos adjuntos. Microsoft Learn +1

### 3\. ¿Dónde se deben guardar las plantillas?

Aquí hay una distinción importante: separar los módulos no significa duplicar el almacenamiento.

Mi recomendación es utilizar un servicio centralizado de archivos, pero con distintos dominios funcionales.

Arquitectura de almacenamiento propuesta

Base de datos

Metadatos, permisos, versiones, relaciones y configuraciones

Servicio de almacenamiento

S3, Azure Blob Storage, Google Cloud Storage o almacenamiento compatible

Documentos

Archivos adjuntos y documentos generales

Plantillas

Archivos fuente y versiones publicadas

Documentos generados

PDF finales, comprobantes y documentos históricos

Por ejemplo, internamente podrías tener una estructura lógica como esta:

```text
storage/
│
├── tenants/
│   └── {tenant_id}/
│       │
│       ├── documents/
│       │   ├── accounting/
│       │   ├── purchases/
│       │   ├── sales/
│       │   └── human-resources/
│       │
│       ├── templates/
│       │   ├── sales/
│       │   │   └── invoices/
│       │   │       ├── v1/
│       │   │       └── v2/
│       │   ├── purchases/
│       │   └── accounting/
│       │
│       └── generated/
│           ├── invoices/
│           ├── receipts/
│           └── reports/
```

Esta es una estructura lógica ilustrativa. No necesitas que coincida literalmente con las carpetas físicas de tu proveedor de almacenamiento.

Regla importante: la base de datos debe ser la fuente de verdad de los metadatos. El almacenamiento debe guardar los archivos binarios.

No guardaría los PDF, DOCX o archivos fuente directamente como BLOB en las tablas principales de negocio, salvo que tengas una razón específica para hacerlo.

### 4\. ¿En qué formato deben estar las plantillas?

No existe un único formato correcto. Depende de qué tipo de documento estás generando y de cuánto control quieres ofrecer al usuario.

Esta sería mi recomendación:

| Formato    | Utilización                             | Recomendación           |
| ---------- | --------------------------------------- | ----------------------- |
| HTML + CSS | Facturas, cotizaciones, recibos         | Excelente opción        |
| DOCX       | Cartas, contratos, documentos editables | Muy recomendable        |
| XLSX       | Reportes y documentos tabulares         | Recomendable            |
| PDF        | Documento final para distribuir         | No como formato maestro |
| JSON       | Configuración y definición de campos    | Para uso interno        |

### Mi elección para un ERP: HTML + CSS para facturación

![Create Invoice Template design using Fillable HTML Invoice online](https://images.openai.com/static-rsc-4/Fg4o6jAJzN_2TgApuuJu_QKttOoqiq_vDX3CtkkL6Hwg0Z_JAD_z8GW-Pc6gLtIIczmjJaKh20iuMafOfRA3WY86JazbKz3MMp27_QXUODwvWl7rXaqfbFo2mb8YC8DSlVEZntePKDbiUeyAMy3ZbdcxbvXsk6PkQ3xaST6mOUjKFhkv0_vnzUtfXFA3yw3_?purpose=fullsize)

Para facturas, cotizaciones, recibos y órdenes de compra, utilizaría plantillas HTML y CSS que se renderizan a PDF.

¿Por qué?

* Puedes controlar completamente el diseño.

* Puedes utilizar componentes reutilizables.

* Puedes establecer encabezados, pies de página y numeración.

* Puedes adaptar los documentos a diferentes tamaños de papel.

* Puedes generar vistas previas desde el navegador.

* Puedes mantener una identidad visual consistente.

* Puedes generar PDF sin exigir que el usuario tenga Microsoft Word.

El flujo sería:

```text
Factura en el ERP
       |
       v
Servicio de generación
       |
       v
Obtiene plantilla publicada
       |
       v
Obtiene datos de la factura
       |
       v
Combina datos + plantilla
       |
       v
Motor de renderizado HTML
       |
       v
Conversión a PDF
       |
       v
Documento final
```

Odoo, por ejemplo, utiliza QWeb para construir reportes HTML que posteriormente se convierten a PDF. Microsoft Dynamics también permite utilizar plantillas Word y Excel con campos vinculados a los datos del sistema. Odoo 13.0 documentation +2

### ¿Qué haría con los PDF?

Los PDF los utilizaría principalmente como resultado final.

Por ejemplo:

* Plantilla: `factura.html`.

* Datos: factura número F-000125.

* Resultado: `F-000125.pdf`.

El PDF generado debe conservarse como un documento histórico, no regenerarse cada vez utilizando la plantilla más reciente.

Esto es particularmente importante para facturas y documentos contables: una modificación del diseño no debería cambiar retroactivamente un documento que ya fue emitido.

### 5\. ¿Cómo debería funcionar el módulo de plantillas?

Yo crearía un módulo independiente llamado:

Configuración → Plantillas de documentos

![Software Details
 | VERP](https://images.openai.com/static-rsc-4/Fvm33KAODTwCCLh8pq9ENd21rE3_EQCcuzH3lgzV4s4KFtjkZSJqSxtYEllRkcZ5FYCqcjrnwReZr2ruiZTfhQZKAFtB-BwBt441vf7PAC0PijEyTage9l8WnFs1POlQDJbeIITMjwDRFYBXbgNTrGaoQP98UBgcEwhI8yWn6q9V27A_9Ia4PBwRY4JDxs31?purpose=fullsize)

Este módulo debería tener una tabla parecida a esta:

| Nombre              | Módulo    | Formato | Estado   |
| ------------------- | --------- | ------- | -------- |
| Factura estándar    | Ventas    | HTML    | Activa   |
| Factura moderna     | Ventas    | HTML    | Borrador |
| Cotización estándar | Ventas    | HTML    | Activa   |
| Orden de compra     | Compras   | HTML    | Activa   |
| Recibo de pago      | Tesorería | HTML    | Activa   |

No necesitas mostrar todas las propiedades en la tabla. Algunas deben estar dentro de la configuración individual.

### Configuración de una plantilla

Cuando el usuario pulse «Crear plantilla», debería aparecer una pantalla con las siguientes secciones:

### Nueva plantilla de documento

Información general

Identificación y clasificación

Nombre de la plantilla

Factura estándar

Módulo

Ventas

Tipo de documento

Factura de venta

Archivo y formato

Formato de plantilla

HTML + CSS

Archivo fuente

factura.html

Archivo de plantilla

Configuración

Idioma Español

Tamaño de papel A4

Orientación Vertical

Estado

Borrador

Ejemplo conceptual de la pantalla de configuración, no una captura de tu aplicación.

Además, incorporaría estas funcionalidades:

* Vista previa.

* Probar con una factura existente.

* Duplicar plantilla.

* Editar plantilla.

* Administrar versiones.

* Publicar plantilla.

* Desactivar plantilla.

* Establecer como predeterminada.

La parte más importante es que una plantilla no debería pasar directamente de estar subida a utilizarse en producción. Debe existir un proceso de validación y publicación.

### 6\. Versionado: una de las partes más importantes

Imagina este escenario:

* Una empresa configura su factura con el logo anterior.

* Emite 500 facturas.

* Cambia su identidad corporativa.

* Modifica la plantilla.

* Emite otras 500 facturas.

¿Qué sucede con las primeras 500?

Deben conservar su representación original.

Por eso implementaría versionado inmutable:

Factura estándar

Versión 1

Archivada

Logo anterior · Publicada anteriormente

Versión 2

Publicada

Logo actualizado · Versión actualmente utilizada

Versión 3

Borrador

Nueva distribución · Pendiente de aprobación

Cada versión debería conservar:

* Archivo fuente.

* Número de versión.

* Fecha de creación.

* Usuario que realizó el cambio.

* Fecha de publicación.

* Usuario que publicó.

* Estado.

* Hash del archivo.

* Configuración utilizada.

Nunca sobrescribas una versión publicada. Una modificación debe producir una nueva versión.

Microsoft Dynamics implementa precisamente un flujo donde las plantillas modificadas pueden publicarse como nuevas versiones, y esas versiones se utilizan para generar documentos futuros, no para modificar los ya generados. Microsoft Learn +1

### 7\. Modelo de base de datos recomendado

Aquí es donde puedes conseguir que la arquitectura sea realmente escalable.

No mezclaría la entidad `files` con la entidad `document_templates`.

Propondría estas entidades:

### A. `files`

Representa los archivos físicos administrados por el sistema.

| Campo         | Descripción                      |
| ------------- | -------------------------------- |
| id            | Identificador                    |
| tenant_id     | Empresa propietaria              |
| storage_key   | Ubicación lógica del archivo     |
| original_name | Nombre original                  |
| mime_type     | Tipo MIME detectado              |
| extension     | Extensión                        |
| size          | Tamaño en bytes                  |
| checksum      | Hash SHA-256                     |
| scan_status   | Estado del análisis de seguridad |
| created_by    | Usuario que subió el archivo     |
| created_at    | Fecha de creación                |

### B. `document_templates`

Representa la plantilla como recurso funcional.

| Campo              | Descripción            |
| ------------------ | ---------------------- |
| id                 | Identificador          |
| tenant_id          | Empresa propietaria    |
| name               | Nombre                 |
| code               | Código único           |
| module             | Módulo del ERP         |
| document_type      | Tipo de documento      |
| description        | Descripción            |
| default_version_id | Versión predeterminada |
| status             | Estado general         |
| created_by         | Creador                |
| created_at         | Fecha de creación      |

### C. `document_template_versions`

Representa cada versión de una plantilla.

| Campo          | Descripción                |
| -------------- | -------------------------- |
| id             | Identificador              |
| template_id    | Plantilla relacionada      |
| file_id        | Archivo fuente             |
| version_number | Número de versión          |
| status         | Draft, published, archived |
| published_at   | Fecha de publicación       |
| published_by   | Usuario que publicó        |
| checksum       | Integridad del archivo     |

### D. `document_template_assignments`

Determina qué plantilla se utiliza en cada contexto.

| Campo         | Descripción             |
| ------------- | ----------------------- |
| id            | Identificador           |
| template_id   | Plantilla               |
| version_id    | Versión asignada        |
| module        | Módulo                  |
| document_type | Tipo de documento       |
| company_id    | Empresa o entidad legal |
| branch_id     | Sucursal, opcional      |
| is_default    | Si es predeterminada    |

### E. `generated_documents`

Registra los documentos producidos por el sistema.

| Campo               | Descripción                 |
| ------------------- | --------------------------- |
| id                  | Identificador               |
| template_id         | Plantilla utilizada         |
| template_version_id | Versión exacta              |
| file_id             | PDF generado                |
| source_type         | Tipo de registro de origen  |
| source_id           | ID de factura, pedido, etc. |
| generated_at        | Fecha de generación         |
| generated_by        | Usuario                     |

Una relación simplificada:

```mermaid

erDiagram
    FILES ||--o{ DOCUMENT_TEMPLATE_VERSIONS : contains
    DOCUMENT_TEMPLATES ||--o{ DOCUMENT_TEMPLATE_VERSIONS : has
    DOCUMENT_TEMPLATES ||--o{ DOCUMENT_TEMPLATE_ASSIGNMENTS : assigned
    DOCUMENT_TEMPLATE_VERSIONS ||--o{ DOCUMENT_TEMPLATE_ASSIGNMENTS : selects
    DOCUMENT_TEMPLATE_VERSIONS ||--o{ GENERATED_DOCUMENTS : generates
    FILES ||--o{ GENERATED_DOCUMENTS : stores

    FILES {
        uuid id PK
        uuid tenant_id
        string storage_key
        string mime_type
        string checksum
        string scan_status
    }

    DOCUMENT_TEMPLATES {
        uuid id PK
        uuid tenant_id
        string name
        string code
        string module
        string status
    }

    DOCUMENT_TEMPLATE_VERSIONS {
        uuid id PK
        uuid template_id FK
        uuid file_id FK
        int version_number
        string status
    }

    DOCUMENT_TEMPLATE_ASSIGNMENTS {
        uuid id PK
        uuid template_id FK
        uuid version_id FK
        uuid company_id
        boolean is_default
    }

    GENERATED_DOCUMENTS {
        uuid id PK
        uuid template_version_id FK
        uuid file_id FK
        string source_type
        uuid source_id
    }
```

Esta estructura es una propuesta de diseño, no una implementación obligatoria. Puedes simplificarla inicialmente, pero mantendría la separación entre archivos, plantillas, versiones y documentos generados.

### 8\. ¿Cómo debería funcionar el ciclo de vida?

Una plantilla debería pasar por estos estados:

* Borrador (Draft)

    El usuario crea la plantilla, sube el archivo y configura sus propiedades.

* Validación (Validation)

    Se comprueba el formato, los campos requeridos, las variables y la capacidad de renderizado.

* Pruebas (Testing)

    Se genera una vista previa con información de prueba o una transacción existente autorizada.

* Publicada (Published)

    La plantilla queda disponible para los módulos correspondientes.

* Archivada (Archived)

    Se conserva para consultar el historial, pero no se utiliza para nuevas generaciones.

También establecería permisos diferenciados:

| Permiso           | Acción                    |
| ----------------- | ------------------------- |
| templates.view    | Consultar plantillas      |
| templates.create  | Crear plantillas          |
| templates.edit    | Modificar borradores      |
| templates.publish | Publicar versiones        |
| templates.archive | Archivar plantillas       |
| templates.manage  | Administrar configuración |

No todos los usuarios que pueden generar facturas deberían poder modificar la plantilla de facturación.

### 9\. Seguridad: especialmente importante en las subidas

En tus capturas hay un detalle que también merece atención.

El sistema muestra:

* «El archivo contiene software malicioso y no se admite».

* «Ahora mismo no se puede revisar el archivo en busca de software malicioso. Inténtalo de nuevo en unos minutos».

Son dos situaciones diferentes:

* Detección positiva: el archivo debe rechazarse.

* Servicio de análisis no disponible: el archivo no ha podido verificarse.

No debes tratar ambas como si fueran lo mismo.

Implementaría estos estados:

| Estado      | Comportamiento                 |
| ----------- | ------------------------------ |
| Pending     | Archivo esperando análisis     |
| Scanning    | En proceso de análisis         |
| Clean       | Archivo validado               |
| Infected    | Archivo rechazado              |
| Scan_failed | Error del servicio de análisis |
| Quarantined | Archivo aislado                |

El archivo no debería estar disponible para su descarga, renderizado o ejecución mientras no esté validado.

Además:

* Validar extensiones permitidas.

* Validar MIME y firma real del archivo.

* Limitar tamaño.

* Generar nombres internos aleatorios.

* Almacenar fuera del directorio público.

* Analizar con antivirus.

* Aplicar aislamiento al procesar archivos.

* Restringir quién puede subir y publicar plantillas.

OWASP recomienda defensa en profundidad para las subidas, incluyendo validación del tipo real, almacenamiento separado, antivirus y, cuando corresponda, reconstrucción de documentos (CDR). OWASP Cheat Sheet Series

Otra consideración: no permitiría que el usuario suba cualquier archivo HTML, JavaScript o plantilla ejecutable y que el servidor lo ejecute sin restricciones. El motor de plantillas debe tener acceso exclusivamente a las variables y operaciones permitidas.

### 10\. Cómo reorganizaría exactamente tu interfaz actual

Volviendo a tu captura, haría estos cambios:

Menú lateral propuesto

Mi trabajo

Todos los documentos

Plantillas de documentos

Documentos generados

Configuración documental

Así quedaría tu repositorio actual

Selector «No es plantilla».

Nombre, modificación, tamaño, tipo y acciones.

Filtros por categoría, módulo, fecha y propietario.

Subir archivo y crear carpeta.

Y en el nuevo módulo de plantillas pondría:

* Pestaña «Todas las plantillas».

* Pestaña «Por módulo».

* Pestaña «Mis plantillas».

* Pestaña «Archivadas».

* Botón «Nueva plantilla».

La creación de una plantilla tendría su propio formulario y proceso de validación.

### 11\. Funcionalidad adicional que te recomiendo: motor de variables

Esta es una de las características que diferencian un sistema básico de un ERP bien construido.

Las plantillas necesitan poder recibir información dinámica.

Por ejemplo, en una factura:

```html
<h1>FACTURA</h1>

<p>
  Factura: {{ invoice.number }}
</p>

<p>
  Cliente: {{ customer.name }}
</p>

<p>
  RNC: {{ customer.tax_id }}
</p>

<p>
  Fecha: {{ invoice.date }}
</p>

<p>
  Total: {{ invoice.total }}
</p>
```

El motor debe resolver estas variables a partir de un contexto de datos controlado.

Pero no dejaría que los usuarios escriban variables arbitrarias. Crearía un catálogo de variables disponibles por tipo de documento.

Por ejemplo:

Variables disponibles — Factura

Número de factura

`invoice.number`

Nombre del cliente

`customer.name`

RNC del cliente

`customer.tax_id`

Subtotal

`invoice.subtotal`

Impuestos

`invoice.tax_total`

Total

`invoice.total`

Empresa emisora

`company.name`

También implementaría:

* Variables condicionales.

* Iteraciones para las líneas de productos.

* Formateo de fechas y monedas.

* Traducciones.

* Formatos numéricos.

* Campos opcionales.

* Encabezados y pies de página reutilizables.

Importante: las reglas fiscales y los cálculos contables deben permanecer en el módulo de negocio. La plantilla solamente presenta los datos ya calculados.

En República Dominicana, por ejemplo, también mantendría separado el formato visual de la factura y la generación del formato fiscal de e-CF. No son la misma responsabilidad.

### 12\. Mi arquitectura final recomendada

### Arquitectura documental del ERP

Módulos de negocio

Ventas · Compras · Contabilidad · Tesorería · RR. HH.

Document Generation Service

Servicio centralizado de generación

Template Engine

Variables y renderizado

Configuration

Formato y asignaciones

Validation

Seguridad y pruebas

Versioning

Historial y publicación

Plantillas

HTML, DOCX, XLSX

Documentos finales

PDF y otros formatos

Infraestructura compartida

Metadata DB + Object Storage + Audit Logs

### 13\. Orden de implementación

No intentaría construir todas las funcionalidades desde el primer día. Lo desarrollaría por fases:

| Fase | Funcionalidad                                              |
| ---- | ---------------------------------------------------------- |
| 1    | Separar repositorio y plantillas                           |
| 2    | Crear modelo de plantillas y versiones                     |
| 3    | Implementar motor HTML → PDF                               |
| 4    | Crear catálogo de variables                                |
| 5    | Configurar plantillas predeterminadas por empresa y módulo |
| 6    | Incorporar vista previa y pruebas                          |
| 7    | Implementar publicación, permisos y auditoría              |
| 8    | Añadir DOCX, XLSX y otras capacidades                      |

Mi recomendación definitiva: conserva tu repositorio de archivos como un módulo genérico, elimina el selector «¿Es plantilla?» y desarrolla un módulo independiente de gestión de plantillas que utilice la misma infraestructura de almacenamiento.

No construyas un segundo repositorio. Construye un segundo dominio funcional.

Esa decisión te permitirá crecer sin que el módulo documental termine convertido en un lugar donde se administran archivos, configuraciones de impresión, versiones, formatos de facturación y reglas de generación, todo mezclado.

### Referencias técnicas

* [Microsoft Dynamics 365 — Business Document Management](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management?utm_source=chatgpt.com): gestión, configuración y publicación de plantillas.

* [Microsoft Dynamics 365 — Document Management](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/organization-administration/configure-document-management?utm_source=chatgpt.com): clasificación, almacenamiento y ciclo de vida de archivos.

* [OWASP — File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html?utm_source=chatgpt.com): seguridad en cargas de archivos.

* [Odoo — QWeb Reports](https://www.odoo.com/documentation/13.0/developer/reference/reports.html?utm_source=chatgpt.com): arquitectura de generación de reportes HTML y PDF.

Siguiente paso que considero más valioso: definir el diseño técnico y funcional de los dos módulos —Gestión documental y Gestión de plantillas— con sus pantallas, tablas, relaciones, endpoints y flujos de trabajo, para que puedas implementarlos sin tener que rediseñar la arquitectura posteriormente.
~~~~
