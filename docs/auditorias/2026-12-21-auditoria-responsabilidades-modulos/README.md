# Auditoría de responsabilidades por módulo (21-dic-2026)

| Campo | Valor |
|---|---|
| Objeto auditado | `JSL-Technology/virtex`, rama `ccr-9b0cad08-7j3bvn`. Medición sobre **`39a4dace`** (antes de las correcciones) y **`ef455d34`** (después de H-01 y H-02). Contabilidad y la auditoría visual, sobre **`bbe84482`**; los recorridos completos, sobre **`25a32100`** (después de H-08 y H-09). |
| Fecha | 21 y 22 de diciembre de 2026 |
| Origen | Un documento pegado en la conversación, «Arquitectura de plantillas en un ERP», que afirma que el repositorio de archivos **mezcla responsabilidades**. Se conserva íntegro en [`evidencias/documento-pegado.md`](evidencias/documento-pegado.md). |
| Alcance | 1) Validar la veracidad del documento afirmación por afirmación. 2) Comprobar si el módulo de documentos mezcla responsabilidades. 3) Revisar **todos** los módulos del backend (77 carpetas) y del cliente web (34 features): mezcla de responsabilidades, acoplamiento y responsabilidades dispersas. 4) Evaluar robustez, escalabilidad, buenas prácticas y una sola responsabilidad por módulo. 5) Mostrar capturas de cada problema. 6) Analizar **el módulo de Contabilidad a fondo**: vistas, rutas, acciones, flujos, arquitectura de la información y construcción. 7) Auditar **lo que ve el usuario**: qué hace cada pantalla y dónde debería estar, permisos, flujos de punta a punta, volumen, accesibilidad y competencia. |
| Entorno | Desarrollo local: PostgreSQL 16, Redis, ClamAV con firmas de prueba, API y cliente web reales. Datos sintéticos `QA-`. Sin efectos externos y sin secretos en el repositorio. |
| Naturaleza | Dictamen técnico. **No es opinión jurídica ni fiscal.** Lo marcado **[PC]** debe confirmarlo un contador público autorizado o un abogado local. |

**Leyenda**

| Código | Significado |
|---|---|
| **CORREGIDO** | Defecto comprobado en vivo, corregido en esta rama y verificado con una prueba que fallaba antes y pasa después |
| **ABIERTO** | Defecto o carencia comprobada, sin corregir; la solución está en [06](06-recomendaciones-y-hoja-de-ruta.md) |
| **PREVENTIVO** | No es explotable hoy, pero lo sería en cuanto se construya lo que el documento propone |
| **[PC]** | Pendiente de confirmación con un contador o abogado local |

---

## El encargo

> «Continúa con lo que estás haciendo, solo quiero que pongas en cola lo siguiente, validar la veracidad
> del documento y verificar si es cierto que tiene mezcla de responsabilidades este módulo, también
> verifica cuales módulos tienen mescla de responsabilidades, acoplados o tienen responsabilidades
> dispersas o en otros módulos, a todo esto vas a citar evidencia, vas a evaluar la robustez,
> escalabilidad, buenas prácticas, una sola responsabilidad por módulo, y vas a hacer un informe
> completo de todos estos módulos que tienen esos problemas o no cumplen con los estándares exigidos,
> no escatimes y se proactivo, el tiempo y el dinero no son problemas, muestra capturas de los
> problemas que detectes como evidencia, no solo citar a donde están los problemas.»

**Ampliación del 21 de diciembre, a lo que ve el usuario:**

> «Antes de continuar, quiero que tomes lo siguiente en cuenta, cuando digo mezcla de responsabilidades no
> solo me refiero a nivel de código, tambien me refiero a nivel visual, mezcla de responsabilidades, flujos
> incorrecto, arquitectura incorrecta, principios incorrecto, acoplamiento, módulos o pantallas con
> responsabilidades o funciones en otras pantallas o dispersas, ect. a todo esto me refiero pero a nivel visual,
> como lo ve el usuario, por ejemplo la pantalla de repositorio debe de manejar plantillas de facturas u otros
> tipos de plantillas o debería de ser otro módulo? […] Analiza como lo hace la competencia para que tengas un
> panorama más claro y mucho más contexto y cita evidencia […] Ojo no te limines a lo que te estoy pidiendo, si
> hay algo que se debería de tomar en cuenta […] hazlo, se proactivo.»

La respuesta está en [09](09-auditoria-visual.md).

**Ampliación del 22 de diciembre, con prioridad:**

> «Dale prioridad al módulo de contabilidad y todas las visitas, rutas, acciones, ect. Que hay dentro de
> este módulo como por ejemplo libro mayor, ect. Vas a analizar cómo es su arquitectura actual y si es
> correcta y en caso que no cómo debería de ser, analiza el flujo, las acciones que se pueden hacer, ect.
> […] no de por hecho que cómo esta construido este modulo es la forma correcta, analizado y se objetivo
> […] ojo no solo te enfoques en el problema, tienes que justificar por que y cómo debería ser.»

Y después: «Cita evidencia de los hallazgos con fotos a donde aplique», «También toma en cuenta la
arquitectura de la información» y la verificación de las secciones 2.2 y 3.1 sobre el libro mayor. Todo está
en [08](08-modulo-contabilidad.md).

## 1. Respuesta corta

**¿Es cierto el documento?** En parte. Describe bien la pantalla (columna «Tipo», selector «No es
plantilla», subida desde el mismo sitio, mensaje de software malicioso), y casi todas sus
recomendaciones de seguridad **ya se cumplen**. Pero su diagnóstico central es impreciso y una de
sus afirmaciones es **falsa**:

- **Falso:** «el ERP utiliza internamente esas plantillas». Ningún módulo lee la etiqueta de
  plantilla. La factura se imprime con un `.hbs` fijo del código y los correos con los suyos
  ([captura 11](capturas/11-codigo-plantilla-es-una-etiqueta.png)).
- **Impreciso:** «mezcla de responsabilidades». El repositorio no gestiona plantillas: les pone
  una **etiqueta que nadie consume** y archiva las subidas en una carpeta que **busca por su
  nombre**. El problema real es doble: una **promesa sin función** y una responsabilidad
  (las plantillas) **dispersa** en tres sitios: `documents`, `invoices/templates` y
  `mail/templates`.
- **Su §9 ya se cumple:** «infectado» y «no se pudo analizar» ya son dos respuestas distintas
  (422 y 503), y el análisis ocurre **antes** de guardar, que es más estricto que los estados
  asíncronos que propone ([04](capturas/04-subida-eicar-rechazada-422.png),
  [05](capturas/05-escaner-sin-respuesta-503.png), [16](capturas/16-codigo-infectado-frente-a-no-disponible.png)).
- **Fuentes:** cita Odoo 13, una versión obsoleta. La 18 (verificada) imprime con wkhtmltopdf, que
  OWASP desaconseja para HTML no confiable. Los dos enlaces de Microsoft no se pudieron
  descargar desde este entorno; están en la lista de fuentes por descargar.

Detalle afirmación por afirmación: [01-veracidad-del-documento.md](01-veracidad-del-documento.md).

**¿Qué se encontró al revisar todo el sistema?** Nueve hallazgos concretos, cuatro de ellos
**corregidos en esta rama** con pruebas; doce hallazgos transversales del backend (T-01 a T-12), cuatro
del cliente web (F-01 a F-04), 41 de Contabilidad (C-01 a C-41) y 37 de lo que ve el usuario (V-01 a V-37). Lo
más grave no estaba en el documento:

- **H-01:** imprimir una factura rompía los correos de cobro hasta reiniciar el servidor.
- **H-08:** un minuto después de entrar, desaparecía del menú lo que la empresa paga.
- **H-09:** en 14 formularios, la fila enseñaba una línea y el documento guardaba otra. Un cobro mostraba 3 y
  aplicaba 118.
- **H-07:** «Eliminar usuario» mezcla quitar a la persona de la empresa con borrar su identidad
  global. Por eso su resultado depende de datos de otros módulos y de **otras empresas**, y borra
  registros de consentimiento legal.

| ID | Gravedad | Hallazgo | Estado | Capturas |
|---|---|---|---|---|
| **H-01** | **ALTA** | Imprimir una factura sustituía el helper `t` global de Handlebars que usan los correos. Desde ese momento y hasta un reinicio, todo aviso de cobro salía con «{{amount}}» literal. | **CORREGIDO** (`9dec9683`) | [14](capturas/14-codigo-helper-t-global-de-handlebars.png), [10](capturas/10-correo-aviso-antes-y-despues.png) → [14b](capturas/14b-codigo-handlebars-propio-del-renderizador.png), [10b](capturas/10b-correo-aviso-tras-la-correccion.png) |
| **H-02** | MEDIA | El repositorio ofrecía a un lector (sin `documents:manage`) subir archivos, cambiar el tipo, renombrar y eliminar; la API lo rechazaba con 403 después de que lo intentara. Solo «Nueva carpeta» estaba protegida. | **CORREGIDO** (`ef455d34`) | [06](capturas/06-lector-ve-acciones-de-gestion.png), [07](capturas/07-lector-sube-y-recibe-403.png), [08](capturas/08-lector-cambia-tipo-y-recibe-403.png), [13](capturas/13-codigo-acciones-sin-guardia-en-la-vista.png) → [06b](capturas/06b-lector-tras-la-correccion.png), [06c](capturas/06c-gestor-conserva-las-acciones.png), [13b](capturas/13b-codigo-acciones-con-guardia-tras-la-correccion.png) |
| **H-03** | **ALTA** [PC] | Reimprimir una factura **ya emitida** la dibuja con los datos del emisor **de hoy**: tras cambiar la dirección de la empresa, la B0200000001 se reimprime con la nueva. Lo impreso deja de coincidir con lo emitido. | ABIERTO | [09](capturas/09-factura-reimpresa-antes-y-despues.png), [15](capturas/15-codigo-reimpresion-con-datos-de-hoy.png) |
| **H-04** | MEDIA (PREVENTIVO) | El renderizador de PDF arranca Chromium con `--no-sandbox`, JavaScript activo y sin filtro de red. Hoy es aceptable porque la plantilla es fija y los datos se escapan; con plantillas subidas por el usuario, como propone el documento, sería SSRF y lectura de archivos locales. | PREVENTIVO | [27](capturas/27-codigo-renderizador-sin-endurecer.png) |
| **H-05** | MEDIA | Una sola tubería de subida, pero **ocho sitios** guardan la referencia a un archivo, cada uno con su columna y sus reglas. Solo dos guardan la huella SHA-256 y **ninguno** el resultado del análisis antivirus, así que no se puede volver a analizar ni poner en cuarentena lo de una empresa. | ABIERTO | [28](capturas/28-codigo-metadatos-de-archivos-dispersos.png) |
| **H-06** | MEDIA | «Enviar» en cotizaciones, órdenes de compra y solicitudes de cotización **solo cambia el estado**: no genera ni manda ningún documento. En las dos primeras el botón lo dice («Marcar como enviada»); en las solicitudes dice «Enviar a los proveedores». La factura es el único documento imprimible y no hay un servicio común de generación. | ABIERTO | [29](capturas/29-codigo-enviar-solo-cambia-estado.png), [v29d](capturas/v29d-solicitud-enviada-que-no-se-envia.png) |
| **H-07** | **ALTA** [PC] | «Eliminar usuario» quita la membresía **y** borra la identidad global si no le queda otra empresa. Con 30 claves foráneas hacia `users`, el resultado es 200, 409 o 400 según lo que la persona haya tocado en CRM, cotizaciones, notificaciones o auditoría, y según pertenezca o no **a otra empresa**. Además borra en cascada sus aceptaciones legales. | ABIERTO | [30a](capturas/30a-eliminar-miembro-confirmacion.png), [30b](capturas/30b-eliminar-miembro-rechazado.png), [30c](capturas/30c-miembro-sigue-en-la-empresa.png), [31](capturas/31-codigo-quitar-miembro-borra-identidad.png) |
| **H-08** | **ALTA** | Un minuto después de entrar, al vencer una caché, la empresa perdía del menú las funciones de su plan, y a su propio dueño se le decía «No incluido en tu plan». La sesión leía el plan con una conexión que la petición ya había devuelto. | **CORREGIDO** (`fb026cb4`) | [v26a](capturas/v26a-antes-menu-sin-lo-que-paga.png), [v26b](capturas/v26b-antes-propietario-acceso-denegado.png) → [v26c](capturas/v26c-despues-menu-completo.png) |
| **H-09** | **ALTA** | En 14 formularios con líneas, la fila se seguía por su posición. Al quitar una línea o rehacer la lista, la pantalla enseñaba una y el documento guardaba otra: importes, cantidades y cuentas. | **CORREGIDO** (`25a32100`) | [v35a](capturas/v35a-cobro-que-muestra-3-y-aplica-118.png), [v35b](capturas/v35b-factura-que-ignora-lo-escrito.png), [v35d](capturas/v35d-asiento-desaparece-la-de-300.png) → [v35e](capturas/v35e-cobro-corregido.png), [v35f](capturas/v35f-factura-corregida.png), [v35g](capturas/v35g-asiento-corregido.png) |

H-08 y H-09 salieron de la auditoría visual, donde son
[V-26](09-auditoria-visual.md#v-26-las-funciones-del-plan-desaparecían-al-minuto-de-entrar) y
[V-35](09-auditoria-visual.md#v-35-lo-que-se-veía-en-una-línea-no-era-lo-que-se-guardaba).

Los **hallazgos transversales** están en
[03-hallazgos-transversales-backend.md](03-hallazgos-transversales-backend.md) (T-01 a T-12) y
[04-frontend.md](04-frontend.md) (F-01 a F-04):

- un ciclo de dependencias que abarca **45 de las 77 carpetas**;
- un ciclo de **7 módulos** que el verificador de fronteras no detecta;
- **43 escrituras** directas en tablas de otro módulo;
- SQL escrito a mano sobre **174 tablas ajenas**;
- una tabla de configuración con **66 columnas**: 64 parámetros de trece grupos funcionales;
- un catálogo de permisos repartido en archivos que no corresponden a sus dominios;
- **16 archivos** de más de 1,000 líneas y **12 constructores** con 12 dependencias o más;
- 3 módulos `@Global` que ponen servicios de negocio al alcance de cualquier módulo;
- la carpeta `audit/` con dos responsabilidades: el registro de auditoría y un flujo contable, que
  causa 4 de sus 5 ciclos de dos ([captura 32](capturas/32-codigo-audit-dos-responsabilidades.png));
- en el cliente, una base (`core/`, `layout/`) que importa features y 67 imports entre features.

**¿Y el módulo de Contabilidad?** El corazón está bien construido: los asientos cuadran al centavo, lo
contabilizado no se puede cambiar y los estados coinciden con la base en 38 cuentas de 38. Las puertas de
entrada no: quién puede escribir, con qué tipo y con qué aprobación depende de la puerta. Son **41 hallazgos**
(13 de gravedad alta), todos abiertos, con 104 capturas. Los tres más serios:

- **C-01:** quien registra un asiento elige su tipo, y un gasto de 77,000 desapareció del estado de resultados
  y siguió en el balance ([captura](capturas/c01a-resultados-sin-el-gasto-de-77000.png)).
- **C-02:** la política de aprobación solo mira dos puertas de siete
  ([captura](capturas/c02c-asientos-de-300000-contabilizados.png)).
- **C-03:** se puede fusionar la cuenta «Clientes», y la empresa deja de poder facturar
  ([captura](capturas/c03c-no-se-puede-emitir-ninguna-factura.png)).

El detalle, la arquitectura propuesta y el plan están en [08-modulo-contabilidad.md](08-modulo-contabilidad.md).

**¿Y lo que ve el usuario?** El repositorio **no** debe manejar plantillas: guarda archivos. El diseño de los
documentos necesita su propia pantalla en Ajustes, con versiones, vista previa y publicación
([la respuesta completa](09-auditoria-visual.md#4-la-pregunta-de-las-plantillas)). No es un caso aislado:

- **Dónde está cada cosa.** De 117 entradas (88 de menú y 29 de Ajustes), 71 están bien, 27 deberían cambiar de
  sitio, 14 de nombre y 5 integrarse en otra. «Mi trabajo» y «Contabilidad» mezclan trabajos distintos
  ([mapa de hoy](capturas/v00a-las-areas-de-hoy.png), [propuesta](capturas/v00b-las-areas-propuestas.png)).
- **Los flujos.** De doce, tres se completan, cuatro tienen cortes y cinco se rompen para quien debería poder
  hacerlos. Almacén, por ejemplo, no puede trasladar mercancía
  ([captura](capturas/v20b-almacen-no-puede-trasladar.png)).
- **Los permisos.** El servidor rechazó cada acción que no correspondía, pero la pantalla ofrece 166 acciones que
  se van a rechazar, en 57 pantallas ([captura](capturas/v06b-consulta-departamentos-eliminar-rechazado.png)).
- **Lo que no pregunta.** Se puede cerrar un mes con una factura de proveedor sin aprobar
  ([captura](capturas/v28b-periodos-contables-cierra-sin-avisar.png)), y un clic borra un régimen de retención.
- **El volumen.** 55 de 73 listas no tienen páginas.

Son **37 hallazgos** (9 de gravedad alta) con 98 capturas; los ya corregidos están en el [registro](10-registro-de-correcciones.md). La comparación con ocho productos, la
arquitectura propuesta y el plan están en [09-auditoria-visual.md](09-auditoria-visual.md).

## 2. Evaluación contra los estándares pedidos

| Criterio | Dictamen | Base |
|---|---|---|
| **Una sola responsabilidad por módulo** | **No se cumple en general.** 52 de 77 carpetas del backend y 21 de 34 features del cliente tienen al menos un hallazgo mecánico. | [05](05-matriz-por-modulo.md), [17](capturas/17-codigo-servicios-con-demasiadas-responsabilidades.png), [19](capturas/19-tabla-organization-settings.png), [31](capturas/31-codigo-quitar-miembro-borra-identidad.png) |
| **Acoplamiento** | **Alto.** Una sola componente cíclica con 45 carpetas, 43 ciclos de dos carpetas, 16 pares de módulos prohibidos y 1,094 violaciones de frontera congeladas en la línea base. Tendencia levemente positiva: `forwardRef` bajó de 38 a 29 desde septiembre. | [20](capturas/20-terminal-verificador-de-fronteras.png), [21](capturas/21-matriz-ciclo-de-45-carpetas.png), [22](capturas/22-matriz-ciclo-entre-modulos.png) |
| **Responsabilidades dispersas** | **Sí, en cinco frentes:** plantillas (3 sitios), metadatos de archivos (8 sitios), configuración (66 columnas en identidad, leídas por 21 carpetas), permisos (dominios en archivos ajenos) y generación de documentos (solo existe para la factura). | [11](capturas/11-codigo-plantilla-es-una-etiqueta.png), [18](capturas/18-codigo-catalogo-de-permisos-disperso.png), [19](capturas/19-tabla-organization-settings.png), [28](capturas/28-codigo-metadatos-de-archivos-dispersos.png), [29](capturas/29-codigo-enviar-solo-cambia-estado.png) |
| **Robustez** | **Buena en la infraestructura** (RLS forzada, análisis antes de guardar, inmutabilidad fiscal en la base de datos, paso de verificación de un solo uso). **Débil en los límites entre módulos.** H-01 nació de un estado global compartido y H-07 de una operación que depende de tablas de otros módulos. | [16](capturas/16-codigo-infectado-frente-a-no-disponible.png), [24](capturas/24-terminal-rls-document-nodes.png), [10](capturas/10-correo-aviso-antes-y-despues.png), [30b](capturas/30b-eliminar-miembro-rechazado.png) |
| **Escalabilidad (del código y del equipo)** | **Limitada por el acoplamiento.** Hoy no se puede extraer ningún módulo sin arrastrar el ciclo. Renombrar una columna de `journal_entries` rompe, en ejecución y no al compilar, el SQL escrito a mano de 13 carpetas ajenas (16 en el caso de `organizations`). `InvoicesService` concentra 21 dependencias. | [21](capturas/21-matriz-ciclo-de-45-carpetas.png), [26](capturas/26-tabla-sql-crudo-sobre-tablas-ajenas.png), [17](capturas/17-codigo-servicios-con-demasiadas-responsabilidades.png) |
| **Buenas prácticas** | **Mixto.** Hay prácticas ejemplares (verificador de fronteras de tipo trinquete, política de subida por propósito, mapeo de errores de PostgreSQL a mensajes útiles). En contra: estado global mutable (H-01), permisos que solo comprobaba el servidor (H-02 y V-06, ya corregidos; quedan 20 acciones de Contabilidad), escrituras en tablas ajenas y features del cliente sin pruebas (workflow: 8,272 líneas y 0 specs). | [03](03-hallazgos-transversales-backend.md), [04](04-frontend.md), [V-06](09-auditoria-visual.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar) |
| **Lo que ve el usuario** | **La base es buena; su uso, desigual.** La pieza compartida ya sabe hacerlo bien, pero la mayoría de las pantallas no la usa: 2 de 35 plantillas de documento activan el modo de solo lectura y 11 de 73 listas usan el buscador. | [09](09-auditoria-visual.md#1-respuesta-corta), [v00a](capturas/v00a-las-areas-de-hoy.png), [v00c](capturas/v00c-ajustes-de-hoy-y-propuestos.png) |

**Prácticas que conviene conservar** (comprobadas en esta auditoría):

- una sola tubería de subida con política por propósito y análisis antes de guardar;
- RLS `tenant_isolation` **forzada** en `document_nodes`;
- separación entre el e-CF firmado y su representación impresa;
- documentos fiscales emitidos inmutables por *trigger*;
- verificador de fronteras que no deja empeorar la línea base;
- verificación reforzada (*step-up*) de un solo uso para borrar cuentas;
- un 409 con instrucciones («Desactívalo o archívalo en su lugar») cuando un borrado choca con una
  clave foránea, y `assertNoDependents`, que además dice qué registros estorban. En usuarios falta
  aplicarlo (ver H-07 en [03](03-hallazgos-transversales-backend.md)).

## 3. Documentos de este informe

| Documento | Contenido |
|---|---|
| [01-veracidad-del-documento.md](01-veracidad-del-documento.md) | Las afirmaciones del documento pegado, una por una: veredicto, evidencia (captura y archivo:línea) y fuentes primarias. |
| [02-modulo-documentos-y-plantillas.md](02-modulo-documentos-y-plantillas.md) | El módulo de documentos a fondo: P1–P3, H-01 a H-06, evaluación por criterio. |
| [03-hallazgos-transversales-backend.md](03-hallazgos-transversales-backend.md) | T-01 a T-12 en el backend, H-07 (usuarios), comparación con septiembre y notas por módulo. |
| [04-frontend.md](04-frontend.md) | F-01 a F-04 en el cliente web: la base que importa features, el acoplamiento entre features, las features sin pruebas y los permisos en la interfaz. |
| [05-matriz-por-modulo.md](05-matriz-por-modulo.md) | Las 77 carpetas y 34 features, criterio por criterio (generada por herramienta). |
| [06-recomendaciones-y-hoja-de-ruta.md](06-recomendaciones-y-hoja-de-ruta.md) | El diseño corregido para plantillas, archivos y generación de documentos en VIRTEX, la corrección de H-03 a H-07 y las fases con criterios de aceptación. |
| [07-metodo-y-verificacion.md](07-metodo-y-verificacion.md) | Cómo se midió, qué se ejecutó, comprobaciones del repositorio y límites del método. |
| [08-modulo-contabilidad.md](08-modulo-contabilidad.md) | El módulo de Contabilidad a fondo: vista por vista, flujos, C-01 a C-41, cuadre de los números, arquitectura de la información, construcción, competencia y plan. |
| [09-auditoria-visual.md](09-auditoria-visual.md) | Lo que ve el usuario: la pregunta de las plantillas, V-01 a V-37, doce flujos de punta a punta, la arquitectura de la información propuesta, la competencia, los estándares y el plan. |
| [10-registro-de-correcciones.md](10-registro-de-correcciones.md) | Cada corrección hecha después de la auditoría: la cita del hallazgo, la solución, su contraste con las reglas del encargo, el antes y el después, la evidencia y lo que no cubre. |
| [evidencias/](evidencias/) | Documento pegado, mediciones en JSON, salidas de terminal, anexos, registro de búsquedas y fuentes primarias con SHA-256. |
| [herramientas/](herramientas/README.md) | Los scripts que produjeron cada medición y captura, sin rutas de la máquina. |

## 4. Índice de capturas

Todas están en [`capturas/`](capturas/). Las de interfaz son del cliente web real contra el API
real con datos `QA-`. Las de código son fragmentos del repositorio en `ef455d34`, con las líneas
relevantes resaltadas, y cada una lleva su ruta y su rango de líneas. Las que empiezan por **c** son de
Contabilidad y las que empiezan por **v**, de la auditoría visual. Cada una se explica en su hallazgo, en
[08](08-modulo-contabilidad.md) y [09](09-auditoria-visual.md).

| Captura | Qué demuestra |
|---|---|
| [01](capturas/01-archivos-tres-nombres-y-columna-tipo.png) | El repositorio con la columna «Tipo» y el selector «No es plantilla» que describe el documento. |
| [02](capturas/02-archivos-carpeta-plantillas-y-etiqueta-factura.png) | La carpeta «Plantillas» creada por el sistema y un archivo etiquetado «Factura». |
| [03](capturas/03-vista-plantillas.png) | La vista «Plantillas» es un filtro del mismo repositorio. |
| [04](capturas/04-subida-eicar-rechazada-422.png) | El archivo de prueba EICAR se rechaza con 422 «contiene software malicioso». |
| [05](capturas/05-escaner-sin-respuesta-503.png) | Con el antivirus caído, la subida se rechaza con 503 «inténtalo de nuevo»: no se confunde con infectado. |
| [06](capturas/06-lector-ve-acciones-de-gestion.png) | Antes de H-02: un lector ve «Subir archivo», el tipo como selector editable y «Renombrar» y «Eliminar» en cada fila. «Nueva carpeta», que ya estaba protegida, no aparece. |
| [06b](capturas/06b-lector-tras-la-correccion.png) | Después de H-02: el lector ve la biblioteca y las descargas, nada más. |
| [06c](capturas/06c-gestor-conserva-las-acciones.png) | Después de H-02: quien tiene `documents:manage` conserva todas las acciones. |
| [07](capturas/07-lector-sube-y-recibe-403.png) | Antes de H-02: el lector sube un archivo y la API responde 403. |
| [08](capturas/08-lector-cambia-tipo-y-recibe-403.png) | Antes de H-02: el lector cambia el tipo y la API responde 403. |
| [09](capturas/09-factura-reimpresa-antes-y-despues.png) | H-03: la misma factura emitida, impresa con «Calle QA 3» y reimpresa con «Av. QA-33 Nueva Dirección 99». |
| [10](capturas/10-correo-aviso-antes-y-despues.png) | H-01: el aviso de cobro antes y después de imprimir una factura; después sale «{{amount}}». |
| [10b](capturas/10b-correo-aviso-tras-la-correccion.png) | H-01 corregido: el mismo flujo, el aviso sale con el importe. |
| [11](capturas/11-codigo-plantilla-es-una-etiqueta.png) | La «plantilla» es una columna que nadie más lee; la factura usa su `.hbs` fijo. |
| [12](capturas/12-codigo-carpeta-plantillas-por-nombre.png) | La carpeta «Plantillas» se busca por su nombre. |
| [13](capturas/13-codigo-acciones-sin-guardia-en-la-vista.png) / [13b](capturas/13b-codigo-acciones-con-guardia-tras-la-correccion.png) | H-02 en el código, antes y después. |
| [14](capturas/14-codigo-helper-t-global-de-handlebars.png) / [14b](capturas/14b-codigo-handlebars-propio-del-renderizador.png) | H-01 en el código, antes y después, con la prueba que lo fija. |
| [15](capturas/15-codigo-reimpresion-con-datos-de-hoy.png) | H-03 en el código: la impresión lee la empresa en vivo. |
| [16](capturas/16-codigo-infectado-frente-a-no-disponible.png) | El código que separa «infectado» (422) de «no disponible» (503). |
| [17](capturas/17-codigo-servicios-con-demasiadas-responsabilidades.png) | `InvoicesService` con 21 dependencias; los 12 constructores y 16 archivos más grandes. |
| [18](capturas/18-codigo-catalogo-de-permisos-disperso.png) | Permisos de un dominio declarados en el archivo de otro. |
| [19](capturas/19-tabla-organization-settings.png) | `organization_settings`: 66 columnas de trece grupos funcionales, leída por 21 carpetas. |
| [20](capturas/20-terminal-verificador-de-fronteras.png) | El verificador de fronteras: 1,094 violaciones congeladas en la línea base. |
| [21](capturas/21-matriz-ciclo-de-45-carpetas.png) | La componente cíclica de 45 carpetas. |
| [22](capturas/22-matriz-ciclo-entre-modulos.png) | El ciclo de 7 módulos. |
| [23](capturas/23-frontend-base-y-features-acopladas.png) | La base del cliente que importa features y las features que se importan entre sí. |
| [24](capturas/24-terminal-rls-document-nodes.png) | RLS activada **y forzada** en `document_nodes`, comprobada con el rol de la aplicación. |
| [25](capturas/25-tabla-escrituras-en-tablas-ajenas.png) | Escrituras y creaciones en entidades de otra carpeta. |
| [26](capturas/26-tabla-sql-crudo-sobre-tablas-ajenas.png) | SQL escrito a mano sobre tablas de otras carpetas. |
| [27](capturas/27-codigo-renderizador-sin-endurecer.png) | H-04: cómo se lanza Chromium y cómo se carga el HTML. |
| [28](capturas/28-codigo-metadatos-de-archivos-dispersos.png) | H-05: los ocho sitios que guardan referencias a archivos. |
| [29](capturas/29-codigo-enviar-solo-cambia-estado.png) | H-06: «Enviar» que solo cambia el estado. |
| [30a](capturas/30a-eliminar-miembro-confirmacion.png) | H-07: el diálogo de confirmación para eliminar a «QA Vendedora33». |
| [30b](capturas/30b-eliminar-miembro-rechazado.png) | H-07: el borrado rechazado con «No se puede eliminar: otros documentos o registros dependen de este». |
| [30c](capturas/30c-miembro-sigue-en-la-empresa.png) | H-07: la persona sigue en la empresa, con su rol. |
| [31](capturas/31-codigo-quitar-miembro-borra-identidad.png) | H-07 en el código y en la base de datos: la identidad se borra; 30 claves foráneas apuntan a `users`. |
| [32](capturas/32-codigo-audit-dos-responsabilidades.png) | T-12: `audit/` guarda el registro de auditoría y los ajustes del auditor externo; 16 de sus 17 imports hacia carpetas en ciclo salen de los ajustes. |

## 5. Cómo reproducir

1. Medir el backend y el cliente:
   `python3 -I herramientas/analizar_modulos.py <repo> evidencias/boundaries-config.json <salida.json>`
   y `python3 -I herramientas/analizar_frontend.py <repo> <salida.json>`.
2. Regenerar la matriz con `herramientas/matriz_por_modulo.py` (comando exacto en
   [05](05-matriz-por-modulo.md#cómo-se-regenera)).
3. Las capturas de código: `herramientas/evidencia_codigo.py` y `herramientas/fotografiar-html.js`.
4. Las capturas en vivo:
   - siembra con `herramientas/seed-33.ts`;
   - flujos con `herramientas/handlebars-vivo-33.ts`, `herramientas/usuarios-borrado-33.ts` y
     `herramientas/usuarios-borrado-2-33.ts`;
   - fotos con los `shots-*.js`.

   Todos usan datos `QA-` y escriben en `AUDITORIA_DIR`.
5. La auditoría visual y la de Contabilidad: sus guiones, uno por uno, en
   [herramientas/README.md](herramientas/README.md#auditoría-visual).
6. Las pruebas de las cuatro correcciones forman parte de las suites del proyecto:
   - `invoice-renderer.service.spec.ts`, prueba «leaves the global Handlebars helpers of the e-mail
     templates untouched (H-01)»;
   - `repository.spec.ts`, bloque «what a seat may change (H-02)»;
   - `tenant-job.spec.ts` y `plan-features.spec.ts`, para H-08;
   - `form-rows.spec.ts`, bloque «las filas de un formulario con líneas», para H-09. Lee todas las plantillas del
     cliente, así que el defecto no puede volver en otra pantalla.

El detalle está en [herramientas/README.md](herramientas/README.md) y en
[07-metodo-y-verificacion.md](07-metodo-y-verificacion.md).

## 6. Restricciones respetadas

- Solo desarrollo. Datos `QA-`. Ningún correo salió del equipo: el servidor de correo de desarrollo
  escucha en `localhost`.
- Sin secretos ni datos personales: las capturas muestran solo personas y empresas `QA-`.
- Sin microservicios: todas las recomendaciones mantienen el monolito modular (ADR-0003).
- Ninguna prueba se desactivó. Las cuatro correcciones añaden pruebas que fallaban antes del cambio.
- Lo regulatorio queda marcado **[PC]**: H-03, el borrado de aceptaciones legales en H-07 y las preguntas de
  [08](08-modulo-contabilidad.md#13-límites) y [09](09-auditoria-visual.md#11-límites).

## 7. Correcciones y matices honestos

- **Frontend, 217 → 177 + 34 + 6.** Una primera medición contó 217 imports de la base del cliente
  hacia features como acoplamiento. 177 son rutas diferidas de los manifiestos, que son la raíz
  de composición y están bien. 34 son barriles de compatibilidad de `core/api` (5 sin uso) y solo
  **6** son imports estáticos reales. El informe usa la cifra corregida.
- **H-07, 23502 → 400, no 500.** Una lectura del código sugirió que borrar a alguien con evidencias
  de auditoría daría un 500. La prueba en vivo dio **400 REQUIRED_VALUE_MISSING** («La solicitud no
  es válida. Revisa los datos e inténtalo de nuevo.»), porque el filtro de errores traduce 23502
  (`i18n-exception.filter.ts:390-394`). El informe usa el resultado en vivo.
- **`organization_settings` lo leen 21 carpetas.** 19 si se excluyen su dueño (`organizations`) y
  las migraciones (`database`). Se dan las dos cifras.
- **Escrituras dentro del mismo módulo.** `auth → users`, `auth → organizations`,
  `users → organizations` y `control-plane → organizations` cruzan carpetas, no módulos: las cuatro
  son del módulo `identidad`. Se cuentan porque violan la regla de dueño único de la tabla, no la
  frontera. Solo 6 de las 43 escrituras cruzan la frontera de módulo.
- **Módulos globales: 3, no 5.** Una primera clasificación contó como problemáticos cinco de los 18
  `@Global`. `AuditModule` y `AiModule` justifican en su propio código por qué son globales y se
  consumen por puertos, así que quedan tres: `SharedModule`, `SaasModule` y `OrgSettingsModule`.
- **Creaciones que no se guardan.** La caja arma objetos `Invoice` en memoria, nunca guardados,
  para reutilizar el generador del e-CF. No escribe en `invoices`: el acoplamiento es con la forma
  de la entidad ([captura 25](capturas/25-tabla-escrituras-en-tablas-ajenas.png)).
- **`forwardRef`: no todos esconden un ciclo.** T-11 lo decía así y se corrigió: 16 de los 29 sobran.
- **H-06, el botón.** Se decía que los tres «Enviar» inducían a error. En vivo, las cotizaciones y las órdenes ya
  dicen «Marcar como enviada»; solo falta la solicitud de cotización.
- **Acciones sin permiso: 166, no 163.** Una regla más fina encontró tres más. La comprobación en vivo se hizo con la
  lista de 163.

## 8. Decisiones que corresponden al responsable del producto

1. **Prioridad de H-03 y H-07** frente a la hoja de ruta de verticales. La propuesta está en
   [06](06-recomendaciones-y-hoja-de-ruta.md).
2. **[PC]** Para H-03: si la representación impresa de un e-CF debe reproducir exactamente los datos
   del emisor en la fecha de emisión. Para H-07: cuánto tiempo deben conservarse las aceptaciones
   legales de una persona que deja la empresa.
3. **Contabilidad:** aprobar la fase A y resolver, con un contador, las cinco preguntas de
   [08, sección 13](08-modulo-contabilidad.md#13-límites).
4. **Lo que ve el usuario:** aprobar la fase A de [09, sección 10](09-auditoria-visual.md#10-plan-por-fases-y-controles)
   y la arquitectura propuesta. Conviene probar esta antes con personas ajenas al proyecto: las ocho tareas están en
   [09, sección 7.6](09-auditoria-visual.md#76-cómo-se-comprueba-antes-de-construir).
5. **El orden entre los tres planes.** La propuesta conjunta está en
   [06, sección 6](06-recomendaciones-y-hoja-de-ruta.md#6-fases).
