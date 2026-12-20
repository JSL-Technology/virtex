# ADR-0031 · Padrón de contribuyentes de la DGII como registro oficial local del mercado RD

**Estado:** Propuesta · 2026-12-20
**Decide:** dirección técnica (el diseño, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)); responsable del producto (que el archivo se sube ya corregido, 2026-12-20); la base legal para tratar los datos de las personas del padrón, a verificar con abogado local antes de producción
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0011](0011-infraestructura-celdas.md), [ADR-0012](0012-seguridad-zero-trust.md), [ADR-0013](0013-localizacion.md), [ADR-0023](0023-programa-de-cumplimiento.md), [ADR-0032](0032-virtex-business-network.md), [02](../02-tenencia-y-datos.md), [07](../07-localizacion.md), [Padrón RNC de la DGII](../../plataforma/padron-rnc/README.md)

## Contexto

En República Dominicana, VIRTEX necesita saber si un RNC o una cédula existe, de quién es y en qué estado
está. Lo necesita:

- al registrar la empresa y sus filiales;
- en la ficha de clientes y proveedores;
- al elegir el comprobante (B01/E31 o B02/E32);
- en la caja;
- en las compras;
- en los formatos de envío a la DGII.

Hoy:

- Valida solo con el dígito verificador (`isValidDominicanTaxId`, `markets/do/identity.ts:10`), en 16
  archivos.
- El prellenado llama a `api.digital.gob.do` (`DominicanTaxIdRegistry`,
  `localization/drivers/do/tax-id-registry.ts:28`), sin tiempo límite. Si falla, responde «no encontrado»
  en silencio. A un integrador que usaba otra ruta de ese dominio, la DGII le respondió en su foro que esa
  API no está en funcionamiento. La ruta que usa VIRTEX no se pudo probar desde la sesión.
- La DGII no tiene API para consultar RNC. Publica el listado de contribuyentes como un archivo
  descargable, que según su foro de ayuda se actualiza a diario.

Medido sobre el archivo del 19/12/2026 (803,417 filas, [evidencias](../../plataforma/padron-rnc/evidencias/README.md)):

- **Cobertura.** Trae a todos los contribuyentes, en todos sus estados. No trae a los «RNC Registrados» ni,
  en ese formato, el nombre comercial.
- **Rechazos de hoy.** El validador actual rechaza a 45 contribuyentes reales: 5 RNC y 40 cédulas, 36 de
  ellas activas. Además, un RNC de 8 dígitos no cabe en ningún formato. La lista que python-stdnum
  mantiene a mano confirma esos 5 RNC y el de 8 dígitos, pero ninguna de las 40 cédulas.
- **Límite del dígito.** Cerca de 1 de cada 10 números inventados cumple el dígito verificador.
- **Datos personales.** 296,340 filas son personas (cédulas y RNC que empiezan por 5), protegidas por la
  Ley 172-13.

Las APIs de terceros (servicios comerciales y librerías) sacan el dato de la misma DGII. Usarlas enviaría a
un tercero los clientes y proveedores de cada tenant.

El 20-12-2026, el responsable del producto decidió subir el archivo ya corregido. Corrige los nombres y los
errores antes de subirlo, conservando la integridad de los datos, y pide tomarlo como correcto e íntegro.

## Decisión

1. **El padrón de la DGII es el registro oficial de contribuyentes del mercado RD.**
   - Es una capacidad general del paquete de país ([ADR-0013](0013-localizacion.md)), no de un producto.
   - Business Network lo consume como uno más ([ADR-0032](0032-virtex-business-network.md)) y nunca lo usa
     como directorio.
2. **Registro local.**
   - Reemplaza a `DominicanTaxIdRegistry` detrás de la misma interfaz, `TaxIdRegistryLookup`.
   - Devuelve la razón social, el estado, el régimen, la actividad y la versión del padrón con su fecha.
   - Ninguna consulta de un número sale de VIRTEX. La llamada a `api.digital.gob.do` se retira.
3. **Regla de validación invertida.** Es la misma en todo VIRTEX, a través de una sola función del mercado
   (`validateTaxId`, `markets/queries/identity.ts:148`):

   | El número… | Resultado |
   |---|---|
   | está en el padrón | Válido, aunque falle el dígito verificador |
   | no está, pero cumple el dígito | «Sin verificar»: se vuelve a buscar con cada versión nueva |
   | no está y falla el dígito | Rechazado |

   Las validaciones que deben responder sin consultar la base usan una lista de excepciones generada del
   padrón en cada carga. Esa lista nunca se escribe a mano.
4. **El estado avisa; no bloquea por defecto.**
   - ACTIVO pasa.
   - SUSPENDIDO y CESE TEMPORAL avisan.
   - DADO DE BAJA, ANULADO y RECHAZADO dan un aviso fuerte en B01/E31 y en compras.
   - Qué debe bloquear, y en qué documentos: **a verificar con contador local**.
   - Cada aviso guarda la versión del padrón que lo produjo.
5. **La carga es la subida del archivo ya corregido**, con el patrón de las fuentes oficiales de datos de
   referencia (las tasas oficiales, FINB-03):
   - El responsable del producto corrige el archivo antes de subirlo (20-12-2026). VIRTEX lo toma como
     correcto e íntegro y guarda cada valor tal como viene, sin reescribir nada.
   - Lo sube un operador con `platform:reference_data:manage`. Cada subida queda en una bitácora con quién la
     hizo, cuándo, la huella SHA-256 del archivo y sus conteos.
   - La lectura es estricta: solo se aceptan formatos conocidos y probados, con la codificación declarada.
     Un formato desconocido, un byte que no corresponde a la codificación o una fila que no se puede leer
     rechazan el archivo. El rechazo indica la fila y la columna, y no se escribe nada.
   - Si la variación supera los umbrales, el archivo va a cuarentena y la versión vigente no cambia.
   - Cada versión guarda su diferencia con la anterior (altas, bajas y cambios de estado).
   - Las versiones cambian de una sola vez.
   - Hay alerta si la versión vigente supera un umbral configurable, de 48 horas al empezar. Se ajusta
     cuando se confirme cada cuánto publica la DGII.
   - Si la publicación de la DGII se puede consultar de forma automática, VIRTEX avisa cuando hay una
     versión más nueva. No la carga, porque vendría sin corregir. Es el efecto externo `reference_data`, así
     que desarrollo y CI no consultan nada, y empieza en modo de observación.
   - Si la DGII publica una API, se evalúa como segunda fuente detrás de la misma interfaz.
6. **Dónde vive.**
   - Son tablas globales, sin `organization_id`, registradas en `GLOBAL_TABLES` con su razón.
   - Son de solo lectura para `virtex_app`. Solo escribe el proceso de carga, que es del plano de control
     ([ADR-0011](0011-infraestructura-celdas.md)). Cada celda tiene su copia.
   - Lo que un tenant deriva del padrón (un aviso, una validación) se guarda en sus propios datos, con la
     versión usada y bajo su RLS ([02](../02-tenencia-y-datos.md), T2).
7. **Privacidad.**
   - Hay límites de consulta por usuario, por empresa y por dirección.
   - A un usuario anónimo solo se le dice si el número existe.
   - La búsqueda por nombre es solo para personas jurídicas (RNC que empiezan por 1 o 4).
   - No hay exportación masiva.
   - El uso es solo fiscal.
   - Cada versión tiene una retención definida.
   - Hay un proceso para pedidos de acceso, corrección y eliminación, que remite a la DGII como fuente.

   La base legal queda para un abogado local, antes de producción: la Ley 172-13 (artículos 27, 44 y 45),
   el artículo 47 del Código Tributario y los términos de uso de la DGII. Mientras tanto, se diseña para la
   lectura más estricta.
8. **La caja sin conexión** recibe una lista compacta de números de contribuyentes activos, sin nombres,
   con su versión.
9. **Las pruebas usan un padrón sintético `QA-`.** El archivo real nunca entra al repositorio ni a las
   pruebas. Los RNC reales de las pruebas se cambian por números sintéticos.
10. **No reemplaza los servicios oficiales de e-CF**: autenticación, recepción, estado, directorio,
    aprobación comercial, anulación y timbre. Cubre solo lo que la DGII no ofrece por API.

## Consecuencias

- VIRTEX acepta a los contribuyentes reales que hoy rechaza. Deja de presentar como verificado un número
  que solo cumple el dígito.
- Sale de la dependencia de un servicio externo que, según la DGII, no está en funcionamiento, y no envía
  los datos de sus clientes a terceros.
- La frescura depende de que el archivo corregido se suba a tiempo. Si se atrasa, la versión vigente se
  mantiene y la alerta de antigüedad lo avisa. Si la DGII cambia el formato, el archivo se rechaza hasta que
  el lector conozca el formato nuevo.
- La integridad de los valores depende de la corrección previa. VIRTEX guarda lo que se sube tal cual. La
  huella y la bitácora de cada subida permiten saber qué se cargó y quién lo subió.
- Cada celda guarda unos 247 MB: 164 MB de tabla y 83 MB de índices, medidos en el laboratorio.
- Un alta reciente puede faltar en el padrón hasta un día. Queda «sin verificar» y se resuelve sola con la
  siguiente versión.
- VIRTEX trata datos personales de 296,340 personas. Eso exige control de acceso, límites, retención y un
  proceso para los derechos de las personas. La salida a producción espera la opinión legal.
- La regla nueva toca 16 archivos. Se cambian todos a la vez, a través de una sola función y con sus
  pruebas.

## Estado en el código

Nada de esta decisión existe todavía. Hoy:

- `isValidDominicanTaxId` (`markets/do/identity.ts:10`) valida solo con el dígito verificador, y lo usan
  16 archivos.
- `DominicanTaxIdRegistry` (`localization/drivers/do/tax-id-registry.ts:28`) llama a
  `api.digital.gob.do`. El `HttpModule` se registra sin configuración
  (`localization/localization-provisioning.module.ts:61`).
- En `localization/services/localization.service.ts:373-378`, el dígito manda y la consulta solo prellena.
- 35 archivos de prueba usan 3 RNC reales.

Lo que se reutiliza:

- `currencies/official-rates.service.ts`;
- las tablas globales `exchange_rate_feeds` y `exchange_rate_feed_runs`
  (`shared/tenancy/tenant-table-classification.ts`);
- el efecto `reference_data` (`config/external-effects.ts`);
- el permiso `platform:reference_data:manage` (`security/platform-permissions.ts`).

Las rutas son relativas a `apps/backend/api/src/app/`. Las mediciones, los scripts y las fuentes que
sostienen esta decisión están en [docs/plataforma/padron-rnc/evidencias](../../plataforma/padron-rnc/evidencias/README.md).

## Cómo se verifica

Al construirse:

- **El lector.** Se prueba con el padrón sintético:
  - los valores se guardan tal como vienen, y un campo vacío queda vacío;
  - un formato desconocido, otra codificación o una fila que no se puede leer rechazan el archivo;
  - un archivo que supera los umbrales va a cuarentena;
  - la versión cambia de una sola vez;
  - la alerta de antigüedad se dispara.
- **El almacenamiento.** `verify:rls-runtime` y la clasificación de tablas confirman que las tablas del
  padrón son globales y que `virtex_app` no puede escribirlas.
- **La red.** Una prueba con la red bloqueada confirma que ninguna consulta de un número sale de VIRTEX.
- **La regla.**
  - Un número del padrón que falla el dígito se acepta.
  - Uno inventado que cumple el dígito queda «sin verificar».
  - Uno que no está y falla el dígito se rechaza.
  - La respuesta es la misma en los 16 usos.
- **La privacidad.** Hay pruebas de los límites de consulta, de la respuesta anónima sin nombre y de que
  no hay exportación.
- **Los datos de prueba.** Un verificador exige que todo RNC o cédula de las pruebas pertenezca al padrón
  sintético.
