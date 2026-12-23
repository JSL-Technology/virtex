# 06. Recomendaciones y hoja de ruta

Estas recomendaciones corrigen lo encontrado en [02](02-modulo-documentos-y-plantillas.md),
[03](03-hallazgos-transversales-backend.md) y [04](04-frontend.md). Las de Contabilidad están en
[08](08-modulo-contabilidad.md#11-plan-por-fases-y-controles) y las de lo que ve el usuario, en
[09](09-auditoria-visual.md#10-plan-por-fases-y-controles); la [sección 6](#6-fases) ordena los tres planes en uno. Todas respetan las
restricciones del proyecto:

- monolito modular, sin microservicios (ADR-0003);
- RLS por `organization_id` en toda tabla nueva;
- nada que dependa de un servicio externo para funcionar;
- lo regulatorio se marca **[PC]**: lo confirma un contador o abogado local.

## 1. Principios que guían todas las correcciones

1. **Un dueño por tabla y por función.** Cada tabla la escribe un solo módulo. Los demás le piden
   las cosas por un contrato (`contracts/`) o reaccionan a sus eventos.
2. **Lo emitido no cambia.** Un documento emitido se conserva tal como salió. Reimprimir es volver
   a entregar el mismo documento, no dibujarlo otra vez con datos de hoy.
3. **Estado aislado.** Ningún módulo registra estado en un objeto global de una biblioteca (la
   lección de H-01).
4. **La interfaz solo ofrece lo que el usuario puede hacer.** El servidor sigue siendo la autoridad;
   la interfaz no debe prometer lo que el servidor va a rechazar (H-02).
5. **Las fronteras se verifican, no se recuerdan.** Cada regla nueva entra al verificador como
   trinquete: no se exige arreglar todo de golpe, pero no se deja empeorar.
6. **Un control se escribe una vez, donde pasan todos los caminos.** Es la lección del módulo de
   Contabilidad: la regla correcta ya existía, pero otra puerta miraba una marca, una lista o una fórmula
   distinta ([08](08-modulo-contabilidad.md)).
7. **La pieza común es el camino corto.** Casi todos los defectos visuales están en pantallas que no usan la pieza
   que ya lo hace bien. Hacerlo bien debe costar menos que hacerlo a mano, y CI debe notar cuando no se usa
   ([09](09-auditoria-visual.md#1-respuesta-corta)).

## 2. Plantillas, archivos y generación de documentos

### 2.1 Respuesta a la pregunta del documento pegado

El repositorio de archivos **no** debe gestionar plantillas. Las plantillas son configuración de la
**generación de documentos**: tienen versiones, variables, vista previa, publicación y una
asignación por tipo de documento. El repositorio guarda archivos. Lo que comparten es la
**infraestructura de archivos**: subida, análisis antivirus y almacenamiento.

El documento pegado lo afirma de Dynamics 365 y de Odoo. En [01](01-veracidad-del-documento.md),
A-19 (Odoo) queda verificada con su documentación oficial; A-11 (Dynamics 365) no se pudo
verificar desde este entorno.

### 2.2 Modelo de datos propuesto

Todas las tablas llevan `organization_id` y RLS `tenant_isolation` **forzada**, como
`document_nodes`.

| Tabla | Dueño | Qué guarda | Reglas |
|---|---|---|---|
| `files` | plataforma (`storage`) | Un registro por objeto guardado: clave, tamaño, tipo detectado por los bytes, SHA-256, nombre original, quién lo subió, **veredicto del antivirus, fecha del análisis y versión de las firmas** | Inmutable. Corrige H-05: los ocho sitios actuales pasan a apuntar aquí. Permite volver a analizar y poner en cuarentena por empresa. |
| `document_templates` | generación de documentos | Plantilla lógica: familia (factura, nota de crédito, cotización, orden de compra, recibo, estado de cuenta, correo), nombre, motor | Una familia tiene un catálogo de variables fijo |
| `document_template_versions` | generación de documentos | Cuerpo o `file_id`, número de versión, huella, quién la creó, quién la publicó y cuándo | **Inmutable** al publicarse. Estados: Borrador → Publicada → Archivada |
| `document_template_assignments` | generación de documentos | Qué versión se usa para cada familia, sucursal, idioma y tipo de comprobante, desde qué fecha | Una sola asignación vigente por combinación |
| `generated_documents` | generación de documentos | Por cada documento emitido: tipo y id, versión de plantilla usada, `file_id` del PDF, SHA-256, fecha de emisión, huella de los datos | Corrige H-03: reimprimir entrega este archivo |

### 2.3 Flujo de una plantilla

| Paso | Quién | Puertas |
|---|---|---|
| Crear o editar un borrador | `document_templates:manage` | El archivo pasa por la misma tubería de subida (política por propósito y antivirus antes de guardar) |
| Vista previa | `document_templates:manage` | Con datos de ejemplo del catálogo de variables, nunca con datos reales de terceros |
| Publicar | `document_templates:publish` | Valida que solo use variables del catálogo y que el renderizado de prueba termine. Deja registro en la auditoría. |
| Asignar | `document_templates:publish` | Con fecha de vigencia. Los documentos ya emitidos no cambian. |
| Archivar | `document_templates:publish` | Se conserva para reimprimir lo emitido con ella |

Los tres permisos (`view`, `manage` y `publish`) se declaran en un archivo de permisos del módulo
dueño, no en el de otro (T-08).

### 2.4 Catálogo de variables tipado

Cada familia publica sus variables con nombre, tipo, formato, ejemplo y si contiene datos
personales. La plantilla solo puede usar variables del catálogo. Esto da dos ventajas:

- la publicación se valida antes de producción;
- se sabe qué plantillas imprimen datos personales.

### 2.5 Un módulo «Generación de documentos» dentro del monolito

- **Entorno de Handlebars propio por familia**, como ya hace la factura tras H-01. Nunca el global.
- **Renderizador endurecido** (corrige H-04 antes de aceptar plantillas de usuarios):
  - Chromium con *sandbox*: quitar `--no-sandbox` y dar al contenedor lo que el *sandbox* necesita;
  - JavaScript desactivado en la página;
  - interceptación de peticiones que solo deja pasar `data:`, con `file:` y la red bloqueados;
  - un contexto de navegador nuevo por conversión;
  - tiempos máximos en la carga y en el PDF;
  - límite de tamaño de entrada;
  - la concurrencia acotada que ya existe (`MAX_CONCURRENT_RENDERS = 4`).
- **Un solo punto de emisión.** Emitir una factura, cotización u orden de compra genera el PDF con
  la versión asignada, lo guarda en `files` y lo registra en `generated_documents`.
- **Correos.** Las plantillas de correo pasan a ser una familia más, con su propio entorno.

### 2.6 Migración de lo que existe

1. Las etiquetas «Plantilla / Factura» del repositorio: inventario por empresa y aviso al
   administrador. Las que sean diseños reales se migran como borradores. La columna de tipo se
   elimina del repositorio.
2. La carpeta «Plantillas» buscada por su nombre (`documents.service.ts:283-293`) deja de crearse.
   Las existentes se conservan como carpetas normales.
3. `invoice-document.hbs` y las plantillas de correo pasan a ser la **versión 1 publicada** de su
   familia en cada empresa.

### 2.7 Cómo lo ve el usuario

Una sola pantalla, **Ajustes › Documentos y envío › Diseño de documentos**. Se entra por el tipo de documento, se
parte de un diseño que ya funciona, y la vista previa está al lado de las opciones. El detalle, con lo que hacen ocho
productos, está en [09, sección 4](09-auditoria-visual.md#4-la-pregunta-de-las-plantillas).

## 3. Corrección de los hallazgos concretos

| ID | Corrección | Criterio de aceptación |
|---|---|---|
| **H-01** | **Hecho** (`9dec9683`) | Prueba «leaves the global Handlebars helpers… untouched (H-01)» |
| **H-02** | **Hecho** (`ef455d34`) en el repositorio de archivos. El barrido de las demás pantallas encontró 166 acciones en 57 pantallas ([V-06](09-auditoria-visual.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)), ya corregidas salvo 20 de Contabilidad ([registro](10-registro-de-correcciones.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)) | Bloque «what a seat may change (H-02)» |
| **H-03** [PC] | Guardar el PDF al emitir (`generated_documents`). Reimprimir entrega el guardado. Si el documento se emitió antes del cambio y no tiene PDF guardado, reconstruirlo con los datos **congelados** en la factura, no con los vivos. | Prueba: emitir, cambiar la dirección, reimprimir y obtener la misma huella SHA-256 |
| **H-04** | Endurecimiento de §2.5 | Pruebas: una plantilla con `<script>`, con `file:///etc/passwd` y con una URL externa no ejecuta ni carga nada |
| **H-05** | Registro único `files` (§2.2), migrando los ocho sitios | Un análisis por empresa encuentra todos sus archivos desde una sola tabla |
| **H-06** | Hasta que exista el envío real, la solicitud de cotización debe decir **«Marcar como enviada»**, como ya dicen las cotizaciones y las órdenes de compra. Con el envío real: generar el documento, adjuntarlo y registrar destinatario, fecha y estado de entrega. | El botón dice lo que hace. Con envío real, cada envío deja un registro consultable. |
| **H-07** [PC] | Ver §3.1 | Ver §3.1 |
| **H-08** | **Hecho** (`fb026cb4`) | Cuatro pruebas en `tenant-job.spec.ts` y `plan-features.spec.ts`, y la recarga con la caché vencida en `verify:collections` |
| **H-09** | **Hecho** (`25a32100`) | `form-rows.spec.ts` lee todas las plantillas del cliente y falla si una fila se sigue por su posición |

### 3.1 H-07: quitar a alguien de la empresa no es borrar a la persona

1. **Dos operaciones distintas**, como ya hace «Bloquear y cerrar sesión»
   (`users.service.ts:1119-1150`):
   - **Quitar de la empresa** (inquilino): revoca membresía, roles y sesiones en esa empresa. No
     toca la identidad ni los datos de otras empresas.
   - **Borrar la cuenta** (plataforma): solo a petición de la propia persona o por un proceso de la
     plataforma, con su propio flujo y su plazo de conservación legal [PC].
2. **Reasignar lo que la persona posee** al quitarla: clientes, prospectos, oportunidades,
   cotizaciones y casos. El administrador elige a quién.
3. **Anonimizar en lugar de borrar** cuando haya historial: el registro conserva su autor como
   «persona eliminada», no un hueco.
4. **Corregir la contradicción** de `proposed_adjustment_evidence.uploaded_by_user_id`: es NOT NULL
   con ON DELETE SET NULL. Debe ser RESTRICT, porque la evidencia de auditoría necesita su autor.
5. **Notificaciones.** Una notificación no debe impedir quitar a nadie: que se borren con la
   membresía de esa empresa.
6. **Mensajes.** Usar `assertNoDependents` para decir qué estorba, y usar las mismas palabras que
   la pantalla.
7. **Pruebas.** Unitarias y de extremo a extremo para las cuatro situaciones comprobadas en vivo.
8. **[PC]** Cuánto tiempo deben conservarse las aceptaciones legales cuando la persona deja de
   usar el sistema.

## 4. Corrección de los hallazgos transversales

| ID | Corrección | Criterio de aceptación |
|---|---|---|
| **T-01** | Romper primero los ciclos baratos, los de un lado con 1 o 2 imports: `auth ↔ i18n`, `common ↔ currencies`, `common ↔ config`, `common ↔ markets`, `config ↔ roles`, `config ↔ shared`, `audit ↔ accounting`. | La componente cíclica baja de 45 carpetas, y el verificador la congela como trinquete |
| **T-02** | Regla `module-cycle` por componentes fuertemente conexas (Tarjan), no solo por pares | El ciclo de 7 módulos aparece en el informe del verificador |
| **T-03** | Contabilizar por `LedgerPostingRegistry` y eventos, nunca por el interior de contabilidad. Para `reportes`, una cara de lectura publicada por cada módulo: vistas SQL propiedad del dueño. | Los 16 pares prohibidos bajan en la línea base, empezando por `ventas → contabilidad` (35) |
| **T-04 / T-05** | Sustituir repositorios ajenos por servicios o puertos del dueño. Un solo escritor por tabla: `DocumentSequence` con un servicio de numeración propio, y `organizations` solo la escribe su carpeta. | Las 6 escrituras que cruzan módulo llegan a 0 |
| **T-06** | SQL solo sobre tablas propias o vistas publicadas. Una regla nueva del verificador que reconozca tablas ajenas en el SQL, como ya hace la herramienta de esta auditoría. | Las 174 tablas ajenas quedan congeladas y bajan |
| **T-07** | Partir `organization_settings` por dueño (`accounting_settings`, `payroll_settings`, `pos_settings`, …), cada una con RLS. Migrar columna a columna, con una vista de compatibilidad mientras dure. | Ninguna carpeta lee parámetros de otro módulo desde la tabla de identidad |
| **T-08** | Un archivo de permisos por módulo, y una regla que exija que cada dominio de permisos pertenezca a uno solo | `invoices.permissions.ts` deja de declarar `procurement`, `suppliers` y `bills` |
| **T-09** | Dividir `InvoicesService`: orquestación de la emisión, consultas y contexto de impresión. Dividir `UsersService`: membresía, identidad y perfil. | Ningún constructor nuevo supera 12 dependencias |
| **T-10** | Quitar `@Global` a `SharedModule`, `SaasModule` y `OrgSettingsModule`, exportando solo puertos. Alinear el comentario de `AiModule` con sus exportaciones. | Los tres módulos se importan explícitamente donde se usan |
| **T-11** | Eliminar `batch-processes` y `jurisdictions` de `MODULE_OF_FOLDER`, y validar la configuración contra el árbol | El verificador falla si una carpeta no está clasificada o si una entrada no existe |
| **T-12** | Mover `audit/adjustments/` y sus dos entidades a contabilidad (p. ej. `accounting/external-audit/`) | Desaparecen 4 de los 5 ciclos de dos de `audit/` |

## 5. Cliente web

| ID | Corrección | Criterio de aceptación |
|---|---|---|
| **F-01** | Borrar los 5 barriles sin uso. Mover el modelo de producto a `core/models` de verdad. El formato regional no debe depender de `features/settings`. Cargar `SettingsModal` y `CopilotPanel` de forma diferida. | 0 imports estáticos de la base a features |
| **F-02** | Publicar los catálogos maestros (almacenes, unidades, listas de precios) como biblioteca compartida con API explícita. Mover la insignia de IA a `shared/`. Extraer el asistente de alta de empresa. Romper `dashboard ↔ overview`. | Un verificador de fronteras para el cliente, como el del backend, con su línea base |
| **F-03** | Pruebas para `workflow` y `payroll` | Specs que cubran la edición de un flujo y el cálculo de una nómina |

## 6. Fases

Hay tres planes: el de esta página, el de Contabilidad (fases A a E) y el de lo que ve el usuario (también A a E).
Este es el orden conjunto. La pregunta que lo ordena es la misma en los tres: **¿qué está engañando hoy a alguien?**

| Orden | Qué se consigue | Este documento | [Contabilidad](08-modulo-contabilidad.md#11-plan-por-fases-y-controles) | [Lo que ve el usuario](09-auditoria-visual.md#10-plan-por-fases-y-controles) |
|---|---|---|---|---|
| **1** | Ninguna cifra queda mal y ninguna pantalla engaña | Fase 0 | Fase A | Fase A |
| **2** | Lo emitido no cambia nunca | Fase 1 | — | — |
| **3** | Cada persona puede hacer su trabajo, con el control debido | — | Fase B | Fase B |
| **4** | Aguanta el volumen de una empresa grande | — | C-37 | Fase C |
| **5** | Cada cosa está en su sitio y se llama de una sola forma | — | Fase C | Fase D |
| **6** | Diseño de documentos | Fase 2 | — | Fase E |
| **7** | Capacidades que hoy faltan | — | Fase D | — |
| **En paralelo, desde el principio** | Las fronteras del código y los controles de CI | Fases 3 y 4 | Fase E | Los controles |

Tres trabajos son el mismo, visto desde dos documentos, y se hacen una sola vez: una única puerta para cerrar el mes
(C-11 y V-28), los roles de fábrica (C-09 y V-19) y el menú de Contabilidad (C-32 y V-08).

Las fases de este documento:

| Fase | Contenido | Por qué en este orden |
|---|---|---|
| **0. Inmediata** | H-06 (el botón de las solicitudes), H-07 (pruebas y separar las dos operaciones), T-11, F-01 (barriles), regla de ciclos largos (T-02) | Bajo costo, alto riesgo evitado |
| **1. Integridad de lo emitido** | H-03 (conservar lo emitido) y H-04 (renderizador endurecido) | Lo emitido es la obligación más seria, y el endurecimiento es requisito de la fase 2 |
| **2. Dominio de plantillas** | §2 completo: registro de archivos, plantillas, versiones, asignaciones y pantalla propia | Sustituye la promesa sin función del repositorio |
| **3. Fronteras** | T-12, T-10, T-07, T-08, T-03 | De lo más barato a lo más profundo |
| **4. Cliente** | F-02, F-03 | Se apoya en las fronteras del backend ya limpias |

Cada fase se entrega con pruebas que fallan antes y pasan después, y sin desactivar ninguna
prueba existente.

**Los controles de CI van primero.** Contabilidad propone diez y la auditoría visual, 17. Casi todos parten de la
cifra de hoy, que solo puede bajar. Por eso se pueden encender antes de corregir nada: desde ese día, ningún defecto
de la lista crece.

## 7. Lo que no se recomienda

- **Microservicios.** El problema es de fronteras dentro del código, no de despliegue. Separar
  procesos con este acoplamiento convertiría imports en llamadas de red con los mismos ciclos.
- **Reescribir.** Los hallazgos se corrigen por partes, con el verificador como red de seguridad.
- **Cambiar todo el menú de una vez.** Primero los nombres, después los sitios, y las direcciones de hoy se conservan
  como alias ([09, sección 7.5](09-auditoria-visual.md#75-cómo-se-cambia-sin-romper-nada)).
- **Arreglar pantalla por pantalla lo que es de una pieza común.** Los permisos, los avisos, los errores y las listas se
  corrigen en el marco compartido; si no, el defecto vuelve en la pantalla siguiente.
- **Plantillas de usuario antes de la fase 1.** Sin el renderizador endurecido, aceptar HTML o
  Handlebars de un usuario es abrir SSRF y lectura de archivos del servidor.
