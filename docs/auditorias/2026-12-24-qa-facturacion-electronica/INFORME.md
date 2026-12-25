# Auditoría QA de la facturación electrónica (e-CF) de Virtex

República Dominicana · 23 al 25 de diciembre de 2026 · Commit auditado: `de0f62de`

**Contenido:** [1. Resumen](#s1) · [2. Alcance y límites](#s2) · [3. Matriz por tipo](#s3) · [4. Casos de prueba](#s4) · [5. Hallazgos](#s5) · [6. Cumplimiento](#s6) · [7. Calificación](#s7) · [8. Plan](#s8) · [9. Pendiente de la DGII](#s9)

<a id="s1"></a>

## 1. Resumen ejecutivo

> **Dictamen: APTO CON CORRECCIONES.** No conviene emitir la primera factura real hasta cerrar el bloque A, que incluye un hallazgo crítico.

**¿Se puede facturar electrónicamente con lo que hay hoy?** Todavía no con seguridad. El núcleo funciona: Virtex emite los diez tipos de e-CF, y los 150 comprobantes firmados durante la auditoría pasaron el esquema oficial de la DGII y la verificación de firma con herramientas ajenas al producto. En pesos, los importes coincidieron al centavo con mi cálculo, el XML y el asiento. Ningún e-NCF se repitió ni se perdió, ni con 24 ventas a la vez ni al tumbar el servidor con 15 facturas en curso. Lo que falla está alrededor de ese núcleo.

**¿Qué lo impide?**

| Problema | Hallazgos |
|---|---|
| Al pasar de pruebas a producción, Virtex rechaza los rangos reales que coinciden con los de prueba. | [FE-01](#fe-01) (crítico) |
| El PDF y el ticket no cumplen el formato de la DGII. Durante una caída salen sin la leyenda de contingencia. | [FE-02](#fe-02), [FE-03](#fe-03), [FE-05](#fe-05) |
| Las ventas anónimas de la caja llevan una etiqueta vacía, y la DGII advierte que las etiquetas vacías provocan rechazos. | [FE-04](#fe-04) |
| La pantalla dice una cosa y el sistema registra otra: una corrección «sin importes» acredita dinero, una rebaja devuelve mercancía al inventario, la caja cobra 1 cuando se escribe 1.5 y la devolución queda con otro medio de pago. | [FE-06](#fe-06) a [FE-09](#fe-09) |
| Un e-CF recibido se puede alterar después de firmado, y Virtex muestra los datos falsos. | [FE-13](#fe-13) |
| Según a quién factures: al Estado, en dólares con retención, compras a informales o al exterior, y productos con impuesto selectivo desde el 1 de enero. | [FE-10](#fe-10), [FE-11](#fe-11), [FE-12](#fe-12), [FE-14](#fe-14) |

**¿Qué se corrige primero?**

1. **Bloque A, para cualquier empresa:** [FE-01](#fe-01) a [FE-09](#fe-09) y [FE-13](#fe-13).
2. **Bloque B, según tus clientes y productos:** [FE-10](#fe-10), [FE-11](#fe-11), [FE-12](#fe-12) y [FE-14](#fe-14). Este último tiene fecha: 1 de enero de 2027.
3. **Bloque C:** los 21 hallazgos medios y los 10 bajos.

**Lo que este informe no afirma.** No se transmitió nada a la DGII, así que la aceptación real de los comprobantes sigue sin demostrarse. Los estados «aceptado» o «rechazado» de las capturas se sembraron en la base de datos local.

Total: **45 hallazgos** (1 crítico, 13 altos, 21 medios y 10 bajos).

<a id="s2"></a>

## 2. Alcance, commit auditado, entorno y limitaciones

### 2.1 Alcance

Se auditó lo que pediste: configuración fiscal, emisión desde el portal y el POS, notas, cálculos y asientos, XML, firma, QR, representación impresa, ciclo de vida, contingencia, recepción, seguridad, rendimiento y experiencia de uso. Quedaron fuera los trámites ante la DGII, los demás módulos y cualquier corrección de código. Ningún archivo del producto fue modificado.

### 2.2 Entorno

| Elemento | Valor |
|---|---|
| Commit | `de0f62de` (`main`, 23/12/2026) |
| Sistema | Ubuntu 24.04, 4 núcleos, 16 GB; Node 22.24, PostgreSQL 16.16, Redis 7.0.15 |
| Aplicaciones | API en el puerto 3000, portal en el 4200 y POS en el 4300, en modo desarrollo |
| Variables | `DEV_SEED=true`, `SIGNING_ALLOW_TEST_CERTIFICATES=true`, `EXTERNAL_EFFECTS=none` |
| Base de datos | 301 migraciones aplicadas; la API trabaja con el rol `virtex_app`, sujeto al aislamiento por empresa de PostgreSQL |
| Navegador | Chromium manejado con Playwright 1.63 |
| Verificación externa | `xmllint` (libxml2 2.9.14), `xmlsec1` 1.2.39, `zbarimg` 0.23.93, `openssl` |

**Empresas y perfiles.** Los nombres son ficticios.

| Empresa | RNC | Ambiente | Uso |
|---|---|---|---|
| A · Colmado La Esquina SRL | 130456781 | Certificación | Casi toda la auditoría |
| B · Empresa de pruebas Virtex | 131190316 | Producción (solo en local) | Paso a producción, rangos agotados, contingencia en papel e intentos de acceso a la empresa A |

Perfiles usados: administrador (Dev User), vendedor (Valentina Prueba), contador (Conrado Prueba) y cajero (Camilo Prueba).

### 2.3 Cómo se verificó cada afirmación

| Etiqueta | Significado |
|---|---|
| **Interfaz** | Usado en la pantalla, como lo haría un usuario. |
| **API** | Petición directa al servidor. |
| **Prueba automatizada** | Resultado de una prueba del repositorio ejecutada en esta auditoría. |
| **Código** | Solo lectura de código. |
| **Pendiente DGII** | Depende de una respuesta real de la DGII. |
| **No verificable** | No se pudo comprobar; se explica por qué. |

Casi todas las imágenes son recortes de la zona del problema, con un enlace a la captura completa. Una franja gris con tres puntos indica que se omitió una parte de la misma captura. Los recuadros rojos y los rótulos oscuros también los añadió la auditoría.

### 2.4 Datos sembrados en la base de datos

Sin transmitir a la DGII no hay respuestas suyas. Para ver esas pantallas se escribieron estos estados a mano. **Los códigos y mensajes de rechazo son inventados.**

| Comprobante | Estado sembrado |
|---|---|
| E310000000002, E410000000001, E430000000001 | Aceptado |
| E310000000003 | Aceptado condicional |
| E440000000001 | En proceso |
| E310000000005 | Resultado desconocido |
| E320000000002, E320000000007 | Rechazado, número reutilizable (después se reemitieron) |
| E310000000006 | Rechazado, número consumido (se reemitió como E310000000020) |
| E310000000017, E310000000018, E310000000086, E320000000139 | Rechazado |

También se simularon estas situaciones:

- **En la base de datos:** una factura sin firmar (E310000000082, ya restaurada), una petición interrumpida que dejó la clave de idempotencia «en curso», y un certificado vencido, cambiando su fecha.
- **En el navegador:** la sesión vencida, borrando sus cookies; la respuesta perdida, descartándola en el camino; y la caja sin conexión, cortando la red del navegador.

### 2.5 Limitaciones

1. **La transmisión a la DGII no se pudo comprobar.** `EXTERNAL_EFFECTS=none` bloquea todas las salidas. Para Virtex equivale a un corte de comunicación: el envío falla y el comprobante queda en espera.
2. **Los reintentos automáticos no se ejercitaron.** Con ese bloqueo, el proceso que reintenta y consulta cada 5 minutos termina sin hacer nada. Los reenvíos se probaron a mano, y el proceso automático solo se leyó en el código.
3. **No se probó con un certificado real.** En modo producción la API exige el almacén de autoridades certificadoras (`SIGNING_TRUSTED_CA_BUNDLE_DO`), que no está disponible aquí.
4. **La impresión se revisó en PDF y en la vista del ticket,** no en una impresora térmica.
5. **Un solo navegador:** Chromium. No se probaron Safari ni Firefox.
6. **El rendimiento es local.** Sirve para comparar y encontrar cuellos de botella, no para prometer capacidad en producción.
7. **La factura de 1,001 líneas** se preparó en pantalla con una línea y la petición se amplió en tránsito.
8. **La competencia no se probó.** La nota de competitividad se basa en lo que cada proveedor publica.
9. **El contenedor de trabajo se reinició** el 24/12 a las 09:30 UTC. La base de datos se conservó y las pruebas siguieron sobre ella.

### 2.6 Documentos oficiales y vigencia

Se usaron los documentos de `docs/fiscal/do-republica-dominicana/`. Las huellas SHA-256 de los archivos coinciden con `SHA256SUMS.txt`. El 24/12/2026 se comparó el índice con la [página de documentación de e-CF de la DGII](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx): de sus 33 documentos, 31 tienen la misma fecha de modificación. Las dos diferencias no afectan al resultado:

- **Informe Técnico e-CF:** la web indica 16/10/2026 y el índice, 16/10/2025. El PDF del repositorio se creó el 16/10/2026, así que parece una errata del índice.
- **Instructivo del Facturador Gratuito:** cambió el 16/12/2026. No aplica a Virtex.

La DGII no permitió descargar los archivos de forma automática (respuesta 403), por lo que no se compararon byte a byte.

| Referencia en este informe | Documento | Versión o fecha |
|---|---|---|
| **Informe Técnico** | [Informe Técnico e-CF](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf) (TEC-01) | 1.0, marzo de 2026 |
| **Modelos de RI** | [Representación Impresa, modelos ilustrativos](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Representaci%C3%B3n%20Impresa%20(Modelos%20ilustrativos).pdf) (TEC-02) | 1.0, 22/04/2025 |
| **Emisores Electrónicos** | [Descripción Técnica Servicios Emisores Electrónicos](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion%20Tecnica%20Emisores%20Electronicos.pdf) (TEC-03) | 1.0, 29/05/2026 |
| **Servicios DGII** | [Descripción Técnica Servicios DGII](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Descripcion%20Tecnica%20Servicios%20DGII.pdf) (TEC-04) | 1.0, 29/05/2026 |
| **Estándares de Comportamiento** | [Estándares de Comportamiento Esperado en la Integración](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Estandares%20de%20Comportamiento%20Esperado%20en%20la%20Integracion.pdf) (TEC-05) | 1.0, 06/11/2026 |
| **Formato e-CF** | [Formato Comprobante Fiscal Electrónico](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Formatos%20XML/Formato%20Comprobante%20Fiscal%20Electr%C3%B3nico%20(e-CF)%20V1.0.pdf) (XML-14) | 1.0, 30/10/2025 |
| **Instructivo de Contingencia** | [Instructivo de Contingencia de FE](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Instructivo%20de%20Contingencia%20de%20FE.pdf) (INS-10) | 15/10/2026 |
| **Ley 32-23** | [Ley General de Facturación Electrónica](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/32-23.pdf) | 2023 |
| **Decreto 587-24** | [Reglamento de la Ley 32-23](https://dgii.gov.do/legislacion/decretos/Documents/2024/Decreto587-24.pdf) | 2024 |
| **Decreto 254-06** | [Reglamento de comprobantes fiscales](https://dgii.gov.do/legislacion/decretos/Documents/2006/Decreto254-06.pdf) | 2006 |
| **Norma 05-19** | [Tipos de comprobantes especiales](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma05-19.pdf) | 2019 |

Todas las consultas a dgii.gov.do se hicieron el 24/12/2026. En cada hallazgo se indica si la regla es una **obligación legal**, un **requisito técnico de la DGII** o una **buena práctica**.

<a id="s3"></a>

## 3. Matriz por tipo de e-CF

La columna XSD y la columna Firma indican cuántos comprobantes firmados se verificaron con `xmllint` y `xmlsec1`. Son todos los que hay en la base, incluidas las cuatro versiones rechazadas que Virtex conserva. La transmisión es «No verificable» en todos los tipos, porque no se envió nada a la DGII.

| Tipo | Interfaz | API | Cálculo | XSD | Firma | Impresión | Transmisión | Resultado |
|---|---|---|---|---|---|---|---|---|
| **E31** Crédito fiscal | Sí: portal, POS y POS sin conexión | Sí | Correcto en pesos. La retención en dólares sale mal ([FE-11](#fe-11)) | 75/75 | 75/75 | No cumple el formato ([FE-02](#fe-02), [FE-03](#fe-03)) | No verificable | Se emite; hay que corregir la impresión |
| **E32** menor de RD$250,000 | Sí: portal, POS y POS sin conexión | Sí | Correcto | 44/44, más 4 resúmenes RFCE | 44/44 | No cumple el formato ([FE-02](#fe-02), [FE-03](#fe-03)) | No verificable. Riesgo de rechazo en ventas anónimas ([FE-04](#fe-04)) | Se emite; aclarar [FE-04](#fe-04) con la DGII |
| **E32** desde RD$250,000 | Sí, con el comprador identificado. Sin identificar se rechaza, como debe ser | Sí | Correcto | 2/2 (el original rechazado y su reemisión) | 2/2 | No cumple el formato ([FE-02](#fe-02)) | No verificable | Se emite |
| **E33** Nota de débito | Sí, desde la factura | Sí | Correcto | 3/3 | 3/3 | No cumple el formato ([FE-02](#fe-02)) | No verificable | Se emite |
| **E34** Nota de crédito | Sí: portal y POS | Sí | Correcto. La nota de corrección lleva importe y no debería ([FE-06](#fe-06)) | 16/16 | 16/16 | No cumple el formato ([FE-02](#fe-02), [FE-03](#fe-03)) | No verificable | Se emite, con dos defectos de efecto ([FE-06](#fe-06), [FE-07](#fe-07)) |
| **E41** Compras | Sí, desde Compras | La usa la pantalla; no se probó aparte | Correcto, retenciones incluidas | 1/1 | 1/1 | **No existe** ([FE-12](#fe-12)) | No verificable | Se emite, pero no se puede entregar |
| **E43** Gastos menores | Sí, desde Compras | La usa la pantalla; no se probó aparte | Correcto | 1/1 | 1/1 | **No existe** ([FE-12](#fe-12)) | No verificable | Se emite, sin impresión |
| **E44** Regímenes especiales | Sí | No se probó aparte | Correcto | 1/1 | 1/1 | No cumple el formato ([FE-02](#fe-02)) | No verificable | Se emite |
| **E45** Gubernamental | **No** a un cliente del Estado ([FE-10](#fe-10)). Sí, con un rodeo: registrarlo como «Persona jurídica» | Sí, enviando retención 0 y un motivo | Correcto | 4/4 | 4/4 | No cumple el formato ([FE-02](#fe-02)) | No verificable | Solo con rodeo |
| **E46** Exportaciones | Sí, en pesos y en dólares | No se probó aparte | Correcto | 2/2 | 2/2 | No cumple el formato y sale en inglés ([FE-02](#fe-02)) | No verificable | Se emite |
| **E47** Pagos al exterior | Sí, desde Compras | La usa la pantalla; no se probó aparte | La retención en dólares sale mal ([FE-11](#fe-11)) | 1/1 | 1/1 | **No existe** ([FE-12](#fe-12)) | No verificable | Se emite con la retención errónea |

<a id="s4"></a>

## 4. Casos de prueba ejecutados

**Estados.** «Cumple»: el resultado fue el esperado. «Falla»: hay un hallazgo asociado. «Parcial»: cumple lo principal, con un defecto asociado. «No ejecutado»: se explica por qué. Salvo que se diga otra cosa, cada caso se hizo en la interfaz.

### 4.1 Configuración inicial

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-1.01 | Administrador · Interfaz | Guardar el perfil fiscal con RNC 130456781 y repetir con un dígito erróneo | Acepta el válido y rechaza el otro | Lo guarda. El erróneo se rechaza con un mensaje claro | Cumple | [C1-01](evidencias/C1-01-perfil-empresa-guardado.png) |
| CP-1.02 | Administrador · Interfaz | Subir el certificado correcto | Queda activo | Activo, con titular, RNC y vencimiento | Cumple | [C1-09](evidencias/C1-09-certificado-correcto.png) |
| CP-1.03 | Administrador · Interfaz | Subirlo con la contraseña errónea | Rechazo que explique la causa | «No se pudo abrir el certificado: archivo inválido o contraseña incorrecta» | Cumple | [C1-02](evidencias/C1-02-certificado-clave-erronea.png) |
| CP-1.04 | Administrador · Interfaz | Subir el certificado de otra empresa | Rechazo | «Este certificado es de otra empresa: «Distribuidora del Cibao SRL», RNC 101010632. El de tu empresa es 130456781» | Cumple | [C1-03](evidencias/C1-03-certificado-otra-empresa.png) |
| CP-1.05 | Administrador · Interfaz | Subir uno vencido | Rechazo | «El certificado digital venció el 18/12/2026. Carga el certificado renovado…» | Cumple | [C1-04](evidencias/C1-04-certificado-vencido.png) |
| CP-1.06 | Administrador · Interfaz | Subir uno sin identificador fiscal | Rechazo | Explica que no encontró el RNC ni la cédula y qué debe contener | Cumple | [C1-05](evidencias/C1-05-certificado-sin-identificador.png) |
| CP-1.07 | Administrador · Interfaz | Subir un archivo dañado con extensión .p12 | Rechazo | «Aquí no se admite este tipo de archivo» | Cumple | [C1-06](evidencias/C1-06-certificado-archivo-corrupto.png) |
| CP-1.08 | Administrador · Interfaz, y API para emitir | Subir el certificado de una persona física y emitir | Lo admite; la DGII exige certificado de persona física | Lo admite, avisa de que debe ser representante autorizado y firma bien (E310000000085) | Cumple | [C1-07](evidencias/C1-07-certificado-persona.png) |
| CP-1.09 | Administrador · Interfaz | Subir uno que vence en 5 días y usar la aplicación | Aviso de vencimiento cercano | Ningún aviso en ninguna pantalla | Falla: [FE-22](#fe-22) | [C1-31](evidencias/C1-31-certificado-por-vencer-ajustes.png) |
| CP-1.10 | Administrador · Interfaz | Registrar un rango para cada uno de los diez tipos | Quedan en vigor | Los diez, en vigor | Cumple | [C1-18](evidencias/C1-18-rangos-validos.png) |
| CP-1.11 | Administrador · Interfaz | Registrar un rango vencido | Rechazo | «La autorización venció el 20/12/2026: un rango vencido no puede registrarse para emitir» | Cumple | [C1-10](evidencias/C1-10-rango-vencido.png) |
| CP-1.12 | Administrador · Interfaz | Registrar un rango superpuesto | Rechazo | Dice con qué rango choca | Cumple | [C1-17](evidencias/C1-17-rango-solapado.png) |
| CP-1.13 | Administrador · Interfaz | Registrar un rango de otra serie | Rechazo | «La serie «B» no es una que DGII admita para el tipo de comprobante E31…» | Cumple | [C1-13](evidencias/C1-13-rango-serie-otro-tipo.png) |
| CP-1.14 | Administrador · Interfaz y API | Registrar un rango con números de 11 dígitos | Rechazo | «Rango registrado» | Falla: [FE-26](#fe-26) | [C1-14](evidencias/C1-14-rango-11-digitos.png) |
| CP-1.15 | Administrador · Interfaz y API | Registrar un rango E34 sin vencimiento | Lo acepta: la DGII no da vencimiento a E32 ni E34 | Exige la fecha | Falla: [FE-27](#fe-27) | [C1-25](evidencias/C1-25-e34-exige-vencimiento.png) |
| CP-1.16 | Administrador de B · Interfaz y API | Emitir 6 facturas a la vez con un rango de 3 números | 3 emitidas y 3 rechazos claros | Exactamente eso, sin repetir ni saltar números | Cumple | [C1-27](evidencias/C1-27-rango-agotado-emision.png) |
| CP-1.17 | Administrador · Interfaz | Registrar el rango siguiente con números libres en el actual | Relevo automático o aviso | Retira el actual sin avisar | Falla: [FE-25](#fe-25) | [C1-29](evidencias/C1-29-rango-relevo-con-numeros-sin-usar.png) |
| CP-1.18 | Administrador · Interfaz | Pasar la empresa B a producción | Pide contraseña y confirmación | Las pide | Cumple | [C1-19](evidencias/C1-19-cambio-a-produccion-1.png), [C1-20](evidencias/C1-20-en-produccion.png) |
| CP-1.19 | Administrador · Interfaz y API | Registrar en producción un rango que empieza en 1 | Lo acepta | Lo rechaza por los rangos de prueba | Falla: **[FE-01](#fe-01)** | [C1-21](evidencias/C1-21-rango-produccion-rechazado.png), [C1-30](evidencias/C1-30-produccion-rango-desde-1-rechazado.png) |
| CP-1.20 | Administrador · API | Tras pasar a producción, reenviar un comprobante de prueba | No debe salir hacia producción | Se niega: el comprobante queda atado al ambiente en que nació | Cumple | Respuesta `submission_environment_changed` |
| CP-1.21 | Administrador · Interfaz | Crear un cliente con RNC erróneo y con uno válido | Rechaza y acepta | «El RNC no es válido. Revisa que esté completo y bien tecleado» | Cumple | [C1-23](evidencias/C1-23-cliente-rnc-invalido.png), [C1-24](evidencias/C1-24-cliente-creado.png) |
| CP-1.22 | Administrador de A y de B · Interfaz | Mirar «Conexión con DGII» sin haber enviado nada | «Sin comprobar» | «Funciona», en verde | Falla: [FE-24](#fe-24) | [C1-02](evidencias/C1-02-certificado-clave-erronea.png), [C1-20](evidencias/C1-20-en-produccion.png) |

### 4.2 Emisión por tipo

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-2.01 | Administrador · Interfaz | E31 con tres líneas, descuento y dos tasas | Emitido | E310000000001, RD$2,962.00 | Cumple | [C2-05](evidencias/C2-05-e31-emitida.png) |
| CP-2.02 | Administrador · Interfaz | E32 menor de RD&#36;250,000 | Emitido | E320000000001, RD&#36;716.00 | Cumple | [C2-06](evidencias/C2-06-e32-menor-250k.png) |
| CP-2.03 | Administrador · Interfaz | E32 de RD$249,999.99 sin identificar | Emitido | E320000000003 | Cumple | [C2-14](evidencias/C2-14-e32-justo-debajo-250k.png) |
| CP-2.04 | Administrador · Interfaz | E32 de RD$295,000 sin identificar | Rechazo sin gastar número | Lo rechaza, explica por qué y no gasta número | Cumple | [C2-07](evidencias/C2-07-e32-mayor-250k-sin-identificar.png) |
| CP-2.05 | Administrador · Interfaz | El mismo, con cédula | Emitido | E320000000002 | Cumple | [C2-08](evidencias/C2-08-e32-mayor-250k-con-cedula.png) |
| CP-2.06 | Administrador · Interfaz | E31 a un cliente sin RNC | Rechazo claro | «El tipo de comprobante E31 exige el identificador fiscal válido del comprador…» | Cumple | [C2-15](evidencias/C2-15-e31-sin-rnc.png) |
| CP-2.07 | Administrador · Interfaz | E41 a un proveedor informal, con retenciones | Emitido, con impresión para el proveedor | E410000000001 emitido. No hay forma de imprimirlo | Parcial: [FE-12](#fe-12) | [C2-22](evidencias/C2-22-e41-formulario.png), [C2-28](evidencias/C2-28-e41-contabilizada.png) |
| CP-2.08 | Administrador · Interfaz | E43 por un gasto menor | Emitido | E430000000001, RD$850.00. Sin impresión | Parcial: [FE-12](#fe-12) | [C2-24](evidencias/C2-24-e43-formulario.png), [C2-29](evidencias/C2-29-e43-contabilizada.png) |
| CP-2.09 | Administrador · Interfaz | E44 a una empresa de zona franca | Emitido sin ITBIS | E440000000001, RD$4,800.00 | Cumple | [C2-09](evidencias/C2-09-e44.png) |
| CP-2.10 | Administrador · Interfaz | E45 a un ministerio | Emitido | Rechazado: «el e-CF tipo 45 no admite retenciones» | Falla: [FE-10](#fe-10) | [C2-16](evidencias/C2-16-e45-segunda-vez.png), [C2-35](evidencias/C2-35-e45-cero-y-rechazo.png) |
| CP-2.11 | Administrador · Interfaz | E45 a un ayuntamiento registrado como «Persona jurídica» | — (rodeo) | E450000000002, RD$590.00 | Parcial: [FE-10](#fe-10) | [C2-21](evidencias/C2-21-e45-persona-juridica.png) |
| CP-2.12 | Administrador · Interfaz | E31 al Estado con el tipo «Automático» | Propone E45 | Emite E31 | Falla: [FE-15](#fe-15) | [C2-17](evidencias/C2-17-gobierno-automatico.png) |
| CP-2.13 | Administrador · Interfaz | E46 en pesos y en dólares | Emitidos con tasa 0 % | E460000000001 (RD&#36;12,000.00) y E460000000002 (US&#36;205.50) | Cumple | [C2-11](evidencias/C2-11-e46.png), [C3-09](evidencias/C3-09-usd-emitida.png) |
| CP-2.14 | Administrador · Interfaz | E47 de US$500 con retención de ISR | Emitido, con la retención en pesos | E470000000001. La retención sale en dólares y sin impresión | Falla: [FE-11](#fe-11), [FE-12](#fe-12) | [C2-30](evidencias/C2-30-e47-contabilizada.png) |
| CP-2.15 | Vendedor · Interfaz y API | Entrega gratuita | E32 con tipo de pago 3 y asiento a obsequios | E320000000137 y E320000000136, correctos | Cumple | [C2-32](evidencias/C2-32-entrega-gratuita-2.png) |
| CP-2.16 | Vendedor · Interfaz | Facturar con fecha del 15/01/2026 y del 15/01/2027 | Aviso o límite | Emite las dos sin avisar | Falla: [FE-28](#fe-28) | [C2-31](evidencias/C2-31-fecha-pasada-emitida.png) |
| CP-2.17 | Administrador · API | E45 a una empresa privada; propina del 45 % | Rechazo | Emitidos | Falla: [FE-30](#fe-30) | [C10-09](evidencias/C10-09-e45-cliente-privado.png) |
| CP-2.18 | Administrador · Interfaz (petición ampliada en tránsito) y API | Factura de 1,001 líneas | Rechazo que diga el límite | La rechaza sin gastar número, con texto técnico en inglés | Parcial: [FE-43](#fe-43) | [C2-33](evidencias/C2-33-1001-lineas.png) |
| CP-2.19 | Administrador · API | Precio 0, sin líneas, cantidad negativa, descuento de 150 %, ITBIS del 12 %, tipo E99 | Rechazo | Todos rechazados (400 o 422) | Cumple | Respuestas de la API |
| CP-2.20 | Administrador · Interfaz | Pulsar «Cancelar» y volver a «Nueva factura» | Formulario vacío | Sigue lo que se había escrito | Falla: [FE-38](#fe-38) | [C2-13](evidencias/C2-13-cancelar-no-descarta.png) |

### 4.3 Cálculos

Los importes esperados se calcularon aparte, con aritmética decimal exacta y redondeo a la mitad superior, como pide el Informe Técnico §13. Los emitió el administrador desde la interfaz, salvo CP-3.12 y CP-3.14, emitidos por la API, y CP-3.13, que es una venta del cajero.

| ID | Caso | Comprobante | Mi cálculo (RD$) | Pantalla | XML | Impresión | Asiento | Estado | Evidencia |
|---|---|---|---|---|---|---|---|---|---|
| CP-3.01 | 18 % con descuento de línea, 16 %, 0 %, exento y 5 % de descuento global | E310000000003 | 282.27 + ITBIS 28.64 = **310.91** | Igual | Igual | Total igual. El 0 % se suma como exento | Igual | Parcial: [FE-02](#fe-02) | [C3-01](evidencias/C3-01-tasas-mixtas-descuentos.png), [C4-01](evidencias/C4-01-ri-e31-tasas.png) |
| CP-3.02 | Redondeos: 1,234 × 0.3333; 3 × 1.115; 0.05 al 16 %; 100 × 1.005 | E310000000005 | 515.19 + 92.73 = **607.92** | Igual | Igual | Total igual. Precios cortados a 2 decimales | Igual | Parcial: [FE-02](#fe-02) | [C3-02](evidencias/C3-02-redondeos.png) |
| CP-3.03 | Cerveza, 16 × 650 ml: ISC específico 343.74 y ad valorem 190.63 | E310000000004 | 1,800.00 + 534.37 + 420.19 = **2,754.56** | Igual | Igual | Igual | Igual | Cumple | [C3-03](evidencias/C3-03-isc-cerveza.png), [C4-02](evidencias/C4-02-ri-e31-isc.png) |
| CP-3.04 | Telecomunicaciones con CDT del 2 % | E310000000006 | 500.00 + 90.00 + 10.00 = **600.00** | Igual | Igual | Igual | Igual | Cumple | [C3-04](evidencias/C3-04-cdt-telecom.png) |
| CP-3.05 | Propina legal del 10 % | E320000000004 | 951.00 + 171.18 + 95.10 = **1,217.28** | Igual | Igual | Igual | Igual | Cumple | [C3-05](evidencias/C3-05-propina.png) |
| CP-3.06 | Exportación de US$205.50 a 60.1234 | E460000000002 | **12,355.36** | Igual | Igual | Igual, en dólares | Igual | Cumple | [C3-06](evidencias/C3-06-usd.png), [C3-09](evidencias/C3-09-usd-emitida.png) |
| CP-3.07 | ITBIS retenido por un ministerio, 30 % | E310000000002 | 590.00; retenido 27.00; a cobrar **563.00** | Igual | Igual | Igual, con una clave interna impresa | Igual | Parcial: [FE-32](#fe-32) | [C2-17](evidencias/C2-17-gobierno-automatico.png), [C4-08](evidencias/C4-08-ri-retencion-clave-interna.png) |
| CP-3.08 | La misma retención en una factura de US$1,180.00 | E310000000014 | Total 70,945.61; retenido **3,246.66** | Igual | **Retenido 54.00** | Igual, en dólares | 3,246.66 | Falla: [FE-11](#fe-11) | [C3-12](evidencias/C3-12-retencion-usd-emitida.png), [C3-17](evidencias/C3-17-xml-e31-retencion-usd.png) |
| CP-3.09 | Compra a un informal: ITBIS retenido 100 % e ISR 3 % | E410000000001 | 11,800.00; a pagar **9,700.00** | Igual | Igual | No existe | Igual | Parcial: [FE-12](#fe-12) | [C2-28](evidencias/C2-28-e41-contabilizada.png) |
| CP-3.10 | Gasto menor exento | E430000000001 | **850.00** | Igual | Igual | No existe | Igual | Parcial: [FE-12](#fe-12) | [C2-29](evidencias/C2-29-e43-contabilizada.png) |
| CP-3.11 | Pago al exterior de US$500.00 con ISR del 15 % | E470000000001 | 30,061.70; retenido **4,509.26** | Igual, en dólares | **Retenido 75.00** | No existe | 4,509.26 | Falla: [FE-11](#fe-11) | [C2-30](evidencias/C2-30-e47-contabilizada.png), [C3-18](evidencias/C3-18-xml-e47-retencion-usd.png) |
| CP-3.12 | Cantidad con tres decimales: 0.375 × 199.99 | E310000000019 | 75.00 + 13.50 = **88.50** | Igual | Igual. El XML admite dos decimales en la cantidad y lo expresa como 0.38 × 197.3684 | Total igual | Igual | Cumple | XML y respuesta de la API |
| CP-3.13 | Venta de caja: 18 %, 16 % y exento | E320000000005 | 930.00 + 76.00 = **1,006.00** | Igual | Igual | Igual | Igual | Cumple | [C8-05](evidencias/C8-05-ticket-e32.png) |
| CP-3.14 | Factura de 60 líneas | E310000000016 | 19,038.10 + 3,426.90 = **22,465.00** | Igual | Igual | Igual, en tres páginas | Igual | Parcial: [FE-02](#fe-02) | [C4-06](evidencias/C4-06-ri-tres-paginas.png) |
| CP-3.15 | Producto con ISC específico y fecha de enero de 2027 | — | Emitido con el monto que publique la DGII | No deja emitir. La vista previa muestra 0.00 | — | — | — | Falla: [FE-14](#fe-14), [FE-37](#fe-37) | [C3-07](evidencias/C3-07-isc-2027-vista-previa.png), [C3-08](evidencias/C3-08-isc-2027-emision.png) |
| CP-3.16 | Telecomunicaciones con ISC del 10 % y CDT del 2 % | — | Los dos tributos | El producto solo admite uno | — | — | — | Falla: [FE-31](#fe-31) | [C3-16](evidencias/C3-16-telecom-un-solo-impuesto.png) |

**Comprobación global de los asientos.** Los 268 asientos de la base cuadran: ninguno tiene diferencia entre débitos y créditos. En los 139 comprobantes de venta del portal y del POS, el ITBIS contabilizado es igual al del XML. El total coincide en 137; los otros dos son entregas gratuitas, que no generan cuenta por cobrar.

### 4.4 Documento: XML, firma, QR e impresión

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-4.01 | Auditor · `xmllint` | Validar cada e-CF firmado contra su XSD oficial | Todos válidos | 150 de 150 | Cumple | [C4-09](evidencias/C4-09-xml-e32-comprador-vacio.png) (ejemplo de XML) |
| CP-4.02 | Auditor · `xmlsec1` | Verificar la firma de cada e-CF | Todas correctas | 150 de 150 | Cumple | Salida de `xmlsec1` |
| CP-4.03 | Auditor · `xmllint` y `xmlsec1` | Lo mismo con resúmenes, acuses, aprobaciones y anulación | Todos válidos | 4 RFCE, 30 ARECF, 2 ACECF y 1 ANECF | Cumple | Salida de ambas herramientas |
| CP-4.04 | Auditor · API | Comparar el código de seguridad con la firma, y la dirección del QR con el XML | Coinciden | 146 de 146 comprobantes vigentes, en todos los parámetros | Cumple | [C4-01](evidencias/C4-01-ri-e31-tasas.png) |
| CP-4.05 | Auditor · `zbarimg` | Leer el QR impreso en PDF y ticket | Legible y correcto | Los 6 probados se leen y apuntan a la consulta de timbre correcta | Cumple | [C4-04](evidencias/C4-04-ri-e32.png), [C8-05](evidencias/C8-05-ticket-e32.png) |
| CP-4.06 | Administrador · Interfaz | Comparar el PDF con los modelos de la DGII | Cumple el formato | No lo cumple en varios puntos | Falla: [FE-02](#fe-02) | [Comparación](evidencias/recortes/C4-10-pdf-frente-al-modelo-dgii.png) |
| CP-4.07 | Cajero · Interfaz | Comparar el ticket con el modelo de la DGII | Cumple el formato | No lo cumple | Falla: [FE-03](#fe-03) | [Comparación](evidencias/recortes/C8-43-tickets-frente-al-modelo-dgii.png) |
| CP-4.08 | Administrador · Interfaz | PDF de una factura de 60 líneas | Encabezado, número de página y subtotales en cada hoja | Tres páginas sin nada de eso | Falla: [FE-02](#fe-02) | [C4-06](evidencias/C4-06-ri-tres-paginas.png) |
| CP-4.09 | Administrador · Interfaz | PDF de una factura con ITBIS retenido | Textos en español | Imprime `invoice.pdf.itbis_withheld` | Falla: [FE-32](#fe-32) | [C4-08](evidencias/C4-08-ri-retencion-clave-interna.png) |
| CP-4.10 | Administrador · Interfaz | Buscar la impresión de E41, E43 y E47 | Existe | No existe | Falla: [FE-12](#fe-12) | [C2-28](evidencias/C2-28-e41-contabilizada.png) |
| CP-4.11 | Administrador · API | Descripciones largas y con caracteres especiales (`&`, `<`, comillas, ñ) | XML válido | E310000000017 y E310000000018, válidos | Cumple | Salida de `xmllint` |
| CP-4.12 | Auditor · `xmllint` | Buscar etiquetas vacías | Ninguna | 35 de los 46 XML de E32 con `Comprador` vacío | Falla: [FE-04](#fe-04) | [C4-09](evidencias/C4-09-xml-e32-comprador-vacio.png) |

### 4.5 Notas de crédito y débito

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-5.01 | Administrador · Interfaz | Nota de crédito parcial | Emitida; baja el saldo | E340000000002, RD$290.00 | Cumple | [C5-01](evidencias/C5-01-nc-parcial-panel.png), [C5-02](evidencias/C5-02-nc-parcial-emitida.png) |
| CP-5.02 | Administrador · Interfaz | Acreditar más de lo que queda | Rechazo | «La cantidad de «Café molido 1 lb» supera lo que queda por acreditar» | Cumple | [C5-03](evidencias/C5-03-nc-excede.png) |
| CP-5.03 | Administrador · Interfaz | Nota por el resto de la factura | La factura queda anulada | Queda «ANULADA» | Cumple | [C5-04](evidencias/C5-04-nc-total.png) |
| CP-5.04 | Administrador · Interfaz y API | Nota sobre una factura ya acreditada | No se permite | La pantalla no la ofrece y la API responde 409 | Cumple | [C5-05](evidencias/C5-05-nc-ya-acreditada.png) |
| CP-5.05 | Administrador · API | Tres notas totales a la vez | Una sola | 1 emitida y 2 rechazadas (409) | Cumple | Respuestas de la API |
| CP-5.06 | Administrador · API | Línea repetida, cantidad negativa, línea de otra factura, nota sobre nota | Rechazo | Rechazadas las cuatro | Cumple | Respuestas de la API |
| CP-5.07 | Administrador · Interfaz | Nota a una factura de más de 30 días | Sin ITBIS, con indicador 1 | E340000000001, exactamente así | Cumple | [C5-09](evidencias/C5-09-nc-mas-30-dias.png) |
| CP-5.08 | Administrador · Interfaz | Nota a una factura en dólares | Usa la tasa de la factura original | E340000000005, con la tasa original | Cumple | [C5-11](evidencias/C5-11-nc-usd.png) |
| CP-5.09 | Administrador · Interfaz | Notas a un E32, a una factura con ISC y a otra con retención | Proporcionales | Correctas en XML y asiento | Cumple | [C5-12](evidencias/C5-12-nc-e32.png), [C5-13](evidencias/C5-13-nc-isc.png), [C5-14](evidencias/C5-14-nc-retencion.png) |
| CP-5.10 | Administrador · Interfaz | Notas de débito a E31 y a E32 | Emitidas | E330000000001 y siguientes, correctas | Cumple | [C5-07](evidencias/C5-07-nd-emitida.png), [C5-17](evidencias/C5-17-nd-e32.png) |
| CP-5.11 | Administrador · Interfaz | Nota por «Corrección de datos, sin cambio de importes» | Importe 0 | Acredita RD&#36;18.99 y RD&#36;290.00 | Falla: [FE-06](#fe-06) | [C5-15](evidencias/C5-15-nc-correccion-datos-panel.png), [C5-16](evidencias/C5-16-nc-correccion-datos.png) |
| CP-5.12 | Administrador · Interfaz | Nota por «Rebaja o descuento posterior» | No mueve inventario | Suma 2 libras de café al inventario | Falla: [FE-07](#fe-07) | [C5-19](evidencias/C5-19-nc-rebaja.png), [C5-20](evidencias/C5-20-existencia-despues.png) |
| CP-5.13 | Administrador · API | Nota sobre una factura rechazada | Rechazo | 409 | Cumple | Respuesta de la API |

### 4.6 Ciclo de vida

Los estados que da la DGII están sembrados (apartado 2.4).

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-6.01 | Administrador · Interfaz | Ver un comprobante aceptado, aceptado condicional y en proceso | Estado claro y explicado | Los tres se distinguen y se explican | Cumple | [C6-01](evidencias/C6-01-aceptado.png), [C6-02](evidencias/C6-02-aceptado-condicional.png), [C6-03](evidencias/C6-03-en-proceso.png) |
| CP-6.02 | Administrador · Interfaz | Corregir y reemitir un rechazado cuyo número no se consumió | Mismo e-NCF | E320000000002, mismo número | Cumple | [C6-07](evidencias/C6-07-reemitir-mismo-numero-dialogo.png), [C6-11](evidencias/C6-11-reemitida-mismo-numero.png) |
| CP-6.03 | Administrador · Interfaz | Reemitir un rechazado cuyo número se consumió | Número nuevo | E310000000006 pasa a E310000000020 y se conserva el rechazo | Cumple | [C6-08](evidencias/C6-08-reemitir-numero-nuevo-dialogo.png), [C6-12](evidencias/C6-12-reemitida-numero-nuevo.png) |
| CP-6.04 | Administrador · Interfaz | Reenviar uno con resultado desconocido | No reenvía a ciegas | Exige autorización con motivo y lo registra | Cumple | [C6-09](evidencias/C6-09-autorizar-reenvio-dialogo.png), [C6-16](evidencias/C6-16-reenvio-autorizado.png) |
| CP-6.05 | Administrador · Interfaz | Registrar un Track ID con formato inválido | Rechazo | «El identificador no tiene el formato que la autoridad asigna a los envíos» | Cumple | [C6-15](evidencias/C6-15-trackid-invalido.png) |
| CP-6.06 | Administrador · API | Cinco reenvíos simultáneos; reenviar uno aceptado | Sin duplicar ni volver a firmar; rechazo | Un solo documento con la misma firma; 409 | Cumple | Respuestas de la API |
| CP-6.07 | Administrador · Interfaz | Buscar por qué un comprobante está detenido | El motivo a la vista | «El motivo está en el aviso de abajo», y no hay aviso | Falla: [FE-18](#fe-18) | [C6-13](evidencias/C6-13-desconocido-completo.png) |
| CP-6.08 | Administrador · Interfaz | Emitir varios comprobantes sin comunicación e imprimirlos | Todos con la leyenda de contingencia | Solo el primero | Falla: [FE-05](#fe-05) | [C6-17](evidencias/C6-17-leyenda-contingencia-1-de-2.png) |
| CP-6.09 | Administrador · Interfaz | Contingencia en papel: declarar, emitir B01, cerrar y reemplazar | Reemplazo electrónico con código 4 | E310000000003 (empresa B), válido contra el XSD y con código 4 | Cumple | [C6-19](evidencias/C6-19-contingencia-abierta.png), [C6-22](evidencias/C6-22-contingencia-cerrada-documentos.png), [C6-23](evidencias/C6-23-reemplazo-electronico.png) |
| CP-6.10 | Administrador · Interfaz | Anular números sin usar (E47, 1 al 10) | ANECF firmado; números cerrados | Correcto. «La declaración se enviará sola en cuanto responda» | Cumple | [C6-24](evidencias/C6-24-anular-rango-dialogo.png), [C6-25](evidencias/C6-25-rango-anulado.png) |
| CP-6.11 | Administrador · Interfaz | Anular una factura rechazada | Queda anulada y su asiento, revertido | Correcto (E310000000018) | Cumple | [C6-27](evidencias/C6-27-anulada-por-rechazo.png) |
| CP-6.12 | Administrador · Interfaz | Corregir un E41 y un E43 aceptados | Alguna vía de corrección | Pide una nota de crédito que no existe | Falla: [FE-20](#fe-20) | [C6-35](evidencias/C6-35-anular-e41-aceptado.png) |
| CP-6.13 | Administrador · Interfaz | Imprimir y enviar por correo un rechazado | Bloqueo o marca visible | PDF idéntico al de uno válido; el correo sale | Falla: [FE-16](#fe-16) | [C6-33](evidencias/C6-33-pdf-de-rechazada.png) |
| CP-6.14 | Administrador · Interfaz | Distinguir en la lista los aceptados, detenidos y en espera | Estado ante la DGII visible | Todos dicen «Por cobrar» | Falla: [FE-19](#fe-19) | [C6-10](evidencias/C6-10-lista-estados.png) |
| CP-6.15 | Administrador · API | Descargar el archivo fiscal y verificar las huellas | Todas correctas | 147 de 147 huellas SHA-256 | Cumple | Descarga de `/einvoicing/archive` |
| CP-6.16 | — | Enviar a la DGII, recibir Track ID y consultar estado | — | No se transmitió nada | No ejecutado | Haría falta tu autorización y credenciales de TesteCF |
| CP-6.17 | — | Reintentos y consultas automáticas | — | El bloqueo de salidas los detiene; solo se leyó el código | No ejecutado | Haría falta un ambiente de la DGII |

### 4.7 Recepción

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-7.01 | Proveedor · API | Enviar un e-CF válido | Acuse «recibido» | Recibido (E310000000101) | Cumple | [C7-01](evidencias/C7-01-recibidos-bandeja.png) |
| CP-7.02 | Proveedor · API | Repetirlo; enviar 10 copias a la vez | Uno recibido, el resto duplicados | 1 recibido y 9 con motivo 3 | Cumple | Acuses firmados |
| CP-7.03 | Proveedor · API | Firma alterada o errónea | Motivo 2 | Motivo 2 | Cumple | Acuses firmados |
| CP-7.04 | Proveedor · API | Dirigido a otro RNC | Motivo 4 | Motivo 4 | Cumple | Acuses firmados |
| CP-7.05 | Proveedor · API | Sin firma o fuera del esquema | Motivo 1 | Motivo 1 | Cumple | Acuses firmados |
| CP-7.06 | Atacante · API | Entidades externas, expansión masiva, anidamiento extremo y archivo de más de 2 MB | Rechazo sin afectar al servidor | 415, 415, 400 y 413 | Cumple | Respuestas de la API |
| CP-7.07 | Atacante · API | Añadir comentarios XML con datos falsos a un e-CF ya firmado | Se ignoran o se rechaza | Virtex lee los datos falsos | Falla: [FE-13](#fe-13) | [C7-01](evidencias/C7-01-recibidos-bandeja.png), [C7-08](evidencias/C7-08-lineas-falsas.png), [C7-10](evidencias/C7-10-rechazo-falsificado-factura.png) |
| CP-7.08 | Administrador · Interfaz | Aprobar y rechazar un e-CF recibido | ACECF firmado; el rechazo pide motivo | Los dos, válidos | Cumple | [C7-03](evidencias/C7-03-aprobado.png), [C7-05](evidencias/C7-05-rechazado.png) |
| CP-7.09 | Administrador · Interfaz | Registrar la compra desde el e-CF recibido | Formulario lleno con sus datos | Correcto | Cumple | [C7-07](evidencias/C7-07-registrar-valido.png) |
| CP-7.10 | Administrador · Interfaz | Registrar una nota de crédito recibida | Ofrece registrarla como nota | Avisa, pero el único botón es «Guardar factura» | Parcial: [FE-45](#fe-45) | [C7-12](evidencias/C7-12-registrar-nota-recibida.png) |
| CP-7.11 | Administrador · Interfaz | Buscar los documentos que Virtex no recibió | Visibles, con su motivo | No aparecen | Falla: [FE-40](#fe-40) | [C7-01](evidencias/C7-01-recibidos-bandeja.png) |
| CP-7.12 | Atacante · API | Superar el límite de peticiones y falsear la dirección de origen | 429, sin poder evitarlo | 429 tras 60 por minuto; falsearla no sirve | Cumple | Respuestas de la API |

### 4.8 Punto de venta

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-8.01 | Cajero · Interfaz | Venta con E32 y pago mixto: tarjeta 500.00 y efectivo 506.00 | Emitida y con ticket | E320000000005, RD$1,006.00 | Cumple | [C8-03](evidencias/C8-03-pos-pago-mixto.png), [C8-04](evidencias/C8-04-pos-venta-hecha.png) |
| CP-8.02 | Cajero · Interfaz | Venta con RNC del comprador | E31 | E310000000021, RD$354.00 | Cumple | [C8-06](evidencias/C8-06-pos-credito-fiscal.png), [C8-07](evidencias/C8-07-ticket-e31.png) |
| CP-8.03 | Cajero · Interfaz | Venta de RD$253,700.00 sin identificar | Rechazo sin gastar número | Lo rechaza con el motivo | Cumple | [C8-08](evidencias/C8-08-pos-250k-sin-identificar.png) |
| CP-8.04 | Cajero y supervisor · Interfaz | Devolver parte de una venta con E34 | Nota emitida y reembolso por el medio elegido | E340000000013 correcta. El reembolso queda con otro medio | Falla: [FE-09](#fe-09) | [C8-11](evidencias/C8-11-pos-devolucion.png), [C8-12](evidencias/C8-12-ticket-e34.png) |
| CP-8.05 | Supervisor · Interfaz | Reimprimir un ticket | Copia fiel, identificada como copia | Cambia el cajero y no dice que es copia | Falla: [FE-44](#fe-44) | [C8-10](evidencias/C8-10-reimpresion-e32.png) |
| CP-8.06 | Cajero · Interfaz | Cerrar el turno con una diferencia de caja | Reporte Z con la diferencia | «Diferencia −RD$106.00», registrada | Cumple | [C8-15](evidencias/C8-15-pos-reporte-z.png) |
| CP-8.07 | Administrador y cajero · Interfaz | Autorizar una caja para firmar sin conexión | La caja queda lista | Correcto | Cumple | [C8-21](evidencias/C8-21-caja-autorizada.png), [C8-22](evidencias/C8-22-pos-firma-lista.png) |
| CP-8.08 | Cajero · Interfaz | Cortar la red y vender | e-CF firmado en la caja, con leyenda de contingencia | E320000000006 y E310000000022, válidos en XSD y firma | Cumple | [C8-23](evidencias/C8-23-pos-sin-conexion.png), [C8-25](evidencias/C8-25-ticket-sin-conexion.png) |
| CP-8.09 | Cajero · Interfaz | Recuperar la red | Las ventas suben solas | Suben y aparecen en el turno como «Por confirmar con la autoridad fiscal» | Cumple | [C8-26](evidencias/C8-26-pos-reconectado.png), [C8-27](evidencias/C8-27-pos-diario-contingencia.png) |
| CP-8.10 | Cajero · Interfaz | Perder la respuesta del servidor durante el cobro | Sin venta duplicada, o duplicado detectado | Detecta el duplicado y guía su devolución | Cumple | [C8-29](evidencias/C8-29-pos-venta-duplicada.png), [C8-30](evidencias/C8-30-pos-revisar-duplicada.png) |
| CP-8.11 | Cajero · API | 24 ventas a la vez; la misma venta enviada 6 veces | 24 números distintos; 1 sola venta | 24 e-NCF únicos en 2.1 s; 1 venta | Cumple | Respuestas de la API |
| CP-8.12 | Cajero · Interfaz | Reemitir una venta rechazada | Se corrige desde la caja | E320000000007, mismo número | Cumple | [C8-33](evidencias/C8-33-pos-venta-rechazada.png), [C8-37](evidencias/C8-37-pos-reemitida.png) |
| CP-8.13 | Supervisor · Interfaz | Anular una venta con e-CF | No se permite; pide una devolución | Lo explica y ofrece la devolución | Cumple | [C8-35](evidencias/C8-35-pos-anular-electronica.png) |
| CP-8.14 | Cajero · Interfaz | Vender 1.5 libras de café | Cobra 1.5 | Cobra 1 y deja «1.5» en pantalla | Falla: [FE-08](#fe-08) | [C8-41](evidencias/C8-41-pos-uno-y-medio.png), [C8-42](evidencias/C8-42-ticket-uno-y-medio.png) |
| CP-8.15 | Cajero · Interfaz | Vender sin red en una caja no autorizada | Mensaje claro | «Sin conexión y sin comprobantes reservados: no puedes cobrar hasta tener conexión» | Cumple | [C8-39](evidencias/C8-39-pos-caja-sin-firma.png) |
| CP-8.16 | Cajero · Interfaz | Crédito fiscal con la identificación 00000000000 | Rechazo | Emite el E31 | Falla: [FE-29](#fe-29) | [C10-05](evidencias/C10-05-pos-id-ceros-3.png) |
| CP-8.17 | — | Imprimir en una impresora térmica | — | No hay impresora en el entorno | No ejecutado | Haría falta el equipo real |

### 4.9 Robustez

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-9.01 | Vendedor · Interfaz | Doble clic en «Emitir factura» | Una sola factura | Una sola, con un aviso de error junto al de éxito | Parcial: [FE-39](#fe-39) | [C9-01](evidencias/C9-01-doble-clic-una-factura.png) |
| CP-9.02 | Vendedor · Interfaz | Perder la respuesta y reintentar | La misma factura | La misma (E310000000044) | Cumple | [C9-02](evidencias/C9-02-respuesta-perdida.png), [C9-03](evidencias/C9-03-reintento.png) |
| CP-9.03 | Vendedor · Interfaz | Recargar la página mientras se emite | Se informa del resultado | La factura se emite, y la pantalla muestra un formulario vacío | Parcial: [FE-39](#fe-39) | [C9-04](evidencias/C9-04-recarga-a-mitad.png) |
| CP-9.04 | Vendedor · Interfaz | Emitir el mismo borrador desde dos pestañas | Una emisión y un aviso claro | Una emitida (E310000000046) y un 409 explicado | Cumple | [C9-05](evidencias/C9-05-dos-pestanas-1.png), [C9-06](evidencias/C9-06-dos-pestanas-2.png) |
| CP-9.05 | Vendedor · Interfaz | Emitir con la sesión vencida | Volver a entrar sin perder lo escrito | Se pierde la factura escrita | Falla: [FE-34](#fe-34) | [C9-07](evidencias/C9-07-sesion-vencida.png), [C9-08](evidencias/C9-08-tras-volver-a-entrar.png) |
| CP-9.06 | Vendedor · API | Matar el servidor con 15 emisiones en curso | Sin números repetidos ni perdidos | Numeración contigua. Una factura quedó sin firmar y se recuperó con «Reenviar» | Cumple | [C9-09](evidencias/C9-09-pdf-sin-firma-ni-qr.png) |
| CP-9.07 | Vendedor · Interfaz | Reintentar tras esa caída | Se puede volver a emitir | El formulario queda bloqueado | Falla: [FE-21](#fe-21) | [C9-10](evidencias/C9-10-clave-atascada.png) |
| CP-9.08 | Administrador · Interfaz | Descargar el PDF de la factura que quedó sin firmar | Bloqueo o aviso | PDF con e-NCF, sin QR, código ni fecha de firma | Falla: [FE-17](#fe-17) | [C9-09](evidencias/C9-09-pdf-sin-firma-ni-qr.png) |

**Cuadre de la numeración al terminar.** Cada número asignado tiene explicación:

| Empresa y tipo | Asignados | Con comprobante | Rechazo conservado | Reservados por la caja, sin usar | Repetidos | Sin explicación |
|---|---|---|---|---|---|---|
| A · E31 | 91 | 70 | 1 | 20 | 0 | **0** |
| A · E32 | 141 | 41 | 0 | 100 | 0 | **0** |
| A · E33, E34, E41, E43, E44, E45, E46 y E47 | 29 | 29 | 0 | 0 | 0 | **0** |
| B · E31 y E32 | 6 | 6 | 0 | 0 | 0 | **0** |

### 4.10 Seguridad

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-10.01 | Administrador de B · API | Pedir 29 recursos de la empresa A: facturas, XML, PDF, certificados, rangos, archivo, ventas | 404 en todos | 404, o 400 antes de buscar. Ningún dato ajeno | Cumple | Respuestas de la API |
| CP-10.02 | Administrador de B · Interfaz | Abrir la dirección de una factura de A | No la muestra | No la muestra, pero queda cargando | Parcial: [FE-42](#fe-42) | [C10-07](evidencias/C10-07-url-ajena-2.png) |
| CP-10.03 | Vendedor, contador y cajero · API | 24 acciones sin permiso: certificados, ambiente, rangos, anulación, contingencia, notas | 403 | 403 | Cumple | [C10-03](evidencias/C10-03-config-fiscal-vendedor.png) |
| CP-10.04 | Sin sesión · API | Pedir sin sesión y sin protección CSRF | 401 y 403 | 401 y 403 | Cumple | Respuestas de la API |
| CP-10.05 | Auditor · API | Buscar claves y contraseñas en 17 respuestas y 20 MB de registros | Ninguna | Ninguna | Cumple | Búsqueda en respuestas y registros |
| CP-10.06 | Vendedor · API | Enviar totales y precios alterados | No los acepta | No los acepta | Cumple | Respuestas de la API |
| CP-10.07 | Administrador · Interfaz y API | Desactivar el certificado activo | Confirmación y contraseña | Se desactiva con un clic | Falla: [FE-23](#fe-23) | [C10-08](evidencias/C10-08-certificado-2-un-clic.png) |
| CP-10.08 | Contador · Interfaz y API | Revisar compras, E41, E43, E47 y archivo fiscal | Puede verlos | 403 | Falla: [FE-33](#fe-33) | [C10-03](evidencias/C10-03-config-fiscal-contador.png) |
| CP-10.09 | Vendedor y contador · Interfaz | Buscar «Registrar cobro» sin tener ese permiso | El botón no aparece | Aparece y lleva a «Acceso denegado» | Parcial: [FE-41](#fe-41) | [C10-01](evidencias/C10-01-factura-vendedor.png), [C10-02](evidencias/C10-02-cobro-vendedor.png) |

### 4.11 Experiencia de uso

| ID | Perfil y vía | Pasos | Esperado | Obtenido | Estado | Evidencia |
|---|---|---|---|---|---|---|
| CP-11.01 | Vendedor · Interfaz | Emitir una factura solo con el teclado | Posible | E310000000087, con el foco siempre visible | Cumple | [C11-03](evidencias/C11-03-teclado-3-emitida.png) |
| CP-11.02 | Vendedor y cajero · Interfaz | Usar portal y POS a 390 px de ancho | Utilizable | El portal se puede usar, con la barra superior cortada. El POS se desborda 23 px | Parcial: [FE-45](#fe-45) | [C11-04](evidencias/recortes/C11-04-pantalla-pequena.png) |
| CP-11.03 | Auditor · `axe-core` | Analizar 11 pantallas del portal y el POS | Sin fallos críticos | Cinco campos sin etiqueta en la factura | Falla: [FE-35](#fe-35) | [C2-04](evidencias/C2-04-e31-formulario.png) |
| CP-11.04 | Auditor · Código | Buscar textos sin traducir entre 12,915 claves del portal y 1,226 del POS | Ninguno | Falta una, en el PDF | Falla: [FE-32](#fe-32) | [C4-08](evidencias/C4-08-ri-retencion-clave-interna.png) |
| CP-11.05 | Contador · Interfaz | Revisar facturas y su asiento | Puede verlos | Correcto | Cumple | [C10-01](evidencias/C10-01-factura-contador.png) |
| CP-11.06 | Administrador · Interfaz | Sumar los conceptos del detalle de facturas con propina, CDT e ISC | Dan el total | Faltan conceptos y no lo dan | Falla: [FE-36](#fe-36) | [C3-13](evidencias/C3-13-detalle-propina.png), [C3-14](evidencias/C3-14-detalle-cdt.png) |

### 4.12 Pruebas automatizadas y análisis del código

Todas pasaron. **Ninguna detectó los hallazgos de este informe**, lo que indica qué falta cubrir.

| Prueba | Resultado | Salida | Duración |
|---|---|---|---|
| `npm run verify:ecf` | 37 comprobaciones correctas | 0 | 3 s |
| `npm run verify:invoicing` | 133 comprobaciones correctas | 0 | 45 s |
| `npm run verify:load` | 300 ventas con 20 a la vez: 8.8 por segundo; p50 2.2 s, p95 2.4 s, máximo 2.7 s. Sin bloqueos ni duplicados | 0 | 114 s |
| Jest, e-CF del servidor (`einvoicing`) | 773 de 773 | 0 | 199 s |
| Jest, facturas, POS y mercado dominicano | 661 de 661 | 0 | 128 s |
| Jest, POS (`apps/pos`) | 152 de 152 | 0 | 18 s |
| Jest, portal (facturas y configuración fiscal) | 250 de 250 | 0 | — |
| Jest, librerías (`ecf`, `offline-signing`, `fiscal-qr`) | 19 de 19 | 0 | — |
| ESLint del área | 481 archivos: 0 errores y 115 avisos | 0 | — |

**Lo que se vio al leer el código**

| Aspecto | Qué se vio |
|---|---|
| Pantalla y servidor no coinciden | La pantalla omite un dato ([FE-07](#fe-07)), lo recorta ([FE-08](#fe-08)), lo descarta ([FE-10](#fe-10)), oculta el campo que el servidor pide ([FE-14](#fe-14)) o busca una clave que el servidor ya cambió ([FE-18](#fe-18)) |
| Malas prácticas | El XML recibido se lee con expresiones regulares ([FE-13](#fe-13)). Los montos del ISC están escritos en el código ([FE-14](#fe-14)). El PDF parte de la factura interna y no del XML firmado ([FE-02](#fe-02)) |
| Deuda técnica | Ocho archivos del área pasan de 1,000 líneas; el mayor, `invoices.service.ts`, tiene 3,053. A favor: ningún `TODO` pendiente y solo diez usos de `any` |
| Límites de escalabilidad | 102 consultas a la base por venta, un solo proceso de reintentos para todas las empresas y un límite por dirección IP en el receptor |
| Bien resuelto | Las reglas fiscales citan su norma, el XML se valida contra el XSD oficial antes de gastar el número, y el servidor vuelve a comprobar lo que firma la caja |

`verify:invoicing` falló en mi primer intento (salida 1) porque lo ejecuté con el rol `virtex_app`. La integración continua lo ejecuta como `postgres`, y así pasó completo. Es un error de mi entorno, no del producto.

### 4.13 Flujos principales que funcionan

![Factura E31 emitida](evidencias/recortes/C2-05-e31-emitida.png)

*Una factura de crédito fiscal recién emitida desde el portal, con su e-NCF. [Captura completa](evidencias/C2-05-e31-emitida.png)*

![Rango agotado](evidencias/recortes/C1-27-rango-agotado-emision.png)

*Con el rango agotado, el mensaje dice qué pasó y qué hacer. [Captura completa](evidencias/C1-27-rango-agotado-emision.png)*

![Comprobante aceptado](evidencias/recortes/C6-01-aceptado.png)

*Estado de un comprobante aceptado (sembrado) en el detalle de la factura. [Captura completa](evidencias/C6-01-aceptado.png)*

![Reenvío autorizado](evidencias/recortes/C6-09-autorizar-reenvio-dialogo.png)

*Con un resultado desconocido, Virtex no reenvía a ciegas: pide una autorización con motivo. [Captura completa](evidencias/C6-09-autorizar-reenvio-dialogo.png)*

![Aprobación comercial](evidencias/recortes/C7-02-aprobar-dialogo.png)

*Aprobación comercial de un e-CF recibido. [Captura completa](evidencias/C7-02-aprobar-dialogo.png)*

![Pago mixto](evidencias/C8-03-pos-pago-mixto.png)

*Cobro mixto en el punto de venta.*

![Ventas firmadas sin conexión](evidencias/C8-27-pos-diario-contingencia.png)

*Al volver la red, las dos ventas firmadas sin conexión aparecen en el turno, por confirmar con la autoridad fiscal.*

![Venta duplicada detectada](evidencias/C8-29-pos-venta-duplicada.png)

*Tras un corte durante el cobro, el POS detecta la venta registrada dos veces y guía su devolución.*

<a id="s5"></a>

## 5. Hallazgos

Todos se reprodujeron al menos dos veces y ninguno resultó intermitente. En «Estado», «nuevo» significa que no aparece en las auditorías previas de `docs/auditorias/`.

### Índice

| ID | Hallazgo | Severidad |
|---|---|---|
| [FE-01](#fe-01) | Los rangos de producción se rechazan porque coinciden con los de prueba | CRÍTICO |
| [FE-02](#fe-02) | El PDF no cumple el formato de representación impresa | ALTO |
| [FE-03](#fe-03) | El ticket del POS no cumple el formato de representación impresa | ALTO |
| [FE-04](#fe-04) | Las ventas anónimas del POS llevan la etiqueta `Comprador` vacía | ALTO |
| [FE-05](#fe-05) | Durante una caída, solo el primer comprobante lleva la leyenda de contingencia | ALTO |
| [FE-06](#fe-06) | «Corrección de datos, sin cambio de importes» acredita dinero | ALTO |
| [FE-07](#fe-07) | Toda nota de crédito devuelve mercancía al inventario, aunque sea una rebaja | ALTO |
| [FE-08](#fe-08) | El POS cobra 1 cuando se escribe 1.5 | ALTO |
| [FE-09](#fe-09) | El POS registra la devolución con un medio de pago distinto del que muestra | ALTO |
| [FE-10](#fe-10) | No se puede emitir un E45 a un cliente del Estado | ALTO |
| [FE-11](#fe-11) | Las retenciones en moneda extranjera viajan sin convertir a pesos | ALTO |
| [FE-12](#fe-12) | E41, E43 y E47 no tienen representación impresa | ALTO |
| [FE-13](#fe-13) | Un e-CF recibido se puede alterar después de firmado | ALTO |
| [FE-14](#fe-14) | Desde el 1 de enero de 2027 no se podrán facturar productos con ISC específico | ALTO |
| [FE-15](#fe-15) | Al Estado se le propone E31 en lugar de E45 | MEDIO |
| [FE-16](#fe-16) | Un e-CF rechazado se imprime y se envía como si fuera válido | MEDIO |
| [FE-17](#fe-17) | Se puede imprimir un comprobante todavía sin firmar, sin QR ni código | MEDIO |
| [FE-18](#fe-18) | En Ventas no se muestra por qué un comprobante está detenido | MEDIO |
| [FE-19](#fe-19) | La lista de facturas no muestra el estado ante la DGII | MEDIO |
| [FE-20](#fe-20) | Un E41, E43 o E47 aceptado no se puede corregir | MEDIO |
| [FE-21](#fe-21) | Tras una caída del servidor, la factura en curso queda bloqueada | MEDIO |
| [FE-22](#fe-22) | El certificado de firma vence sin aviso previo | MEDIO |
| [FE-23](#fe-23) | El certificado activo se desactiva con un clic | MEDIO |
| [FE-24](#fe-24) | «Conexión con DGII: Funciona» sin haberse conectado nunca | MEDIO |
| [FE-25](#fe-25) | Registrar el rango siguiente retira el actual sin avisar | MEDIO |
| [FE-26](#fe-26) | Se aceptan rangos con números de 11 dígitos | MEDIO |
| [FE-27](#fe-27) | Los rangos de E32 y E34 exigen un vencimiento que la DGII no da | MEDIO |
| [FE-28](#fe-28) | Se emite con fechas muy pasadas o futuras sin aviso | MEDIO |
| [FE-29](#fe-29) | Se acepta la cédula 00000000000 | MEDIO |
| [FE-30](#fe-30) | Se emite E45 a clientes privados y «propina legal» de hasta el 50 % | MEDIO |
| [FE-31](#fe-31) | Un servicio de telecomunicaciones no puede llevar ISC y CDT a la vez | MEDIO |
| [FE-32](#fe-32) | El PDF imprime una clave interna cuando hay ITBIS retenido | MEDIO |
| [FE-33](#fe-33) | El contador no puede revisar compras, E41, E43, E47 ni el archivo fiscal | MEDIO |
| [FE-34](#fe-34) | Si vence la sesión, se pierde la factura escrita | MEDIO |
| [FE-35](#fe-35) | Los campos de cada línea no tienen etiqueta accesible | MEDIO |
| [FE-36](#fe-36) | Los totales del detalle de la factura no suman | BAJO |
| [FE-37](#fe-37) | La vista previa falla en silencio y muestra totales en 0.00 | BAJO |
| [FE-38](#fe-38) | «Cancelar» no descarta la factura | BAJO |
| [FE-39](#fe-39) | Doble clic o recargar al emitir da mensajes engañosos | BAJO |
| [FE-40](#fe-40) | Los documentos que Virtex no recibió no se ven en el portal | BAJO |
| [FE-41](#fe-41) | «Registrar cobro» se ofrece a quien no tiene permiso | BAJO |
| [FE-42](#fe-42) | Una factura inexistente queda cargando para siempre | BAJO |
| [FE-43](#fe-43) | Más de 1,000 líneas: el error sale en inglés y sin decir el límite | BAJO |
| [FE-44](#fe-44) | La reimpresión cambia el cajero y no dice que es una copia | BAJO |
| [FE-45](#fe-45) | Textos y avisos imprecisos | BAJO |

### Crítico

<a id="fe-01"></a>

#### FE-01 · Los rangos de producción se rechazan porque coinciden con los de prueba

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **CRÍTICO** | Configuración › Comprobantes fiscales › Rangos autorizados · `POST /api/v1/einvoicing/regime/ranges` | Interfaz y API, con cuatro tipos (E31, E33, E44, E45) | Nuevo |

**Pasos**

1. Con la empresa en «Certificación (pruebas)», registrar el rango de prueba E31 1–100. La propia documentación de Virtex pone de ejemplo rangos que empiezan en 1 (`docs/operacion/protocolo-certificacion-ecf.md:33`).
2. Cambiar el ambiente a «Producción», como indica `docs/operacion/certificacion-emisor-ecf-RD.md:50`.
3. Registrar el rango de producción E31 1–500.

**Esperado.** El rango se registra: pertenece a otro ambiente, y la DGII lleva numeraciones separadas.

**Obtenido.** «El rango 1–500 del tipo E31 se superpone con rangos ya registrados (1–100). Sus números pueden estar ya emitidos…». Retirar antes el rango de prueba no cambia nada: con E33, el rango 1–200 se rechazó contra uno de prueba ya retirado. Tampoco se puede empezar con otra empresa, porque Virtex admite una sola por RNC.

![Rango de producción rechazado](evidencias/C1-21-rango-produccion-rechazado.png)

*FE-01a. Empresa en producción: el rango E31 1–500 se rechaza por el de prueba.*

![Segundo rechazo en producción](evidencias/recortes/C1-30-produccion-rango-desde-1-rechazado.png)

*FE-01b. Lo mismo con E33, aunque el rango de prueba ya estaba retirado. [Captura completa](evidencias/C1-30-produccion-rango-desde-1-rechazado.png)*

**Rodeo comprobado.** Registrar solo la parte que no choca funciona: E44 51–200 y E45 51–200 se aceptaron. A cambio se pierden los primeros números, que habría que anular ante la DGII, y el mensaje no sugiere esta salida. Tampoco sirve si en pruebas se registró el rango oficial de pre-certificación, que va del 1 al 10,000,000. Quien certifique en una instalación aparte y llegue a la real sin rangos de prueba no se topa con esto.

**Causa.** `apps/backend/api/src/app/einvoicing/services/fiscal-range.service.ts:651-668` busca choques entre todos los rangos de la empresa, activos o retirados. La tabla `fiscal_document_ranges` no guarda a qué ambiente pertenece cada rango. Aunque se quitara ese control, quedan otros dos: el recuento de números ya emitidos (`fiscal-range.service.ts:670-679`) y los índices únicos de e-NCF por empresa, que tampoco distinguen el ambiente.

**Norma.** Requisito técnico. *Servicios DGII*, «Descripción de Ambientes»: cada ambiente tiene sus propias secuencias. *Estándares de Comportamiento* §4: configuración separada por ambiente. No encontré un texto oficial que diga en qué número empieza la primera autorización de producción; lo normal es que sea el 1.

**Consecuencia.** Una empresa que hizo sus pruebas en Virtex no puede registrar sus números reales. El día de salir a producción no emite ningún comprobante de esos tipos.

**Solución.** Guardar el ambiente en cada rango y en cada comprobante, y comparar números solo dentro del mismo ambiente, también en los índices únicos. Al pasar a producción, retirar los rangos de prueba y pedir los reales. Conviene además separar los comprobantes de prueba de la contabilidad real, porque hoy quedan mezclados.

### Altos

<a id="fe-02"></a>

#### FE-02 · El PDF no cumple el formato de representación impresa

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Detalle de la factura › PDF, Imprimir y Enviar · `GET /api/v1/invoices/:id/pdf` | Interfaz, en ocho PDF de E31, E32, E33, E34, E44 y E46 | Reaparecido: QA-21 (19-dic) solo corrigió el título |

**Pasos.** Emitir un comprobante y pulsar «PDF».

**Esperado.** Lo que pide el Informe Técnico §18.2 y muestran los modelos de la DGII.

**Obtenido.** Estas diferencias:

| Regla de la DGII | Qué hace Virtex |
|---|---|
| La columna ITBIS lleva el **monto** del impuesto de cada línea | Lleva la tasa: «18%», «16%» |
| La «E» de exento va **a la izquierda de la descripción** | Va en la columna ITBIS |
| El 0 % es una tasa gravada | Lo marca con «E» y lo suma en «Monto exento». En E310000000003 imprime gravado 168.28 y exento 113.99; el XML dice 263.28 y 18.99 |
| E32 y E34 no llevan fecha de vencimiento | Imprimen «Válido hasta» |
| El motivo de una nota se escribe en palabras: «Corrige montos del NCF modificado» | «3 — Devolución de mercancía» |
| Encabezado, «Página No.» y subtotales en cada hoja | Una factura de 60 líneas ocupa tres hojas sin nada de eso, y el QR queda solo en la última |
| Los montos en otra moneda llevan el código en su nombre | Solo lo lleva el total |
| El precio es el «Precio Unitario del Ítem» del XML | Lo corta a dos decimales: imprime 0.33 cuando el XML dice 0.3333, y 1,234 × 0.33 no da 411.29 |
| El valor es el «Monto Ítem» del XML | Con descuento global no coincide: imprime 89.99 y el XML dice 85.49 |

Además, a un cliente extranjero el E46 le sale en inglés, con fechas en formato mes/día/año.

![PDF de Virtex frente al modelo de la DGII](evidencias/recortes/C4-10-pdf-frente-al-modelo-dgii.png)

*FE-02a. Izquierda, el PDF de Virtex; derecha, el modelo oficial de E31. La columna ITBIS muestra tasas en lugar de montos, y la «E» no está junto a la descripción. Originales: [PDF de Virtex](evidencias/C4-01-ri-e31-tasas.png) y Modelos de RI, pág. 3.*

![PDF de E32 y de E46](evidencias/recortes/C4-11-pdf-e32-y-e46.png)

*FE-02b. El E32 imprime «Válido hasta». El E46 sale en inglés y muestra la tasa 0 % como «Exempt». Originales: [E32](evidencias/C4-04-ri-e32.png) y [E46](evidencias/C4-03-ri-e46-usd.png).*

![Factura de tres páginas](evidencias/C4-06-ri-tres-paginas.png)

*FE-02c. Factura de 60 líneas: las hojas 2 y 3 no dicen de quién son, qué e-NCF tienen ni qué número de página son.*

![Notas de crédito y débito](evidencias/recortes/C4-07-ri-nota-credito-y-debito.png)

*FE-02d. Las notas no escriben el código de modificación en palabras y llevan «Válido hasta» en el E34. [Captura completa](evidencias/C4-07-ri-nota-credito-y-debito.png)*

**Causa.** `apps/backend/api/src/app/invoices/services/invoice-renderer.service.ts:309` (idioma según el país del cliente), `:334-338` y `:348` (la tasa 0 se trata como exenta). Plantilla `apps/backend/api/src/app/invoices/templates/invoice-document.hbs:103` (vencimiento), `:139` (motivo), `:153` y `:166` (columna ITBIS), `:161` (descripción).

**Norma.** **Obligación legal**: Decreto 254-06, art. 8.1.e, para la «E» a la izquierda de la descripción. Ley 32-23, art. 26, numeral 12: es infracción incumplir el formato de la representación impresa. Requisito técnico: Informe Técnico §18.2.1 a §18.2.3 (págs. 29 a 34).

**Consecuencia.** Todos los PDF que reciben tus clientes incumplen el formato. Quien no es emisor electrónico depende de ese papel para sustentar su gasto o su crédito fiscal.

**Solución.** Rehacer la plantilla sobre el Informe Técnico §18.2, tomando los datos del XML firmado y no de la factura interna. Añadir una prueba que compare el PDF con el XML para cada tipo.

<a id="fe-03"></a>

#### FE-03 · El ticket del POS no cumple el formato de representación impresa

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | POS › cobrar, devolver y reimprimir | Interfaz, en tickets de E31, E32 y E34 | Nuevo |

**Pasos.** Cobrar una venta con productos gravados y exentos, y mirar el ticket. Repetir con una devolución.

**Esperado.** Los mismos datos que el modelo de ticket de la DGII (Modelos de RI, pág. 13): cantidad, descripción, unidad, precio, ITBIS y valor de cada línea, más «Subtotal Gravado» y «Total ITBIS».

**Obtenido.** Al ticket le faltan el ITBIS de cada línea, la unidad de medida, la «E» de los exentos y los subtotales gravado y exento. Donde debe decir «Total ITBIS» dice «Impuestos». El E34 no imprime el código de modificación, y no aparecen municipio ni provincia. El QR, el código de seguridad y la fecha de firma sí están bien.

![Tickets frente al modelo de la DGII](evidencias/recortes/C8-43-tickets-frente-al-modelo-dgii.png)

*FE-03. El arroz es exento y no lleva «E»; ninguna línea muestra su ITBIS. Originales: [E32](evidencias/C8-05-ticket-e32.png), [E34](evidencias/C8-12-ticket-e34.png) y Modelos de RI, pág. 13.*

**Causa.** `apps/pos/src/app/domain/receipt.ts:148-153` y `:204-209`: de cada línea solo se imprimen nombre, cantidad, precio e importe. En `:177` y `:236` hay un único total de «Impuestos».

**Norma.** La misma que [FE-02](#fe-02): **obligación legal** (Decreto 254-06, art. 8.1, letras c y e: unidad de medida y «E»; Ley 32-23, art. 26, numeral 12) y requisito técnico (Informe Técnico §18.2.2).

**Consecuencia.** Todas las ventas de mostrador entregan un comprobante con formato incompleto.

**Solución.** Añadir al ticket unidad, ITBIS y «E» por línea, los subtotales gravado y exento, «Total ITBIS» y el código de modificación en palabras.

<a id="fe-04"></a>

#### FE-04 · Las ventas anónimas del POS llevan la etiqueta `Comprador` vacía

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** (provisional) | XML de E32 y su resumen RFCE en ventas sin cliente | API y herramienta externa. El efecto está **pendiente de la DGII** | Nuevo. Contradice la comparativa del 12-dic, que afirmaba «sin etiquetas vacías» |

**Pasos.** Cobrar en el POS sin identificar al cliente y abrir el XML firmado.

**Esperado.** Ninguna etiqueta vacía.

**Obtenido.** 35 de los 46 XML de E32 firmados llevan `<Comprador/>` vacío: todas las ventas anónimas del POS. El resumen RFCE también. Pasan el esquema oficial, porque ese esquema obliga a incluir la etiqueta y deja opcional todo su contenido.

![XML con Comprador vacío](evidencias/recortes/C4-09-xml-e32-comprador-vacio.png)

*FE-04. XML firmado del ticket E320000000005. El recuadro rojo lo añadió la auditoría. [Captura completa](evidencias/C4-09-xml-e32-comprador-vacio.png)*

**Causa.** `libs/shared/ecf/src/lib/ecf-builder.ts:189` (resumen) y `:536-560` (comprobante). El comentario del código lo da por correcto: «The 32's schema requires the element even for an anonymous consumer, who leaves it empty».

**Norma.** Requisito técnico. *Emisores Electrónicos*: «no deberá incluirse tags vacíos en los XML», porque «provoca rechazos».

**Consecuencia.** Si la DGII aplica su propia regla, rechazará las ventas de mostrador sin cliente, que en un colmado son casi todas. En ese caso el hallazgo pasa a CRÍTICO. Si las acepta, se cierra.

**Solución.** Enviar `RazonSocialComprador` con «Consumidor final» y confirmarlo con una sola venta en TesteCF. Es la primera prueba que conviene hacer cuando autorices transmitir.

<a id="fe-05"></a>

#### FE-05 · Durante una caída, solo el primer comprobante lleva la leyenda de contingencia

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | PDF y ticket de comprobantes emitidos sin comunicación con la DGII | Interfaz y base de datos | Reaparecido: QA-18 y QA-19 (19-dic) tocaron la contingencia, no este caso |

**Pasos.** Con la DGII inalcanzable, emitir varias facturas y descargar sus PDF.

**Esperado.** Todas llevan: «e-CF emitido en modalidad de Contingencia, el cual podrá ser consultado para su validez fiscal, a partir de las setenta y dos (72) horas».

**Obtenido.** Solo el primero. Al cierre había 130 comprobantes en espera en la empresa A y solo 4 tenían la leyenda: el primero del portal y los 3 firmados en la caja sin conexión.

![Dos facturas de la misma caída](evidencias/recortes/C6-17-leyenda-contingencia-1-de-2.png)

*FE-05. Las dos se emitieron sin comunicación con la DGII. La primera lleva la leyenda; la segunda, no. [Captura completa](evidencias/C6-17-leyenda-contingencia-1-de-2.png)*

**Causa.** El segundo comprobante espera su turno detrás del primero y nunca llega a intentarse, así que no recibe la marca `contingencySince`: `apps/backend/api/src/app/einvoicing/services/fiscal-submission.service.ts:942-948`. Esa marca solo se pone cuando un envío falla (`:1581-1585`), y el PDF depende de ella (`apps/backend/api/src/app/invoices/services/invoice-renderer.service.ts:428-440`).

**Norma.** **Obligación legal**: Decreto 587-24, art. 40.1. Requisito técnico: Informe Técnico §19 y *Estándares de Comportamiento* §5.2, que piden entregar la representación con la leyenda mientras dure la caída.

**Consecuencia.** El cliente consulta el QR, la DGII responde que no existe y nada en el papel lo explica.

**Solución.** Marcar en contingencia todo comprobante que quede en espera mientras haya uno anterior sin entregar por falta de comunicación.

<a id="fe-06"></a>

#### FE-06 · «Corrección de datos, sin cambio de importes» acredita dinero

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Detalle de la factura › Nota de crédito · `POST /api/v1/invoices/:id/credit-note` | Interfaz, dos veces (E340000000010 y E340000000012) | Nuevo |

**Pasos.** Abrir una factura, pulsar «Nota de crédito», elegir «Corrección de datos, sin cambio de importes», seleccionar una línea y emitir.

**Esperado.** Una nota con código 2 e importe 0, y el saldo del cliente intacto.

**Obtenido.** Se emite por el importe de la línea: RD&#36;18.99 la primera y RD&#36;290.00 la segunda. El saldo del cliente baja en esa cantidad. La segunda devolvió además una libra de café al inventario.

![Panel de la nota de corrección](evidencias/recortes/C5-15-nc-correccion-datos-panel.png)

*FE-06a. El motivo elegido promete no cambiar importes. [Captura completa](evidencias/C5-15-nc-correccion-datos-panel.png)*

![Nota emitida con importe](evidencias/recortes/C5-16-nc-correccion-datos.png)

*FE-06b. El resultado: total 310.91 y saldo 291.92. [Captura completa](evidencias/C5-16-nc-correccion-datos.png)*

![XML de la nota](evidencias/recortes/C5-22-xml-nota-correccion.png)

*FE-06c. El XML firmado lleva código 2 con `MontoItem` 18.99. [Captura completa](evidencias/C5-22-xml-nota-correccion.png)*

**Causa.** `apps/backend/api/src/app/invoices/invoices.service.ts:1735-1990` calcula los importes sin mirar el motivo, que solo se guarda (`:1922`). El motivo se traduce al código 2 en `apps/backend/api/src/app/markets/do/documents.ts:120`.

**Norma.** Requisito técnico. Formato e-CF, sección B, campo 39 (pág. 44): `MontoItem` «debe ser cero cuando es una Nota de Crédito para fines de corrección de texto».

**Consecuencia.** El cliente deja de deber dinero por una corrección ortográfica, y las ventas y el ITBIS declarados bajan sin motivo.

**Solución.** Con ese motivo, emitir importes en 0, sin asiento ni cambio de saldo, y pedir el dato corregido en lugar de cantidades.

<a id="fe-07"></a>

#### FE-07 · Toda nota de crédito devuelve mercancía al inventario, aunque sea una rebaja

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Detalle de la factura › Nota de crédito · `POST /api/v1/invoices/:id/credit-note` | Interfaz, dos veces (E340000000005 y E340000000011) | Nuevo |

**Pasos.** Anotar la existencia de un producto. Emitir una nota de crédito con el motivo «Rebaja o descuento posterior». Volver a mirar la existencia.

**Esperado.** La existencia no cambia: el cliente se quedó con la mercancía.

**Obtenido.** El café pasa de 990 a 992 libras y se revierte su costo de venta, RD&#36;300.00. En la otra prueba volvieron 4 unidades de cacao por RD&#36;2,800.00. El formulario no pregunta si hubo devolución.

![Nota por rebaja](evidencias/recortes/C5-19-nc-rebaja.png)

*FE-07a. Nota de RD$580.00 por una rebaja: el saldo baja de 2,900.00 a 2,320.00. [Captura completa](evidencias/C5-19-nc-rebaja.png)*

![Existencia antes y después](evidencias/recortes/C5-18-20-existencia-antes-y-despues.png)

*FE-07b. Existencia de «Café molido 1 lb» antes y después de esa nota. Originales: [antes](evidencias/C5-18-existencia-antes.png) y [después](evidencias/C5-20-existencia-despues.png).*

**Causa.** `apps/backend/api/src/app/invoices/invoices.service.ts:1903` devuelve la mercancía salvo que la petición diga `restockGoods: false`. El portal nunca envía ese dato: `apps/core/client-web/src/app/features/invoices/detail/detail.page.ts:1054-1078`.

**Norma.** Buena práctica contable: una rebaja reduce el ingreso, no el costo de venta.

**Consecuencia.** El inventario muestra existencias que no están en el almacén, y el margen sale inflado.

**Solución.** Devolver mercancía solo con el motivo «Devolución», y mostrar en el formulario si las unidades vuelven al inventario.

<a id="fe-08"></a>

#### FE-08 · El POS cobra 1 cuando se escribe 1.5

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | POS › cantidad de cada línea | Interfaz, tres veces (0.5, 1.5 y 2.5) | Nuevo |

**Pasos.** Añadir «Café molido 1 lb», escribir 1.5 en la cantidad y cobrar.

**Esperado.** Cobra 1.5 libras, RD$435.00, o avisa de que no admite decimales.

**Obtenido.** El campo sigue mostrando «1.5», pero cobra 1 libra: RD$290.00. Con 2.5 cambia a 2, y con 0.5 borra la línea. Ninguno de los tres casos avisa.

![Cantidad escrita, ticket y XML](evidencias/recortes/C8-44-uno-y-medio.png)

*FE-08. La caja muestra 1.5; el ticket E320000000141 y el XML dicen 1. Originales: [caja](evidencias/C8-41-pos-uno-y-medio.png), [ticket](evidencias/C8-42-ticket-uno-y-medio.png) y [XML](evidencias/C8-46-xml-cantidad-1.png).*

**Causa.** `apps/pos/src/app/domain/cart.ts:166` aplica `Math.floor` a la cantidad, y `apps/pos/src/app/pages/terminal/components/ticket-panel.component.ts:142-158` no vuelve a pintar el campo. La API sí acepta decimales (`apps/backend/api/src/app/pos/dto/process-sale.dto.ts:40`).

**Norma.** Buena práctica. El e-CF admite cantidades con decimales.

**Consecuencia.** Quien venda por peso o medida cobra de menos y no se entera, y el inventario queda mal.

**Solución.** Admitir decimales según la unidad del producto. Donde no se admitan, avisar y dejar en pantalla la cantidad que se va a cobrar.

<a id="fe-09"></a>

#### FE-09 · El POS registra la devolución con un medio de pago distinto del que muestra

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | POS › Ventas del turno › Devolver · `POST /api/v1/pos/sales/:id/returns` | Interfaz, 4 de 4 devoluciones | Nuevo |

**Pasos.** Abrir una venta pagada con tarjeta o con pago mixto, pulsar «Devolver», comprobar que «Reembolso por» dice «Efectivo» y confirmar.

**Esperado.** Se registra un reembolso en efectivo.

**Obtenido.** Se registra con tarjeta. El asiento sale de «Bancos» y no de la caja.

![Pantalla y ticket de la misma devolución](evidencias/recortes/C8-45-reembolso-pantalla-y-ticket.png)

*FE-09. La pantalla muestra «Efectivo» y el ticket de la misma devolución dice «Tarjeta». Originales: [pantalla](evidencias/C8-11-pos-devolucion.png) y [ticket](evidencias/C8-12-ticket-e34.png).*

**Causa.** `apps/pos/src/app/pages/terminal/components/return-dialog.component.ts:93` enlaza el valor del desplegable antes de que existan sus opciones, y el navegador muestra la primera. En `:222-223` se le asigna el medio de la venta.

**Norma.** Buena práctica de control de caja.

**Consecuencia.** El cajero entrega billetes que el sistema no descuenta. En la prueba, el reporte Z siguió esperando RD&#36;1,506.00 en caja pese a una devolución de RD&#36;598.00 ([reporte Z](evidencias/C8-15-pos-reporte-z.png)). El faltante se le achaca al cajero.

**Solución.** Enlazar la selección a cada opción, y mostrar el medio de reembolso en la confirmación.

<a id="fe-10"></a>

#### FE-10 · No se puede emitir un E45 a un cliente del Estado

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Ventas › Nueva factura, tipo E45 · `POST /api/v1/invoices` | Interfaz, tres veces, y API | Reaparecido: QA-05 (19-dic) se corrigió a medias |

**Pasos**

1. Crear un cliente del tipo «Estado y sus dependencias» con su RNC.
2. Hacerle una factura con el tipo de comprobante E45 y emitir.
3. Repetir escribiendo 0 en «ITBIS retenido».

**Esperado.** El E45 se emite. Es el comprobante que el Estado exige.

**Obtenido.** «No se emitió el comprobante E45 porque no cumple las reglas de DGII: el e-CF tipo 45 no admite retenciones…». Virtex aplica por su cuenta la retención del 30 % que hace el Estado y luego rechaza el E45 por llevarla. Escribir 0 no sirve: el formulario no envía ese cero.

![E45 rechazado](evidencias/recortes/C2-16-e45-segunda-vez.png)

*FE-10a. El rechazo, con la retención de RD$27.00 que nadie pidió. [Captura completa](evidencias/C2-16-e45-segunda-vez.png)*

![Retención en cero y rechazo](evidencias/recortes/C2-35-e45-cero-y-rechazo.png)

*FE-10b. «ITBIS retenido» en 0 y el mismo rechazo: «el e-CF tipo 45 no admite retenciones». [Captura completa](evidencias/C2-35-e45-cero-y-rechazo.png)*

**Rodeo comprobado.** Registrar a la institución como «Persona jurídica»: así se emitió E450000000002 ([captura](evidencias/C2-21-e45-persona-juridica.png)). A cambio, Virtex deja de saber que es del Estado.

**Causa.** La regla `DO-ITBIS-30-ESTADO` (`apps/backend/api/src/app/markets/do/taxes.ts:424-434`) se aplica sin mirar el tipo de comprobante en `apps/backend/api/src/app/invoices/invoices.service.ts:1085`. Después, `libs/shared/ecf/src/lib/ecf-builder.ts:597-598` rechaza el E45 por llevar retención. En el portal, `apps/core/client-web/src/app/features/invoices/new/new.page.ts:1018-1024` descarta el 0.

**Norma.** **Obligación legal**: Norma 05-19, art. 4 y su párrafo. El comprobante gubernamental «es requisito indispensable» para que el Estado sustente sus pagos. Requisito técnico: el Formato e-CF no admite retenciones en el E45.

**Consecuencia.** No se le puede facturar al Estado con el documento correcto, y sin él no paga.

**Solución.** En el E45, no escribir la retención en el XML. Si interesa, mostrarla solo como retención esperada en la cuenta por cobrar. Enviar siempre el valor que el usuario escribe, también cuando es 0.

<a id="fe-11"></a>

#### FE-11 · Las retenciones en moneda extranjera viajan sin convertir a pesos

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | XML de facturas y pagos al exterior en otra moneda con retención | Interfaz y herramienta externa, dos veces (una venta y una compra) | Reaparecido: QA-02 corrigió el mismo error en las declaraciones, no en el XML |

**Pasos.** Emitir en dólares un E31 a un cliente que retiene ITBIS. Emitir un E47 de US$500 con retención de ISR. Abrir los dos XML.

**Esperado.** Los totales de retención en pesos: 3,246.66 y 4,509.26.

**Obtenido.** El XML dice 54.00 y 75.00: es la cifra en dólares dentro de un campo que se lee en pesos. El asiento contable sí tiene los importes correctos, así que el libro y el comprobante no coinciden.

![XML del E31 en dólares](evidencias/recortes/C3-17-xml-e31-retencion-usd.png)

*FE-11a. E310000000014: total en pesos 70,945.61 y retención 54.00. El recuadro lo añadió la auditoría. [Captura completa](evidencias/C3-17-xml-e31-retencion-usd.png)*

![XML del E47 en dólares](evidencias/recortes/C3-18-xml-e47-retencion-usd.png)

*FE-11b. E470000000001: total 30,061.70 y retención 75.00. [Captura completa](evidencias/C3-18-xml-e47-retencion-usd.png)*

![Factura en pantalla](evidencias/recortes/C3-12-retencion-usd-emitida.png)

*FE-11c. La misma factura en pantalla: US&#36;1,180.00, con saldo de US&#36;1,126.00. [Captura completa](evidencias/C3-12-retencion-usd-emitida.png)*

**Causa.** `libs/shared/ecf/src/lib/ecf-builder.ts:265-266` y `:350-366` reparten la retención sin pasarla por la conversión a pesos que sí se aplica a los demás importes.

**Norma.** Requisito técnico. Informe Técnico §11: los montos van en pesos, salvo en la sección «Otra moneda».

**Consecuencia.** Se informa a la DGII una retención 60 veces menor. El documento pasa el esquema y la firma, así que nadie lo detecta hasta que las declaraciones no cuadran.

**Solución.** Convertir la retención a pesos con la misma tasa y añadir una prueba con moneda extranjera y retención.

<a id="fe-12"></a>

#### FE-12 · E41, E43 y E47 no tienen representación impresa

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Compras › Facturas › detalle | Interfaz y código | Nuevo |

**Pasos.** Registrar una compra a un proveedor informal con «Lo emite mi empresa», contabilizarla y buscar cómo imprimir el E41.

**Esperado.** Botones de PDF e impresión, como en las ventas.

**Obtenido.** Solo hay «Pagar», «Nota de débito», «Anular» y «Mapa de relaciones». La API tampoco lo ofrece.

![E41 sin impresión](evidencias/recortes/C2-28-e41-contabilizada.png)

*FE-12. E41 emitido y firmado, sin forma de imprimirlo. [Captura completa](evidencias/C2-28-e41-contabilizada.png)*

**Causa.** No hay ruta de PDF en `apps/backend/api/src/app/accounts-payable/accounts-payable.controller.ts:156-164`, que solo da el estado fiscal y la reemisión.

**Norma.** **Obligación legal** en el E41: Decreto 587-24, arts. 19 y 20 b, exige entregar la representación impresa a quien no es emisor electrónico, y un proveedor informal no lo es. En E43 y E47 es una necesidad práctica para sustentar el gasto.

**Consecuencia.** El proveedor se va sin comprobante, y la empresa no tiene un papel que firme como prueba del pago.

**Solución.** Llevar a compras la plantilla corregida en [FE-02](#fe-02), con sus botones de PDF, imprimir y enviar.

<a id="fe-13"></a>

#### FE-13 · Un e-CF recibido se puede alterar después de firmado

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Receptor público de e-CF y de aprobaciones comerciales · `POST /api/v1/einvoicing/do/receptor/:rnc/fe/…` | API, seis e-CF y dos aprobaciones; efecto visto en la interfaz | Nuevo |

**Pasos.** Tomar un e-CF ya firmado y añadirle, antes del encabezado, un comentario XML con etiquetas que tengan otros valores. Enviarlo al receptor.

**Esperado.** Virtex ignora los comentarios o rechaza el documento.

**Obtenido.** Virtex da por buena la firma y muestra los datos del comentario. La firma sigue siendo correcta porque el estándar no incluye los comentarios. Con esta técnica se cambió:

- el total: 999,999.99 en una factura de RD$1,180.00;
- el número y el RNC del emisor;
- las líneas al registrar la compra;
- la respuesta comercial: dos facturas propias aparecieron rechazadas por el cliente. Bastó una aprobación anterior ya firmada, sin tener su certificado.

![Bandeja de recibidos](evidencias/recortes/C7-01-recibidos-bandeja.png)

*FE-13a. Tres filas falsas: E310000000999 en realidad está firmada como E310000000110, E310000000109 muestra el RNC de otra empresa y E310000000107 es de RD$1,180.00. [Captura completa](evidencias/C7-01-recibidos-bandeja.png)*

![Líneas falsas](evidencias/recortes/C7-08-lineas-falsas.png)

*FE-13b. Al registrar la compra, el formulario se llena con una línea que no existe en el documento firmado. [Captura completa](evidencias/C7-08-lineas-falsas.png)*

![Rechazo falsificado](evidencias/recortes/C7-10-rechazo-falsificado-factura.png)

*FE-13c. Rechazo comercial falso sobre una factura propia. [Captura completa](evidencias/C7-10-rechazo-falsificado-factura.png)*

**Causa.** Los datos se leen con expresiones regulares sobre el texto, comentarios incluidos: `apps/backend/api/src/app/einvoicing/regimes/do/dgii-receptor.service.ts:473-475`, `apps/backend/api/src/app/einvoicing/regimes/do/dgii-counterparty-delivery.service.ts:631-633` y `apps/backend/api/src/app/markets/do/purchases/received-ecf.ts:223`. La función que quita los comentarios ya existe (`apps/backend/api/src/app/einvoicing/regimes/do/xml-scan.ts:84`), pero solo la usa la validación del esquema.

**Norma.** Buena práctica de seguridad: leer solo lo que la firma cubre. El Decreto 587-24, art. 18, obliga a todo emisor a recibir e-CF, y para eso el receptor tiene que estar abierto a internet.

**Consecuencia.** Se puede registrar y pagar una compra por un importe falso, o dejar de cobrar una factura por un rechazo que el cliente nunca envió.

**Solución.** Leer los datos con un analizador XML que ignore los comentarios, después de verificar la firma. Rechazar los e-CF que contengan comentarios es una barrera adicional barata.

<a id="fe-14"></a>

#### FE-14 · Desde el 1 de enero de 2027 no se podrán facturar productos con ISC específico

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **ALTO** | Ventas › Nueva factura con alcohol, cerveza o cigarrillos | Interfaz y API, dos veces | Conocido: I-03 de la matriz del 14-dic, como prioridad 2 |

Afecta solo a quien **produce o importa** el producto. Un comercio que lo revende no cobra este impuesto.

**Pasos.** Facturar un producto con ISC específico con fecha del 1 de enero de 2027 o posterior.

**Esperado.** Se usa el monto que publique la DGII, o el administrador puede cargarlo.

**Obtenido.** «El catálogo de montos que publica la DGII todavía no cubre la fecha del documento para el ISC específico 006. Asigna al producto el impuesto fijo con el monto vigente». Esa salida no está disponible: el campo del impuesto fijo no aparece en el producto si la empresa no tiene ya uno creado.

![Emisión rechazada](evidencias/recortes/C3-08-isc-2027-emision.png)

*FE-14. Una factura de cerveza con fecha de enero de 2027. [Captura completa](evidencias/C3-08-isc-2027-emision.png)*

**Causa.** Los montos están escritos en el código y terminan el 31/12/2026: `apps/backend/api/src/app/markets/do/taxes/excise-specific-amounts.ts:46-56`. El campo se oculta en `apps/core/client-web/src/app/features/inventory/product-form/product-form.page.html:273`.

**Norma.** **Obligación legal**: Código Tributario, art. 375. La DGII publica los montos cada trimestre. El 24/12/2026 su [página del ISC](https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/principalesImpuestos/Paginas/impuestoSelectivoConsumo.aspx) solo mostraba los del 1 de octubre al 31 de diciembre de 2026.

**Consecuencia.** El primer día del trimestre, esas empresas dejan de facturar hasta que se publique una versión nueva de Virtex. Se repetirá cada tres meses.

**Solución.** Guardar los montos en una tabla que el operador pueda actualizar sin desplegar, con aviso previo al administrador. Mientras tanto, mostrar siempre el campo del impuesto fijo.

### Medios

<a id="fe-15"></a>

#### FE-15 · Al Estado se le propone E31 en lugar de E45

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura, tipo «Automático» | Interfaz, dos veces (E310000000002 y E310000000014) | Nuevo. El código lo declara como decisión de diseño |

**Pasos.** Facturar a un cliente del tipo «Estado y sus dependencias» dejando el tipo de comprobante en «Automático».

**Esperado.** Propone E45, o avisa de que el Estado lo exige.

**Obtenido.** Emite un E31 sin decir nada.

![E31 a un ministerio](evidencias/recortes/C2-17-gobierno-automatico.png)

*FE-15. Factura al Ministerio de Salud Pública emitida como E31. [Captura completa](evidencias/C2-17-gobierno-automatico.png)*

**Causa.** `apps/backend/api/src/app/markets/do/documents.ts:88-91` solo elige entre E31 y E32. El comentario de `:72-75` deja el E45 a elección de quien factura.

**Norma.** **Obligación legal**: Norma 05-19, art. 4 y párrafo.

**Consecuencia.** La institución devuelve la factura y hay que anularla con una nota de crédito.

**Solución.** Proponer E45 cuando el cliente es del Estado. Depende de [FE-10](#fe-10): hoy ese E45 se rechazaría.

<a id="fe-16"></a>

#### FE-16 · Un e-CF rechazado se imprime y se envía como si fuera válido

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Detalle de la factura › PDF y Enviar; POS › reimprimir · `POST /api/v1/invoices/:id/send` | Interfaz y API, tres documentos con rechazo sembrado | Reaparecido: QA-20 solo corrigió la pantalla |

**Pasos.** Abrir una factura rechazada, descargar el PDF y enviarlo por correo. En el POS, reimprimir una venta rechazada.

**Esperado.** Bloqueo, o una marca visible de «sin validez fiscal».

**Obtenido.** La pantalla sí avisa, pero el PDF y el ticket salen idénticos a los de un comprobante válido, y el correo se envía.

![Factura rechazada en pantalla](evidencias/recortes/C6-32-rechazada-ofrece-pdf-y-enviar.png)

*FE-16a. La pantalla dice «SIN VALIDEZ FISCAL» y ofrece imprimir, enviar y descargar. [Captura completa](evidencias/C6-32-rechazada-ofrece-pdf-y-enviar.png)*

![PDF y ticket de rechazados](evidencias/recortes/C6-36-pdf-y-ticket-de-rechazados.png)

*FE-16b. Ni el PDF ni el ticket mencionan el rechazo. Originales: [PDF](evidencias/C6-33-pdf-de-rechazada.png) y [ticket](evidencias/C8-34-ticket-rechazada.png).*

**Causa.** `apps/backend/api/src/app/invoices/services/invoice-renderer.service.ts` no consulta si el comprobante fue rechazado, y `apps/backend/api/src/app/invoices/invoices.controller.ts:316` envía sin comprobarlo.

**Norma.** Informe Técnico §18 (pág. 28): la representación de un e-CF rechazado no sirve para sustentar crédito fiscal. Decreto 587-24, art. 19: se entrega «posterior a ser aprobado por la DGII».

**Consecuencia.** El cliente registra una factura que no vale y la DGII le impugna el crédito.

**Solución.** Bloquear el envío y marcar «RECHAZADO POR LA DGII · SIN VALIDEZ FISCAL» en PDF y ticket.

<a id="fe-17"></a>

#### FE-17 · Se puede imprimir un comprobante todavía sin firmar, sin QR ni código

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Detalle de la factura › PDF | Interfaz, dos veces: tras una caída real (E310000000080) y con una factura dejada sin firma (E310000000082) | Nuevo |

**Pasos.** Interrumpir el servidor justo después de numerar una factura. Al volver, descargar su PDF.

**Esperado.** Que no permita imprimir hasta que esté firmado.

**Obtenido.** Un PDF con e-NCF, el recuadro «Verificación DGII» vacío y un pie que pide verificarlo «con el código QR».

![PDF sin QR](evidencias/C9-09-pdf-sin-firma-ni-qr.png)

*FE-17. Factura con número y sin firma: no hay QR, código de seguridad ni fecha de firma.*

**Causa.** `apps/backend/api/src/app/invoices/templates/invoice-document.hbs:174-185` dibuja el recuadro aunque no haya datos.

**Norma.** Requisito técnico: Informe Técnico §18.2.3. El QR, el código y la fecha de firma son obligatorios.

**Consecuencia.** Se entrega un papel que nadie puede verificar. Ocurre poco: solo entre la numeración y la firma.

**Solución.** No generar el PDF sin firma, y explicar que falta firmarlo, con el botón «Reenviar» a la vista. El ticket del POS ya lo resuelve bien.

<a id="fe-18"></a>

#### FE-18 · En Ventas no se muestra por qué un comprobante está detenido

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Detalle de la factura › Documento electrónico; Configuración › Números que no vas a usar | Interfaz y API, en dos pantallas | Nuevo |

**Pasos.** Abrir una factura con «Resultado desconocido» y leer el motivo.

**Esperado.** El motivo y qué hacer.

**Obtenido.** «El motivo está en el aviso de abajo», y abajo no hay ningún aviso. Por la misma causa, en Configuración aparece un recuadro amarillo vacío. En Compras, en cambio, el aviso sí se ve ([E410000000001](evidencias/C2-28-e41-contabilizada.png)).

![Estado sin motivo](evidencias/recortes/C6-13-desconocido-completo.png)

*FE-18a. La pantalla remite a un aviso que no está. El rechazo de «Distribuidora del Cibao SRL» que se ve debajo es el falsificado de FE-13. [Captura completa](evidencias/C6-13-desconocido-completo.png)*

![Recuadro vacío](evidencias/recortes/C1-14-rango-11-digitos.png)

*FE-18b. El recuadro amarillo vacío, bajo «Números que no vas a usar». [Captura completa](evidencias/C1-14-rango-11-digitos.png)*

**Causa.** `apps/backend/api/src/app/i18n/locale.interceptor.ts:138-163` traduce los avisos que encuentra en el primer nivel de la respuesta y borra su clave `messageKey`. Las pantallas buscan justo esa clave: `apps/core/client-web/src/app/features/invoices/detail/detail.page.ts:467-481` y `apps/core/client-web/src/app/features/settings/fiscal/shared/unused-numbers-card.component.html:9`. En Compras el aviso viaja un nivel más adentro y se salva.

**Norma.** Buena práctica.

**Consecuencia.** Quien factura no sabe si debe esperar, corregir o llamar a la DGII.

**Solución.** Que el interceptor deje intactos los avisos. Mostrar el texto que ya traduce no basta: sale con los datos sin rellenar («pendientes: {{count}}»). Añadir una prueba que cubra API y pantalla juntas.

<a id="fe-19"></a>

#### FE-19 · La lista de facturas no muestra el estado ante la DGII

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Facturas | Interfaz | Conocido: figura 16 de la auditoría del 19-dic |

**Pasos.** Tener facturas aceptadas, en proceso, desconocidas y en espera, y abrir la lista.

**Esperado.** Una columna o un filtro con el estado del e-CF.

**Obtenido.** Todas dicen «Por cobrar». Solo las rechazadas se distinguen.

![Lista de facturas](evidencias/recortes/C6-10-lista-estados.png)

*FE-19. Ante la DGII, E310000000002 está aceptado, E310000000003 aceptado condicional, E310000000005 en resultado desconocido y E310000000007 sin enviar (estados sembrados). Los cuatro dicen «Por cobrar». [Captura completa](evidencias/C6-10-lista-estados.png)*

**Causa.** `apps/core/client-web/src/app/core/services/invoice-status.ts:78-91` solo tiene en cuenta el rechazo.

**Norma.** Buena práctica. Los *Estándares de Comportamiento* §4 piden registrar y seguir cada envío.

**Consecuencia.** Para encontrar un comprobante detenido hay que abrir las facturas una por una.

**Solución.** Añadir la columna «DGII» y un filtro por estado.

<a id="fe-20"></a>

#### FE-20 · Un E41, E43 o E47 aceptado no se puede corregir

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Compras › detalle › Anular · `POST /api/v1/accounts-payable/:id/void` | Interfaz y API, dos veces (E410000000001 y E430000000001) | Conocido: límite declarado el 23-dic y en `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` |

**Pasos.** Anular una compra cuyo E41 ya fue aceptado (estado sembrado).

**Esperado.** Una vía para corregirla.

**Obtenido.** «…un comprobante aceptado solo se corrige con una nota de crédito». Virtex no permite hacer esa nota: lo único que ofrece es registrar una nota de débito del proveedor, con número en papel.

![Anulación rechazada](evidencias/recortes/C6-35-anular-e41-aceptado.png)

*FE-20a. El mensaje pide una nota de crédito que no se puede emitir. [Captura completa](evidencias/C6-35-anular-e41-aceptado.png)*

![Nota de débito de compra](evidencias/recortes/C6-31-nd-de-compra-e43.png)

*FE-20b. La única alternativa es una nota del proveedor en papel (B01…), que no corresponde. [Captura completa](evidencias/C6-31-nd-de-compra-e43.png)*

**Causa.** `apps/backend/api/src/app/einvoicing/services/self-issued-purchase-documents.service.ts:212-229` bloquea la anulación, y no existe la emisión de E34 para compras.

**Norma.** Informe Técnico §10: los e-CF solo se corrigen con notas electrónicas.

**Consecuencia.** Un error en un E41 aceptado se queda para siempre, con sus retenciones.

**Solución.** Emitir E34 sobre los comprobantes que la empresa se emite a sí misma. El formato solo pide que el comprobante modificado sea del mismo RNC y haya llegado a la DGII; conviene confirmarlo en TesteCF.

<a id="fe-21"></a>

#### FE-21 · Tras una caída del servidor, la factura en curso queda bloqueada

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura · `POST /api/v1/invoices` | API, con 15 emisiones y una caída real; interfaz, con la petición interrumpida sembrada | Nuevo |

**Pasos.** Pulsar «Emitir factura» y que el servidor se caiga antes de responder. Cuando vuelva, pulsar otra vez.

**Esperado.** Devuelve la factura, si llegó a emitirse, o la emite.

**Obtenido.** «Ya hay una petición en curso con esa clave. Espera su respuesta antes de reintentar», sin fin. En la caída real quedaron así 11 de las 15.

![Formulario bloqueado](evidencias/recortes/C9-10-clave-atascada.png)

*FE-21. Cada reintento devuelve el mismo error. [Captura completa](evidencias/C9-10-clave-atascada.png)*

**Causa.** La ruta usa `@Idempotent()` sin la opción de reanudar (`apps/backend/api/src/app/invoices/invoices.controller.ts:74`), y la clave «en curso» se conserva 90 días (`apps/backend/api/src/app/shared/idempotency/idempotency-retention.service.ts:13`). El POS sí la reanuda.

**Norma.** Buena práctica.

**Consecuencia.** Hay que recargar la página, escribir la factura otra vez y comprobar en la lista si la primera llegó a emitirse. Si no se comprueba, se puede facturar dos veces lo mismo.

**Solución.** Usar en facturas la misma recuperación que ya tiene el POS.

<a id="fe-22"></a>

#### FE-22 · El certificado de firma vence sin aviso previo

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Inicio, notificaciones, Nueva factura y Configuración | Interfaz, dos certificados a 5 y 6 días de vencer | Nuevo. La auditoría del 18-dic decía que existía esta alerta: la que hay vigila otro certificado, el de la autoridad certificadora |

**Pasos.** Subir un certificado que vence en 5 días y usar la aplicación. Repetir con uno ya vencido, simulado en la base porque Virtex no deja subirlo.

**Esperado.** Aviso con semanas de antelación, visible para el administrador.

**Obtenido.** «Certificado cargado y validado correctamente», insignia «Activo» y ningún aviso en Inicio, en las notificaciones ni al facturar. Cuando vence, la emisión se detiene.

![Certificado a cinco días de vencer](evidencias/recortes/C1-31-certificado-por-vencer-ajustes.png)

*FE-22a. Vence el 29/12/2026 y aparece solo como «Activo». [Captura completa](evidencias/C1-31-certificado-por-vencer-ajustes.png)*

![Nueva factura con el certificado vencido](evidencias/recortes/C1-31-certificado-vencido-factura.png)

*FE-22b. Con el certificado ya vencido, «Nueva factura» tampoco avisa. [Captura completa](evidencias/C1-31-certificado-vencido-factura.png)*

**Causa.** La fecha solo se lee al firmar (`apps/backend/api/src/app/einvoicing/regimes/do/dgii.adapter.ts:205-208`) y para mostrarla en la tarjeta (`apps/backend/api/src/app/einvoicing/services/signing-certificate.service.ts:193`).

**Norma.** Requisito técnico. *Estándares de Comportamiento* §4, marcado como requerido: «Monitorear la vigencia del certificado proactivamente, no esperar errores en producción como señal de vencimiento».

**Consecuencia.** La empresa se entera el día que ya no puede facturar, y sigue parada hasta tener el certificado renovado.

**Solución.** Avisar a 60, 30, 15 y 5 días en Inicio y por correo, y mostrar «Vence pronto» en la tarjeta.

<a id="fe-23"></a>

#### FE-23 · El certificado activo se desactiva con un clic

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Configuración › Comprobantes fiscales › Certificado digital · `DELETE /api/v1/einvoicing/certificates/:id` | Interfaz y API, dos veces | Nuevo |

**Pasos.** Pulsar «Desactivar» junto al certificado activo.

**Esperado.** Confirmación y contraseña, como al cambiar de ambiente.

**Obtenido.** Se desactiva al instante. No hay botón para reactivarlo: hay que volver a subir el archivo y su clave. Mientras tanto no se puede facturar. Subir un certificado nuevo tampoco pide la contraseña del usuario.

![Certificado desactivado](evidencias/recortes/C10-08-certificado-2-un-clic.png)

*FE-23. Un solo clic y la empresa se queda sin certificado activo. Capturas completas: [antes](evidencias/C10-08-certificado-1-activo.png) y [después](evidencias/C10-08-certificado-2-un-clic.png).*

**Causa.** `apps/backend/api/src/app/einvoicing/einvoicing.controller.ts:44-80` no exige reautenticación, y `apps/core/client-web/src/app/features/settings/fiscal/shared/signing-certificate-card.component.ts:126-133` no pide confirmación.

**Norma.** Buena práctica. La Ley 32-23, art. 6, párrafo II, pide que el certificado esté bajo control exclusivo de su propietario.

**Consecuencia.** Un clic equivocado, o una sesión abierta en un equipo ajeno, detiene la facturación.

**Solución.** Pedir confirmación y contraseña para subir y desactivar, y permitir reactivar un certificado vigente.

<a id="fe-24"></a>

#### FE-24 · «Conexión con DGII: Funciona» sin haberse conectado nunca

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Configuración › Comprobantes fiscales › Autoridad fiscal | Interfaz, en las dos empresas | Nuevo |

**Pasos.** Abrir la tarjeta en una empresa recién creada, sin certificado.

**Esperado.** «Sin comprobar».

**Obtenido.** «Funciona», en verde, con las salidas bloqueadas y sin un solo intento.

![Conexión en verde sin certificado](evidencias/recortes/C1-02-certificado-clave-erronea.png)

*FE-24. No hay certificado cargado y la conexión aparece como «Funciona». [Captura completa](evidencias/C1-02-certificado-clave-erronea.png)*

**Causa.** `apps/core/client-web/src/app/features/settings/fiscal/shared/authority-conduct-card.component.ts:166-168`: si nada ha fallado, supone que funciona.

**Norma.** Buena práctica.

**Consecuencia.** Quien configura la empresa cree que ya está conectada.

**Solución.** Tres estados: sin comprobar, funciona (con fecha de la última respuesta) y con problemas. Añadir un botón «Probar conexión».

<a id="fe-25"></a>

#### FE-25 · Registrar el rango siguiente retira el actual sin avisar

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Configuración › Rangos autorizados · `POST /api/v1/einvoicing/regime/ranges` | Interfaz y API, con cuatro tipos | Nuevo |

**Pasos.** Con números libres en el rango E33 1–50, registrar el 51–100.

**Esperado.** El nuevo queda en cola hasta que se agote el actual, o se pregunta.

**Obtenido.** «Rango registrado». El 1–50 queda retirado con sus 50 números sin usar.

![Rango nuevo en vigor](evidencias/recortes/C1-29-rango-relevo-con-numeros-sin-usar.png)

*FE-25. E33 pasa a 51–100 y nada avisa de los números que quedaron atrás. [Captura completa](evidencias/C1-29-rango-relevo-con-numeros-sin-usar.png)*

**Causa.** `apps/backend/api/src/app/einvoicing/services/fiscal-range.service.ts:684` retira el activo sin más.

**Norma.** Informe Técnico §10: los números sin usar hay que anularlos.

**Consecuencia.** O se pierden números, o se espera a que se agoten y la caja se detiene hasta que alguien registre los nuevos.

**Solución.** Permitir varios rangos por tipo y usarlos en orden. Es la misma pieza de código que [FE-01](#fe-01).

<a id="fe-26"></a>

#### FE-26 · Se aceptan rangos con números de 11 dígitos

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Configuración › Rangos autorizados · `POST /api/v1/einvoicing/regime/ranges` | Interfaz (E31) y API (E46) | Nuevo |

**Pasos.** Registrar un rango que termine en 10,000,000,010.

**Esperado.** Rechazo: un e-NCF lleva 10 dígitos en su secuencia.

**Obtenido.** «Rango registrado», con números de 14 caracteres como E3110000000010. El rango anterior queda retirado. Al emitir, la API responde con un error y no gasta número.

![Rango de 11 dígitos](evidencias/recortes/C1-14-rango-11-digitos.png)

*FE-26. Rango E31 de 9,999,999,990 a 10,000,000,010, registrado con éxito. [Captura completa](evidencias/C1-14-rango-11-digitos.png)*

**Causa.** `apps/backend/api/src/app/einvoicing/services/fiscal-range.service.ts:611` solo comprueba que sea un número entero.

**Norma.** Requisito técnico: Informe Técnico §7, e-NCF de 13 caracteres.

**Consecuencia.** Un cero de más al teclear detiene ese tipo de comprobante hasta registrar otro rango.

**Solución.** Limitar la secuencia a 9,999,999,999.

<a id="fe-27"></a>

#### FE-27 · Los rangos de E32 y E34 exigen un vencimiento que la DGII no da

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Configuración › Registrar rango | Interfaz (E34) y API (E32) | Nuevo |

**Pasos.** Registrar un rango E34 sin fecha en «Vigente hasta».

**Esperado.** Lo acepta.

**Obtenido.** «Completa los campos obligatorios del rango». Hay que inventar una fecha, y esa fecha se imprime después en el PDF como «Válido hasta» ([FE-02](#fe-02)).

![Vencimiento obligatorio en E34](evidencias/recortes/C1-25-e34-exige-vencimiento.png)

*FE-27. «Vigente hasta» es obligatorio también en E34. [Captura completa](evidencias/C1-25-e34-exige-vencimiento.png)*

**Causa.** `apps/backend/api/src/app/markets/do/documents.ts:19-41` declara `expirationRequired: true` para E32 y E34, y lo exige `fiscal-range.service.ts:634-637`.

**Norma.** Requisito técnico. *Servicios DGII*, «Descripción de Ambientes»: las E32 y E34 «no llevan fecha de vencimiento de secuencia». El Formato e-CF tampoco la admite en esos tipos.

**Consecuencia.** El administrador escribe un dato falso. Si pone una fecha corta, Virtex dejará de emitir E32 ese día sin que la DGII lo pida.

**Solución.** Hacer opcional la fecha en E32 y E34, y no imprimirla.

<a id="fe-28"></a>

#### FE-28 · Se emite con fechas muy pasadas o futuras sin aviso

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura · `POST /api/v1/invoices` | Interfaz (2) y API (4) | Nuevo |

**Pasos.** Facturar con fecha del 15/01/2026 y del 15/01/2027, siendo hoy 24/12/2026.

**Esperado.** Límite o aviso.

**Obtenido.** Las dos se emiten y se firman sin decir nada. Por la API se emitió una con fecha de junio de 2025, 18 meses atrás. El único freno es contable: no más de 31 días hacia el futuro.

![Fechas pasada y futura](evidencias/recortes/C2-34-fechas-pasada-y-futura.png)

*FE-28. E310000000088 y E310000000089, las dos firmadas el 24/12/2026. Originales: [pasada](evidencias/C2-31-fecha-pasada-emitida.png) y [futura](evidencias/C2-31-fecha-futura-emitida.png).*

**Causa.** `apps/backend/api/src/app/invoices/dto/create-invoice.dto.ts:99-100` solo valida que sea una fecha. El límite de 31 días está en `apps/backend/api/src/app/accounting/period-status.ts:128`.

**Norma.** Requisito técnico. El Formato e-CF, campo 37, valida que la fecha no sea anterior al inicio como facturador electrónico. No encontré un plazo exacto para fechas pasadas ni futuras: queda **pendiente de la DGII**.

**Consecuencia.** Un error al teclear el año genera un e-CF en un período ya declarado o que aún no existe.

**Solución.** Guardar la fecha de inicio como emisor electrónico y no aceptar anteriores. Pedir confirmación cuando la fecha no sea la de hoy.

<a id="fe-29"></a>

#### FE-29 · Se acepta la cédula 00000000000

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | POS › identificación del comprador; Ventas › Clientes | Interfaz (POS y portal) y API | Nuevo |

**Pasos.** En el POS, escribir 00000000000 como identificación y cobrar. En el portal, crear un cliente con esa cédula.

**Esperado.** Rechazo, como con cualquier número inválido.

**Obtenido.** El POS emite un E31 de crédito fiscal y el portal crea el cliente.

![Cédula en ceros](evidencias/recortes/C10-12-cedula-en-ceros.png)

*FE-29a. E310000000084, emitido a la cédula 00000000000. Originales: [caja](evidencias/C10-05-pos-id-ceros-3.png) y [XML](evidencias/C10-11-xml-comprador-ceros.png).*

![Cliente creado](evidencias/recortes/C10-06-cliente-cedula-ceros-2.png)

*FE-29b. «Cliente con cédula en ceros», creado sin objeción. [Captura completa](evidencias/C10-06-cliente-cedula-ceros-2.png)*

**Causa.** `libs/shared/ecf/src/lib/dominican-tax-id.ts:10-34`: con todo ceros, el dígito verificador también da cero y la prueba pasa.

**Norma.** Requisito técnico: el Formato e-CF exige un RNC o cédula válidos en el E31.

**Consecuencia.** El cajero que tiene prisa escribe ceros y la DGII rechaza el comprobante después de la venta.

**Solución.** Rechazar números con todos los dígitos iguales.

<a id="fe-30"></a>

#### FE-30 · Se emite E45 a clientes privados y «propina legal» de hasta el 50 %

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura · `POST /api/v1/invoices` | API (3 comprobantes); interfaz, solo la propina en la vista previa | Nuevo |

**Pasos.** Emitir un E45 a una empresa privada. Emitir una factura con propina legal del 45 %.

**Esperado.** Rechazo: el E45 es para el Estado y la propina legal es del 10 %.

**Obtenido.** Se emiten los dos. Con la propina, el XML se contradice: declara una tasa del 10 % y un importe de 45.00 sobre una base de 100.00.

![E45 a una empresa privada](evidencias/recortes/C10-09-e45-cliente-privado.png)

*FE-30a. E450000000004, a nombre de una distribuidora privada. [Captura completa](evidencias/C10-09-e45-cliente-privado.png)*

![Propina del 50 %](evidencias/recortes/C10-09-propina-50.png)

*FE-30b. El formulario acepta «Propina legal» del 50 %: RD&#36;500.00 sobre RD&#36;1,000.00. [Captura completa](evidencias/C10-09-propina-50.png)*

![XML de la propina](evidencias/recortes/C10-10-xml-propina-45.png)

*FE-30c. XML de E320000000135: tasa 10.00 e importe 45.00. [Captura completa](evidencias/C10-10-xml-propina-45.png)*

**Causa.** `apps/backend/api/src/app/einvoicing/regimes/do/ecf-validator.service.ts:70` solo exige que el comprador tenga RNC. `apps/backend/api/src/app/invoices/dto/create-invoice.dto.ts:131-133` admite hasta 0.5.

**Norma.** **Obligación legal**: Norma 05-19, art. 4 (E45) y Código de Trabajo, art. 228 (propina del 10 %).

**Consecuencia.** El comprobante no sirve a quien lo recibe, y la DGII puede rechazar el XML contradictorio.

**Solución.** Permitir E45 solo a clientes del Estado, y fijar la propina legal en 0 % o 10 %.

<a id="fe-31"></a>

#### FE-31 · Un servicio de telecomunicaciones no puede llevar ISC y CDT a la vez

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Inventario › producto › Impuestos selectivos | Interfaz, dos veces, y código | Nuevo |

**Pasos.** Crear un servicio de telecomunicaciones y asignarle el ISC del 10 % (código 004) y la CDT del 2 % (código 002).

**Esperado.** Los dos.

**Obtenido.** Hay un solo desplegable, «Otro impuesto adicional», y obliga a elegir uno.

![Un solo impuesto adicional](evidencias/recortes/C3-16-telecom-un-solo-impuesto.png)

*FE-31. El producto admite un único «Otro impuesto adicional». [Captura completa](evidencias/C3-16-telecom-un-solo-impuesto.png)*

**Causa.** `apps/backend/api/src/app/markets/do/taxes/excise.ts:130` guarda un solo código por producto.

**Norma.** **Obligación legal**: Código Tributario, art. 381 (ISC) y Ley 153-98 (CDT). El Informe Técnico §15 trae la fórmula con los dos códigos juntos.

**Consecuencia.** Una empresa de internet, telefonía o cable factura de menos en uno de los dos tributos. Al resto no le afecta.

**Solución.** Admitir varios impuestos adicionales por producto.

<a id="fe-32"></a>

#### FE-32 · El PDF imprime una clave interna cuando hay ITBIS retenido

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | PDF de facturas con retención | Interfaz, tres facturas (E310000000002, 14 y 82) | Nuevo |

**Pasos.** Facturar a un cliente que retiene ITBIS y descargar el PDF.

**Esperado.** «ITBIS retenido».

**Obtenido.** `invoice.pdf.itbis_withheld`.

![Clave interna en el PDF](evidencias/C4-08-ri-retencion-clave-interna.png)

*FE-32. La clave interna aparece en el bloque de totales que recibe el cliente.*

**Causa.** `apps/backend/api/src/app/invoices/templates/invoice-document.hbs:197` usa una clave que no existe en ningún idioma.

**Norma.** Buena práctica.

**Consecuencia.** Mala imagen ante ministerios y empresas grandes, que son quienes retienen.

**Solución.** Añadir la traducción y una prueba que falle si el PDF contiene claves sin traducir.

<a id="fe-33"></a>

#### FE-33 · El contador no puede revisar compras, E41, E43, E47 ni el archivo fiscal

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Rol Contador | Interfaz y API, dos veces | Nuevo |

**Pasos.** Entrar como contador y buscar las compras, los comprobantes que emite la empresa y el archivo fiscal.

**Esperado.** Verlos en modo lectura.

**Obtenido.** El menú no tiene «Compras» y la API responde 403. Al abrir la dirección de la configuración fiscal, la aplicación lo lleva a Inicio sin explicar por qué.

![Menú del contador](evidencias/recortes/C10-03-config-fiscal-contador.png)

*FE-33. El contador pidió la configuración fiscal y acabó en Inicio. En el menú no está «Compras». [Captura completa](evidencias/C10-03-config-fiscal-contador.png)*

**Causa.** El rol tiene el permiso `BILLS_VIEW` (`apps/backend/api/src/app/config/roles.config.ts:65`), que ninguna pantalla ni ruta usa.

**Norma.** Buena práctica. La Ley 32-23, art. 13, obliga a conservar los comprobantes y a tenerlos disponibles.

**Consecuencia.** Para revisar el ITBIS retenido o los E41, el contador necesita permisos de administrador.

**Solución.** Dar al rol lectura de compras, comprobantes propios y archivo fiscal.

<a id="fe-34"></a>

#### FE-34 · Si vence la sesión, se pierde la factura escrita

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura | Interfaz, dos veces | Nuevo |

**Pasos.** Escribir una factura, dejar vencer la sesión (simulado borrando las cookies) y pulsar «Emitir factura».

**Esperado.** Volver a entrar y seguir donde se estaba.

**Obtenido.** Pide iniciar sesión, con el aviso técnico «No hay sesión que renovar». Al volver, el formulario está vacío.

![Sesión vencida](evidencias/recortes/C9-07-sesion-vencida.png)

*FE-34a. La sesión venció al emitir. [Captura completa](evidencias/C9-07-sesion-vencida.png)*

![Formulario vacío](evidencias/recortes/C9-08-tras-volver-a-entrar.png)

*FE-34b. Tras volver a entrar, cliente, líneas y notas han desaparecido. [Captura completa](evidencias/C9-08-tras-volver-a-entrar.png)*

**Causa.** El formulario vive solo en memoria y el paso por la pantalla de acceso lo destruye.

**Norma.** Buena práctica.

**Consecuencia.** Se vuelve a teclear la factura entera, con el riesgo de equivocarse.

**Solución.** Guardar el borrador en el navegador, o pedir la contraseña en una ventana sin salir de la pantalla.

<a id="fe-35"></a>

#### FE-35 · Los campos de cada línea no tienen etiqueta accesible

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **MEDIO** | Ventas › Nueva factura | `axe-core` e interfaz | Nuevo |

**Pasos.** Analizar «Nueva factura» con `axe-core`.

**Esperado.** Ningún fallo crítico.

**Obtenido.** Cinco fallos críticos por línea: cantidad, precio y descuento (`label`), tratamiento e ITBIS (`select-name`). En el POS, el código de los productos tiene poco contraste.

![Línea de la factura](evidencias/recortes/C2-04-e31-formulario.png)

*FE-35. Un lector de pantalla lee «editar, 1» en cada casilla, sin decir si es cantidad, precio o descuento. [Captura completa](evidencias/C2-04-e31-formulario.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/new/new.page.html:193-247`: los títulos de las columnas no están asociados a los campos.

**Norma.** Buena práctica: WCAG 2.1, criterios 1.3.1 y 4.1.2.

**Consecuencia.** Una persona ciega no puede facturar sin ayuda.

**Solución.** Añadir a cada campo una etiqueta con el nombre de la columna y el número de línea.

### Bajos

<a id="fe-36"></a>

#### FE-36 · Los totales del detalle de la factura no suman

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Ventas › Facturas › detalle | Interfaz, con propina, CDT, ISC, descuento y retención | Nuevo |

**Pasos.** Emitir una factura con propina legal, o de un servicio con CDT, y abrir su detalle.

**Esperado.** Las líneas del resumen suman el total.

**Obtenido.** Faltan conceptos: 951.00 + 171.18 no son 1,217.28 (falta la propina de 95.10), y 500.00 + 90.00 no son 600.00 (falta la CDT de 10.00). El total sí es correcto, y también lo son el XML, el PDF y el asiento.

![Totales con propina](evidencias/recortes/C3-13-detalle-propina.png)

*FE-36a. Con propina legal. [Captura completa](evidencias/C3-13-detalle-propina.png)*

![Totales con CDT](evidencias/recortes/C3-14-detalle-cdt.png)

*FE-36b. Con la contribución al desarrollo de las telecomunicaciones. [Captura completa](evidencias/C3-14-detalle-cdt.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/detail/detail.page.html:160-173` solo dibuja subtotal, impuestos y total.

**Norma.** Buena práctica.

**Consecuencia.** Quien revisa la factura cree que está mal calculada.

**Solución.** Mostrar descuento, ISC, otros impuestos, propina y retención cuando existan, como hace el PDF.

<a id="fe-37"></a>

#### FE-37 · La vista previa falla en silencio y muestra totales en 0.00

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Ventas › Nueva factura · `POST /api/v1/invoices/preview` | Interfaz, dos casos: ISC de 2027 y dólares sin tasa de cambio | Nuevo |

**Pasos.** Facturar cerveza con fecha del 02/01/2027, o en dólares sin haber registrado la tasa del día.

**Esperado.** Que diga por qué no puede calcular.

**Obtenido.** Importe «—» y total RD$0.00, sin aviso. El motivo solo aparece al pulsar «Emitir factura».

![Totales en cero](evidencias/recortes/C3-07-isc-2027-vista-previa.png)

*FE-37. Una caja de cerveza de RD&#36;1,800.00 con total RD&#36;0.00. [Captura completa](evidencias/C3-07-isc-2027-vista-previa.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/new/new.page.ts:408-414` pone los totales en cero y descarta el error.

**Norma.** Buena práctica.

**Consecuencia.** El vendedor no sabe si el fallo es suyo o del sistema.

**Solución.** Mostrar junto a los totales el mensaje que ya devuelve la API.

<a id="fe-38"></a>

#### FE-38 · «Cancelar» no descarta la factura

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Ventas › Nueva factura | Interfaz, dos veces | Nuevo |

**Pasos.** Escribir una factura, pulsar «Cancelar» y volver a «Nueva factura».

**Esperado.** Formulario vacío, o una pregunta antes de descartar.

**Obtenido.** Lleva a la lista. Al volver, siguen el cliente y las líneas de la factura cancelada.

![Datos tras cancelar](evidencias/recortes/C2-13-cancelar-no-descarta.png)

*FE-38. «Línea de la factura cancelada» sigue ahí. [Captura completa](evidencias/C2-13-cancelar-no-descarta.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/new/new.page.html:12` solo navega a la lista. La pestaña conserva el formulario.

**Norma.** Buena práctica.

**Consecuencia.** Se puede facturar a un cliente las líneas de otro.

**Solución.** Descartar el formulario al cancelar, con confirmación si tiene datos.

<a id="fe-39"></a>

#### FE-39 · Doble clic o recargar al emitir da mensajes engañosos

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Ventas › Nueva factura | Interfaz, dos veces cada caso | Nuevo |

**Pasos.** Hacer doble clic en «Emitir factura». Aparte, recargar la página mientras se emite.

**Esperado.** Un solo aviso de éxito. Tras recargar, saber si la factura salió.

**Obtenido.** Nunca se duplica la factura, y eso está bien resuelto. Pero el doble clic enseña un error rojo junto al éxito, y tras recargar queda un formulario vacío aunque la factura sí se emitió.

![Doble clic](evidencias/recortes/C9-01-doble-clic-una-factura.png)

*FE-39a. Error y éxito a la vez: E310000000043 se emitió una sola vez. [Captura completa](evidencias/C9-01-doble-clic-una-factura.png)*

![Recarga](evidencias/recortes/C9-04-recarga-a-mitad.png)

*FE-39b. Tras recargar: E310000000045 ya estaba emitida y nada lo dice. [Captura completa](evidencias/C9-04-recarga-a-mitad.png)*

**Causa.** El segundo clic llega antes de que se desactive el botón (`apps/core/client-web/src/app/features/invoices/new/new.page.html:27`) y la API responde 409. La clave que identifica la factura vive solo en memoria (`apps/core/client-web/src/app/features/invoices/new/new.page.ts:96`).

**Norma.** Buena práctica.

**Consecuencia.** El vendedor duda, y tras recargar puede emitir la misma venta otra vez.

**Solución.** Ignorar en el portal el segundo clic. Guardar la clave en la sesión del navegador y, al recargar, abrir la factura emitida.

<a id="fe-40"></a>

#### FE-40 · Los documentos que Virtex no recibió no se ven en el portal

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Compras › Documentos electrónicos | Interfaz, API y base de datos | Nuevo |

**Pasos.** Enviar al receptor documentos con firma inválida, dirigidos a otro RNC o repetidos. Buscarlos en el portal.

**Esperado.** Verlos con el motivo del rechazo.

**Obtenido.** No aparecen: la base guarda 17 y la bandeja no muestra ninguno. La API sí los devuelve en `GET /api/v1/einvoicing/received`, que ninguna pantalla usa.

![Bandeja sin rechazados](evidencias/recortes/C7-01-recibidos-bandeja.png)

*FE-40. La bandeja solo lista «lo que tu receptor aceptó». [Captura completa](evidencias/C7-01-recibidos-bandeja.png)*

**Causa.** `apps/backend/api/src/app/accounts-payable/received-bills.service.ts:168` filtra por `RECEIVED`.

**Norma.** Buena práctica.

**Consecuencia.** Si un proveedor dice «te la envié y tu sistema la rechazó», nadie en la empresa puede ver por qué.

**Solución.** Añadir un filtro «No recibidos» con el motivo.

<a id="fe-41"></a>

#### FE-41 · «Registrar cobro» se ofrece a quien no tiene permiso

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Detalle y lista de facturas, roles Vendedor y Contador | Interfaz, con los dos roles | Nuevo en este botón. Conocido como patrón: R3-M04 (octubre) corrigió «Anular» y «Nota de crédito» |

**Pasos.** Entrar como vendedor, abrir una factura y pulsar «Registrar cobro».

**Esperado.** El botón no aparece, como «Anular».

**Obtenido.** Es el botón principal, y lleva a «Acceso denegado» con la dirección interna y «Error: 403 Forbidden».

![Botón visible](evidencias/recortes/C10-01-factura-vendedor.png)

*FE-41a. El vendedor ve «Registrar cobro» como acción destacada. [Captura completa](evidencias/C10-01-factura-vendedor.png)*

![Acceso denegado](evidencias/recortes/C10-02-cobro-vendedor.png)

*FE-41b. Al pulsarlo. [Captura completa](evidencias/C10-02-cobro-vendedor.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/detail/detail.page.ts:964-970` mira el estado y el saldo, no el permiso.

**Norma.** Buena práctica.

**Consecuencia.** Confunde. No hay riesgo de seguridad: la API lo impide.

**Solución.** Condicionar el botón al permiso de cobros.

<a id="fe-42"></a>

#### FE-42 · Una factura inexistente queda cargando para siempre

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Detalle de la factura | Interfaz, dos veces | Nuevo |

**Pasos.** Abrir la dirección de una factura que no existe o que es de otra empresa.

**Esperado.** «Esta factura no existe», con un enlace a la lista.

**Obtenido.** Un aviso que desaparece a los pocos segundos y unas barras grises que se quedan. El aislamiento funciona: no se muestra ningún dato ajeno.

![Barras de carga](evidencias/recortes/C10-07-url-ajena-2.png)

*FE-42. El administrador de la empresa B abre una factura de la empresa A. [Captura completa](evidencias/C10-07-url-ajena-2.png)*

**Causa.** `apps/core/client-web/src/app/features/invoices/detail/detail.page.ts:325-328` avisa, pero no cambia el estado de la pantalla.

**Norma.** Buena práctica.

**Consecuencia.** Parece que la aplicación se colgó.

**Solución.** Un estado «no encontrada».

<a id="fe-43"></a>

#### FE-43 · Más de 1,000 líneas: el error sale en inglés y sin decir el límite

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Ventas › Nueva factura | Interfaz (la petición se amplió en tránsito) y API | Nuevo |

**Pasos.** Emitir un E31 con 1,001 líneas.

**Esperado.** «Máximo 1,000 líneas: divide la factura».

**Obtenido.** «…Element 'Item': This element is not expected. No se gastó ningún número…». Se detiene a tiempo, pero no se entiende.

![Error del esquema](evidencias/recortes/C2-33-1001-lineas.png)

*FE-43. El texto técnico del validador llega al usuario. [Captura completa](evidencias/C2-33-1001-lineas.png)*

**Causa.** El límite no se comprueba antes: lo descubre la validación del esquema (`apps/backend/api/src/app/einvoicing/regimes/do/dgii-xsd.ts`).

**Norma.** Requisito técnico. Formato e-CF, sección B: 1,000 líneas, o 10,000 en E32 menores de RD$250,000.

**Consecuencia.** Afecta a facturas muy largas, que son raras.

**Solución.** Comprobar el número de líneas al guardar, con un mensaje propio.

<a id="fe-44"></a>

#### FE-44 · La reimpresión cambia el cajero y no dice que es una copia

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | POS › Ventas del turno › Reimprimir | Interfaz, dos ventas (E320000000005 y E320000000138) | Nuevo |

**Pasos.** Vender como Camilo Prueba y reimprimir el ticket como otro usuario.

**Esperado.** El cajero original y la marca «Reimpresión».

**Obtenido.** Aparece quien reimprime, y el papel no se distingue del original.

![Ticket y reimpresión](evidencias/recortes/C8-47-ticket-y-reimpresion.png)

*FE-44. «Camilo Prueba» pasa a «Dev User». Originales: [ticket](evidencias/C8-05-ticket-e32.png) y [reimpresión](evidencias/C8-10-reimpresion-e32.png).*

**Causa.** `apps/pos/src/app/core/documents.service.ts:79` imprime el usuario conectado, no el de la venta.

**Norma.** Buena práctica de control de caja.

**Consecuencia.** Hay dos papeles iguales de una misma venta, y el segundo nombra a quien no la hizo. Complica cualquier revisión de caja.

**Solución.** Imprimir el cajero que la venta ya guarda (`cashierId`) y añadir «Reimpresión» con su fecha.

<a id="fe-45"></a>

#### FE-45 · Textos y avisos imprecisos

| Severidad | Dónde | Verificación | Estado |
|---|---|---|---|
| **BAJO** | Varias pantallas | Interfaz | Nuevo |

**Pasos.** Usar la aplicación con los cuatro perfiles y anotar lo que confunde.

**Esperado.** Textos exactos y pantallas que quepan en un teléfono.

**Obtenido.**

| Dónde | Qué pasa | Evidencia |
|---|---|---|
| Factura en papel B01 | La etiqueta dice «e-NCF» en un número que no es electrónico | FE-45a |
| Nota de crédito de un proveedor | Avisa «regístrala como nota, no como factura», pero solo ofrece «Guardar factura» | FE-45b |
| Rangos nuevos de 50 números | Nacen como «Por agotarse» sin haber usado ninguno. La columna «Serie» va siempre vacía | FE-45c |
| Teléfono de 390 px | El portal se puede usar, aunque la lista corta columnas. En el POS se superpone la cabecera | FE-45d |
| Aviso de E32 sin identificar | Mezcla formatos: «295,000» y «250000» | [C2-07](evidencias/C2-07-e32-mayor-250k-sin-identificar.png) |
| Al contabilizar un E41 o un E43 | El aviso dice que «se envió a aprobación», cuando ya se numeró, firmó y contabilizó | [C2-29](evidencias/C2-29-e43-contabilizada.png) |

![B01 como e-NCF](evidencias/recortes/C6-21-b01-emitida.png)

*FE-45a. B0100000001 aparece como «e-NCF». [Captura completa](evidencias/C6-21-b01-emitida.png)*

![Nota de crédito recibida](evidencias/recortes/C7-12-registrar-nota-recibida.png)

*FE-45b. Pide registrarla como nota y ofrece «Guardar factura». [Captura completa](evidencias/C7-12-registrar-nota-recibida.png)*

![Rangos nuevos](evidencias/recortes/C1-18-rangos-validos.png)

*FE-45c. E33 1–50 y E41 1–50, sin usar y ya «Por agotarse». [Captura completa](evidencias/C1-18-rangos-validos.png)*

![Pantalla pequeña](evidencias/recortes/C11-04-pantalla-pequena.png)

*FE-45d. Portal y POS a 390 px de ancho.*

**Causa.** Textos fijos y umbrales absolutos. El de los rangos está en `apps/backend/api/src/app/einvoicing/services/fiscal-range.service.ts:82`: 50 números restantes, sea cual sea el tamaño del rango.

**Norma.** Buena práctica.

**Consecuencia.** Dudas y llamadas a soporte.

**Solución.** Corregir los textos y calcular «Por agotarse» según el ritmo de uso.

### Observaciones sin captura propia

No llevan número porque salen de leer el código o los registros, y no se vio un fallo en pantalla. Conviene tenerlas en cuenta.

| Observación | Por qué importa | Verificación |
|---|---|---|
| El límite de peticiones del receptor es de 120 por minuto **por dirección IP**, común a todas las empresas alojadas en el mismo servidor (`apps/backend/api/src/app/einvoicing/regimes/do/dgii-receptor.controller.ts:45`) | Un proveedor grande que facture a muchos clientes de Virtex a la vez recibiría respuestas 429 | API (el límite actúa) y código. Riesgo aceptado en la auditoría del 12-dic (H-03 y H-09) |
| El proceso que reintenta y consulta corre en una sola instancia cada 5 minutos, con 4 min 30 s por pasada y las empresas siempre en el mismo orden (`apps/backend/api/src/app/einvoicing/services/fiscal-submission.reconciler.ts:17-24`) | Tras una caída larga, unas pocas empresas con mucha cola retrasarían a las demás | Código |
| Un vendedor puede marcar como exento un producto gravado, sin permiso especial ni motivo (`apps/backend/api/src/app/invoices/invoices.service.ts:1492`) | Se deja de cobrar ITBIS y no queda explicación | Código y formulario |
| Si el precio cambió mientras la caja estaba sin conexión, la venta entra con el precio viejo y nadie lo señala | Diferencias de precio sin rastro | Código |
| Virtex no comprueba si un certificado fue revocado, ni el propio ni el de quien le envía un e-CF: solo mira la vigencia y quién lo emitió (`apps/backend/api/src/app/einvoicing/services/certificate-trust.ts`) | Los *Estándares de Comportamiento* §4 prohíben emitir con certificados revocados | Código: no hay consulta de listas de revocación (CRL) ni OCSP |
| Virtex no avisa de que un proveedor con RNC no puede recibir un E41 | La Norma 05-19, art. 7, párrafo I, obliga a quien compra a comprobar que el proveedor no está registrado | Código |
| Una venta al contado del portal viaja como «contado» (`TipoPago` 1) y aparece «Por cobrar» hasta que alguien registra el cobro | El comprobante y la cartera dicen cosas distintas durante ese tiempo | Interfaz y XML |
| Borrar un certificado que no existe responde con éxito | Un error de integración pasaría inadvertido | API |
| El registro de la API repite «Could not read the plan features of …: Query runner already released» | Ruido que puede ocultar un fallo real | Registro del servidor |
| El POS no tiene descuentos, propina legal ni venta a crédito, y no vende productos con ISC | Son límites del producto, no fallos. Restaurantes y licorerías deben facturar desde el portal | Interfaz |

### Lo que se revisó y no es un defecto

| Sospecha | Conclusión |
|---|---|
| La caja puede firmar sin conexión hasta 168 horas (72 si no se cambia), y el Decreto 587-24 habla de 72 | Las 72 horas corren desde que vuelve la comunicación, no desde que se pierde (art. 40.1 e Instructivo de Contingencia). Es correcto |
| El PDF imprime la unidad abreviada («UND») | Los modelos de la DGII también abrevian («CAJ», «PZA») |
| Hay saltos en la numeración | Son números que la caja reservó para vender sin conexión. Cuadran uno a uno |

### Contraste con las auditorías previas

Se leyeron después de tener los hallazgos propios. De los 45, **37 son nuevos, 5 reaparecen y 3 ya se conocían**.

| Hallazgo | Antecedente | Qué cambió y qué queda |
|---|---|---|
| [FE-02](#fe-02) | QA-21, 19-dic | Ya imprime el nombre oficial del comprobante. El resto del formato sigue sin cumplir |
| [FE-05](#fe-05) | QA-18 y QA-19, 19-dic | La contingencia se activa y se ve en la tarjeta. La leyenda falta desde el segundo comprobante |
| [FE-10](#fe-10) | QA-05, 19-dic | Ya no gasta el número. El E45 sigue sin poder emitirse |
| [FE-11](#fe-11) | QA-02, 19-dic | Corregido en 606, 607, 609, IT-1 e IR-17. El XML quedó igual |
| [FE-16](#fe-16) | QA-20, 19-dic | La pantalla avisa. El PDF, el correo y el ticket no |
| [FE-14](#fe-14) | I-03, 14-dic | Conocido como «actualización trimestral manual». Vence el 31 de diciembre |
| [FE-19](#fe-19) | Figura 16, 19-dic | Igual |
| [FE-20](#fe-20) | Límite declarado, 23-dic §7 | Igual |

**Afirmaciones previas que no se sostienen**

| Informe | Decía | Lo que se vio |
|---|---|---|
| Comparativa, 12-dic | «Sin etiquetas vacías», probado con 23 ejemplos | Toda venta anónima de la caja lleva `Comprador` vacío ([FE-04](#fe-04)). Uno de los ejemplos es justo una venta anónima, pero la prueba solo mira el esquema, y el esquema admite la etiqueta vacía |
| Auditoría integral, 18-dic | El certificado de firma tiene «alerta de vencimiento», «completa y verificable» | La alerta vigila el certificado de la autoridad certificadora, no el de la empresa ([FE-22](#fe-22)) |
| Auditoría integral, 18-dic | La representación impresa está «completa y verificable» | Le faltan datos obligatorios ([FE-02](#fe-02), [FE-03](#fe-03)) |
| QA, 19-dic | «El PDF lleva la leyenda oficial» | Solo el del primer comprobante de la caída, que fue el que se revisó ([FE-05](#fe-05)) |
| QA, 19-dic | El rechazo de rangos solapados funciona | Funciona de más: también rechaza los de producción ([FE-01](#fe-01)) |

**Mejoras confirmadas desde el 19-dic.** Ya existen E41, E43 y E47. Un comprobante con errores se detiene antes de gastar el número. El E46 lleva la identificación del comprador extranjero. La caja firma sin conexión. Un rechazado se corrige y se reemite desde el mismo documento.

<a id="s6"></a>

## 6. Matriz de cumplimiento

**Tipo:** L, obligación legal; T, requisito técnico de la DGII; B, buena práctica.
**Estado:** *Cumple* y *No cumple* se comprobaron usando el producto. *Solo código* indica que está escrito pero no se pudo ejercitar. *Pendiente DGII* necesita una respuesta suya.

### 6.1 Emisión y contenido

| Requisito | Tipo | Documento y sección | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|
| Emitir los diez tipos de e-CF | T | Informe Técnico §6.1 | Parcial | Matriz de la sección 3 | El E45 al Estado ([FE-10](#fe-10)) |
| XML válido contra el esquema oficial | T | Formato e-CF; esquemas XSD | Cumple | CP-4.01: 150 de 150 | — |
| e-NCF de 13 posiciones, dentro de un rango autorizado | T | Informe Técnico §7 | Parcial | CP-1.10, CP-1.14, CP-1.19 | [FE-01](#fe-01), [FE-26](#fe-26). Al emitir sí se comprueba |
| Vencimiento de la secuencia en todos salvo E32 y E34 | T | Formato e-CF; *Servicios DGII*, «Descripción de Ambientes» | Parcial | Los 150 XML son correctos | La pantalla lo exige ([FE-27](#fe-27)) y el PDF lo imprime ([FE-02](#fe-02)) |
| Secuencias y configuración separadas por ambiente | T | *Servicios DGII*, «Descripción de Ambientes»; *Estándares* §4 | No cumple | CP-1.19 | [FE-01](#fe-01) |
| Sin etiquetas vacías | T | *Emisores Electrónicos* | No cumple | CP-4.12: 35 de los 46 XML de E32 | [FE-04](#fe-04) |
| Importes en pesos | T | Informe Técnico §11 | Parcial | CP-3.08, CP-3.11 | [FE-11](#fe-11) |
| Tolerancia y redondeo | T | Informe Técnico §12 y §13 | Cumple | CP-3.01 a CP-3.12 | — |
| ISC de alcoholes, cervezas y cigarrillos | L | Código Tributario, art. 375; Informe Técnico §14 | Parcial | CP-3.03 correcto; CP-3.15 | [FE-14](#fe-14) desde el 01/01/2027 |
| Otros impuestos: telecomunicaciones, CDT, propina | L | Informe Técnico §15; Código Tributario, art. 381; Ley 153-98; Código de Trabajo, art. 228 | Parcial | CP-3.04 y CP-3.05 correctos; CP-3.16, CP-2.17 | [FE-31](#fe-31), [FE-30](#fe-30) |
| Identificar al comprador en E32 desde RD$250,000 | T | Formato e-CF | Cumple | CP-2.04, CP-2.05, CP-8.03 | — |
| RNC o cédula válidos en E31 | T | Formato e-CF | Parcial | CP-2.06; CP-8.16 | [FE-29](#fe-29) |
| E45 en las ventas al Estado | L | Norma 05-19, art. 4 | No cumple | CP-2.10, CP-2.12 | [FE-10](#fe-10), [FE-15](#fe-15), [FE-30](#fe-30) |
| E41 con retención del 100 % del ITBIS | L | Norma 05-19, art. 7, párrafo II | Cumple | CP-3.09 | No avisa si el proveedor tiene RNC |
| E43 y E47 | L | Norma 05-19, arts. 8 y 9 | Parcial | CP-3.10 correcto; CP-3.11 | [FE-11](#fe-11) en el E47 |
| Fecha no anterior al inicio como emisor electrónico | T | Formato e-CF, campo 37 | No cumple | CP-2.16 | [FE-28](#fe-28) |

### 6.2 Firma, seguridad y representación impresa

| Requisito | Tipo | Documento y sección | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|
| Firmar todos los e-CF con certificado vigente y válido | L | Ley 32-23, art. 17; Decreto 587-24, art. 20 a; *Firmado de e-CF* | Cumple | CP-4.02: 150 de 150; CP-1.03 a CP-1.08 | Con certificados de prueba |
| No modificar un e-CF firmado | L | Ley 32-23, art. 7 | Cumple en lo emitido | CP-6.06: el reenvío no vuelve a firmar | En lo recibido, [FE-13](#fe-13) |
| Vigilar el vencimiento del certificado | T | *Estándares* §4, «Certificado digital» | No cumple | CP-1.09 | [FE-22](#fe-22) |
| Certificado bajo control exclusivo de su dueño | L | Ley 32-23, art. 6, párrafo II, y art. 26, numeral 6 | Parcial | Cifrado con AES-256-GCM; no aparece en respuestas ni registros (CP-10.05) | [FE-23](#fe-23). Firma en la caja: ver la sección 9 |
| Código de seguridad y QR | T | Informe Técnico §18.2.3 | Cumple | CP-4.04: 146 de 146; CP-4.05: 6 de 6 | Falta si aún no está firmado ([FE-17](#fe-17)) |
| Formato de la representación impresa | L y T | Ley 32-23, art. 26, numeral 12; Decreto 254-06, art. 8.1.e; Informe Técnico §18.2 | No cumple | CP-4.06 a CP-4.09 | [FE-02](#fe-02), [FE-03](#fe-03), [FE-32](#fe-32) |
| Entregar la representación impresa a quien no es emisor electrónico | L | Decreto 587-24, arts. 19 y 20 b | Parcial | CP-4.10 | [FE-12](#fe-12) |
| Un e-CF rechazado no sustenta crédito fiscal | T | Informe Técnico §18, pág. 28 | No cumple | CP-6.13 | [FE-16](#fe-16) |

### 6.3 Transmisión, correcciones y contingencia

| Requisito | Tipo | Documento y sección | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|
| Enviar el e-CF al emitirlo y obtener Track ID | L y T | Ley 32-23, arts. 8, párrafo I, y 26, numeral 16; Informe Técnico §8 | Pendiente DGII | CP-6.16 | — |
| Resumen RFCE para E32 menores de RD$250,000 | T | Informe Técnico §9 | Cumple en local | CP-4.03: 4 resúmenes válidos | Aceptación, pendiente |
| Que el consumidor pueda consultar esa factura | T | Informe Técnico §9 | Sin resolver | No encontré una vía propia; el QR lleva a la DGII | Definir cómo se ofrece |
| Reutilizar el token, espaciar reintentos, limitar conexiones | T | *Estándares* §4 | Solo código | `dgii-auth.service.ts`, `dgii-http.ts` | — |
| Confirmar el estado antes de reenviar | T | *Estándares* §4 | Cumple | CP-6.04, CP-6.06 | — |
| Reutilizar el número solo si la DGII no lo consumió | T | *Servicios DGII*, campo `secuenciaUtilizada` | Cumple | CP-6.02, CP-6.03, con rechazos sembrados | — |
| Corregir solo con notas electrónicas | T | Informe Técnico §10 | Parcial | CP-5.01 a CP-5.10 | [FE-06](#fe-06), [FE-20](#fe-20) |
| Nota de crédito tras 30 días, sin ITBIS | L | Reglamento 293-11, arts. 8 y 28 | Cumple | CP-5.07 | — |
| Código 2, «Corrige texto», con importe cero | T | Formato e-CF, campo 39 y sección F | No cumple | CP-5.11 | [FE-06](#fe-06) |
| Anular secuencias sin usar | T | Informe Técnico §10 | Cumple | CP-6.10, CP-4.03 | [FE-25](#fe-25) crea más números que anular |
| Leyenda de contingencia en la representación impresa | L | Decreto 587-24, art. 40.1; *Estándares* §5.2 | No cumple | CP-6.08 | [FE-05](#fe-05) |
| Enviar en 72 horas desde que vuelve la conexión | L | Decreto 587-24, art. 40.1; *Estándares* §5.3 | Solo código | CP-6.17 | — |
| Papel hasta 15 días y reemplazo electrónico en 30 | L | Decreto 587-24, arts. 40.2 y 41 | Cumple | CP-6.09 | — |
| El reemplazo va solo a la DGII, no al comprador | L | Decreto 587-24, art. 41 | Solo código | `dgii-counterparty-delivery.service.ts:173` | — |

### 6.4 Recepción y conservación

| Requisito | Tipo | Documento y sección | Estado | Evidencia | Deficiencia |
|---|---|---|---|---|---|
| Recibir los e-CF de los proveedores | L | Ley 32-23, art. 17; Decreto 587-24, arts. 18 y 20 c | Cumple | CP-7.01, CP-7.09 | [FE-13](#fe-13) |
| Servicios de semilla, validación, recepción y aprobación | T | *Emisores Electrónicos* | Cumple | CP-7.01 a CP-7.08, por la API local | — |
| Acuse de recibo firmado, con motivos 1 a 4 | T | *Emisores Electrónicos*; Informe Técnico §8 | Cumple | CP-4.03: 30 de 30; CP-7.02 a CP-7.05 | — |
| Aprobación o rechazo comercial (opcional) | T | Informe Técnico §8 | Cumple | CP-7.08 | [FE-13](#fe-13) permite falsificar la que llega |
| Enviar el e-CF aceptado al receptor electrónico | T | Informe Técnico §8 | Solo código | Consulta el directorio y entrega tras la aceptación | — |
| Conservar los e-CF emitidos y recibidos | L | Ley 32-23, arts. 13 y 17; Informe Técnico §9 (10 años) | Cumple en local | CP-6.15: 147 huellas correctas | El contador no accede ([FE-33](#fe-33)) |

**Balance.** De 44 requisitos, 18 se cumplen (2 solo comprobables en local y 1 solo en lo que se emite), 11 se cumplen en parte, 9 no se cumplen, 4 solo se pudieron leer en el código, 1 depende de la DGII y 1 está sin resolver.

<a id="s7"></a>

## 7. Calificación

No doy un promedio: escondería el hallazgo que hoy impide salir a producción. Ninguna nota incluye los trámites ante la DGII.

| Aspecto | Nota | Qué la sostiene | Qué la baja |
|---|---|---|---|
| **Emisión** | **6** | Emite los diez tipos. Revisa cada comprobante antes de gastar el número y explica qué falla | [FE-01](#fe-01) cierra el paso a producción. El E45 al Estado no sale ([FE-10](#fe-10)). Dos motivos de la nota de crédito hacen lo que no dicen ([FE-06](#fe-06), [FE-07](#fe-07)) |
| **Cálculos fiscales** | **7** | En pesos, pantalla, XML y asiento coinciden al centavo con mi cálculo: tasas, descuentos, ISC, propina, CDT y retenciones. Los 268 asientos cuadran | Retenciones en dólares sin convertir ([FE-11](#fe-11)). ISC sin montos desde enero ([FE-14](#fe-14)). Telecomunicaciones sin sus dos impuestos ([FE-31](#fe-31)) |
| **XML y firma** | **8** | 150 de 150 comprobantes pasan `xmllint` y `xmlsec1`. Código de seguridad y QR, correctos en 146 de 146 | `Comprador` vacío ([FE-04](#fe-04)). Solo se probó con certificados de prueba |
| **Transmisión** | **No verificable** | No se envió nada a la DGII | — |
| **Ciclo de vida** (estados sembrados) | **6** | Rechazo y reemisión con el número correcto, resultado desconocido, anulación y contingencia en papel funcionan de principio a fin | Leyenda de contingencia solo en el primero ([FE-05](#fe-05)). Rechazados que se imprimen como válidos ([FE-16](#fe-16)). Motivos y estados que no se ven ([FE-18](#fe-18), [FE-19](#fe-19)) |
| **Recepción** | **6** | Los cinco casos de error reciben el motivo oficial. Resiste XML malicioso. Acuses y aprobaciones, válidos y firmados | Se puede alterar lo que muestra un documento firmado ([FE-13](#fe-13)) |
| **POS** | **5.5** | 24 ventas a la vez sin repetir número. Firma e-CF válidos sin conexión y detecta ventas duplicadas | Cobra otra cantidad ([FE-08](#fe-08)), registra otro medio de pago ([FE-09](#fe-09)) y su ticket no cumple el formato ([FE-03](#fe-03)) |
| **Robustez** | **8** | Ningún e-NCF repetido ni perdido con doble clic, dos pestañas, respuestas perdidas, 24 ventas a la vez y el servidor caído con 15 en curso | Formulario bloqueado tras una caída ([FE-21](#fe-21)). Se pierde lo escrito si vence la sesión ([FE-34](#fe-34)) |
| **Seguridad** | **7** | 29 intentos de ver datos de otra empresa, todos rechazados. Roles aplicados en el servidor. Sin claves en respuestas ni registros | [FE-13](#fe-13). El certificado se desactiva con un clic ([FE-23](#fe-23)) |
| **Rendimiento y escalabilidad** (solo local) | **6.5** | Con 20 ventas a la vez, 8.8 ventas por segundo en un solo proceso, sin bloqueos ni duplicados | Cada venta tarda 2.2 s con esa carga y hace 102 consultas a la base. Un único proceso reintenta los envíos de todas las empresas |
| **Calidad del código** | **7** | 1,855 pruebas en verde, 0 errores de ESLint, reglas fiscales con su norma citada y validación contra los XSD oficiales | Ninguna prueba detectó estos hallazgos. Cinco fallos nacen de que la pantalla y el servidor no coinciden. Ocho archivos pasan de 1,000 líneas (apartado 4.12) |
| **Experiencia de uso** | **6** | Mensajes de rechazo que dicen qué hacer. Se factura solo con el teclado | Totales que no suman ([FE-36](#fe-36)), vista previa muda ([FE-37](#fe-37)), sin estado de la DGII en la lista ([FE-19](#fe-19)), campos sin etiqueta ([FE-35](#fe-35)) |
| **Competitividad** (orientativa) | **6** | Ver la tabla siguiente | Todavía no ha transmitido ni está certificado, y su impresión no cumple el formato |

**Qué partes del código no leí enteras.** El resto de `invoices.service.ts` fuera de emisión y notas, y varias pantallas de `accounts-payable` del portal. La nota de código se basa en lo leído y en las pruebas.

### Frente a otras soluciones del mercado

Virtex se probó. De los demás solo se leyó lo que publican, así que la comparación es orientativa.

| Capacidad | Virtex (probado) | Facturador Gratuito de la DGII | Alegra |
|---|---|---|---|
| Tipos de e-CF | Los diez, con el fallo del E45 al Estado | [Todos los tipos](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/Generales/Preguntas-Frecuentes-Facturador-Gratuito.pdf) | No comprobado |
| Recibir e-CF y aprobarlos | Sí | Sí | La [página consultada](https://blog.alegra.com/republica-dominicana/sistema-de-facturacion-electronica-homologado/) no lo menciona |
| Vender sin conexión | Sí: la caja firma sin red | No: necesita internet | [Anuncia un modo sin conexión](https://blog.alegra.com/republica-dominicana/punto-de-venta/) |
| Límite de uso | No revisado | [150 facturas al mes](https://siemprealdia.co/republica-dominicana/contabilidad/software-de-facturacion-electronica-dgii/) | No comprobado |
| Asiento contable automático | Sí | No aplica | No comprobado |
| Certificación ante la DGII | Pendiente (trámite) | Es de la DGII | Se presenta como homologado |

**Ventaja real de Virtex:** firmar en la caja sin conexión, recibir y aprobar comprobantes, y contabilizar todo en el mismo sistema. **Desventaja real:** los otros dos ya operan con la DGII.

<a id="s8"></a>

## 8. Plan de corrección

**Complejidad.** Baja: cambio localizado. Media: toca varias capas o pantallas. Alta: cambia datos ya guardados o el modelo.

Cada tarea termina con una prueba automática que falle con el código de hoy. Es la forma de que estos hallazgos no reaparezcan.

### Bloque A · Antes de facturar, para cualquier empresa

| Orden | Tarea | Resuelve | Depende de | Complejidad | Criterio de aceptación |
|---|---|---|---|---|---|
| A1 | Separar rangos y comprobantes por ambiente, y admitir varios rangos por tipo usados en orden | [FE-01](#fe-01), [FE-25](#fe-25) | — | Alta | Una empresa con pruebas E31 1–100 pasa a producción, registra 1–500 y emite el E310000000001 real. Un rango nuevo espera a que se agote el actual |
| A2 | Rehacer PDF y ticket a partir del XML firmado | [FE-02](#fe-02), [FE-03](#fe-03), [FE-32](#fe-32) | — | Alta | En los diez tipos, el PDF cumple punto por punto el Informe Técnico §18.2, y una prueba compara sus importes con el XML |
| A3 | Leyenda de contingencia en todo comprobante detenido por una caída | [FE-05](#fe-05) | — | Baja | Con la DGII inalcanzable, cinco comprobantes del portal y cinco del POS llevan la leyenda |
| A4 | Quitar la etiqueta `Comprador` vacía | [FE-04](#fe-04) | Confirmar en TesteCF | Baja | Ninguna etiqueta vacía en los XML, y TesteCF acepta una venta anónima |
| A5 | Que el motivo de la nota de crédito decida importes e inventario | [FE-06](#fe-06), [FE-07](#fe-07) | — | Media | Corrección: importe 0, saldo y existencia iguales. Rebaja: baja el saldo y no la existencia. Devolución: baja el saldo y vuelve la mercancía |
| A6 | Cantidades con decimales en el POS | [FE-08](#fe-08) | — | Media | 1.5 libras cobra RD$435.00 y el XML dice 1.50. Una unidad indivisible se rechaza con un aviso |
| A7 | Medio de reembolso correcto en el POS | [FE-09](#fe-09) | — | Baja | Pantalla, ticket, asiento y reporte Z muestran el mismo medio |
| A8 | Leer los e-CF recibidos solo desde lo firmado | [FE-13](#fe-13) | — | Media | Los ocho documentos alterados de esta auditoría se rechazan o muestran sus datos reales |

### Bloque B · Antes de facturar, según tus clientes y productos

| Orden | Tarea | Resuelve | Depende de | Complejidad | Criterio de aceptación |
|---|---|---|---|---|---|
| B1 | Montos del ISC actualizables sin publicar una versión | [FE-14](#fe-14) | Que la DGII publique los de enero | Media | Se factura cerveza con fecha de enero de 2027 con el monto vigente. **Si vendes estos productos, hazlo antes del 1 de enero** |
| B2 | E45 para el Estado: proponerlo, emitirlo sin retención y negarlo a privados | [FE-10](#fe-10), [FE-15](#fe-15), [FE-30](#fe-30) | — | Media | Un ministerio recibe un E45 válido con el tipo «Automático». Una empresa privada no puede recibirlo |
| B3 | Convertir a pesos las retenciones en otra moneda | [FE-11](#fe-11) | — | Baja | En E31 y E47 en dólares, la retención del XML es igual a la del asiento |
| B4 | Impresión de E41, E43 y E47 | [FE-12](#fe-12) | A2 | Media | PDF, imprimir y enviar desde Compras, con el formato de A2 |

### Bloque C · Después

| Orden | Tarea | Resuelve | Depende de | Complejidad | Criterio de aceptación |
|---|---|---|---|---|---|
| C1 | No imprimir ni enviar como válido un rechazado o uno sin firmar | [FE-16](#fe-16), [FE-17](#fe-17) | A2 | Baja | El PDF y el ticket dicen «sin validez fiscal»; el correo no sale |
| C2 | Avisar del vencimiento del certificado y proteger su desactivación | [FE-22](#fe-22), [FE-23](#fe-23) | — | Media | Avisos a 60, 30, 15 y 5 días. Desactivar pide confirmación y contraseña |
| C3 | Mostrar estado y motivo ante la DGII | [FE-18](#fe-18), [FE-19](#fe-19), [FE-24](#fe-24) | — | Media | La lista se filtra por estado, la factura dice por qué está detenida y la conexión sin comprobar no dice «Funciona» |
| C4 | Validar datos al escribirlos: 11 dígitos, vencimiento, fechas, cédula, propina y líneas | [FE-26](#fe-26) a [FE-30](#fe-30), [FE-43](#fe-43) | — | Baja | Cada caso de esta auditoría se rechaza en pantalla y en la API, con un mensaje propio |
| C5 | Recuperar la factura en curso tras caída, recarga o sesión vencida | [FE-21](#fe-21), [FE-34](#fe-34), [FE-38](#fe-38), [FE-39](#fe-39) | — | Media | En los tres casos el usuario vuelve a su factura, emitida o en borrador. «Cancelar» la descarta |
| C6 | Nota de crédito sobre E41, E43 y E47 | [FE-20](#fe-20) | Confirmar con la DGII | Alta | Un E41 aceptado se corrige con un E34 válido contra el XSD |
| C7 | Varios impuestos adicionales por producto | [FE-31](#fe-31) | — | Media | Un plan de internet lleva ISC del 10 % y CDT del 2 % |
| C8 | Permisos del contador y botones según permiso | [FE-33](#fe-33), [FE-41](#fe-41) | — | Baja | El contador lee compras y archivo fiscal. Nadie ve un botón que no puede usar |
| C9 | Mostrar los e-CF que no se recibieron | [FE-40](#fe-40) | — | Baja | La bandeja los filtra y enseña el motivo |
| C10 | Accesibilidad, totales y textos | [FE-35](#fe-35), [FE-36](#fe-36), [FE-37](#fe-37), [FE-42](#fe-42), [FE-44](#fe-44), [FE-45](#fe-45) | — | Baja | `axe-core` sin fallos críticos y los totales del detalle suman |

**Orden recomendado.** A1 y A2 primero y en paralelo, porque son las largas y no dependen entre sí. A3, A4 y A7 son rápidas. En cuanto cierre el bloque A, conviene una prueba en TesteCF con tu autorización, antes de seguir con el bloque C.

<a id="s9"></a>

## 9. Pendiente de la respuesta real de la DGII

Esto **no son defectos** del software. Son preguntas que solo se contestan transmitiendo o consultando a la DGII, y no se hizo ninguna de las dos cosas.

### 9.1 Se resuelve transmitiendo en TesteCF, con tu permiso

| Qué falta saber | Por qué importa | Cómo comprobarlo |
|---|---|---|
| Si la DGII acepta un E32 y un RFCE con `Comprador` vacío | De ello depende que [FE-04](#fe-04) suba a crítico o se cierre. **Es la primera prueba que haría** | Una venta anónima desde el POS |
| Si acepta los diez tipos | El esquema no comprueba todas sus reglas | Un comprobante de cada tipo |
| Track ID, estados reales y mensajes de rechazo | Aquí se sembraron, con códigos inventados | Enviar uno correcto y uno con un error a propósito |
| Reintentos automáticos y consulta cada 5 minutos | El bloqueo de salidas impidió ejecutarlos | Cortar la red, emitir y devolverla |
| Reenvío dentro de las 72 horas desde que vuelve la conexión | Decreto 587-24, art. 40.1 | La misma prueba |
| Que el QR abra la consulta de timbre | Aquí solo se comprobó que la dirección es correcta | Leer con un teléfono el QR de un aceptado |
| Anulación de secuencias (ANECF) | Se firma y valida, pero no se ha enviado | Anular un rango sin usar |
| Contingencia en papel y su reemplazo con código 4 | Solo se probó en local | Un ciclo completo |

### 9.2 Hay que preguntárselo a la DGII

| Pregunta | Hallazgo relacionado |
|---|---|
| ¿En qué número empieza la primera autorización de producción? | [FE-01](#fe-01) |
| ¿Hasta qué fecha pasada o futura admite la fecha de emisión? | [FE-28](#fe-28) |
| ¿Cómo se corrige un E41, E43 o E47 aceptado? ¿Sirve un E34 de la propia empresa? | [FE-20](#fe-20) |
| ¿Qué «header de versión» piden los *Estándares de Comportamiento* §4? La descripción de los servicios solo menciona el de autorización, y Virtex no envía otro | — |
| ¿Cómo debe poder consultar el consumidor su E32 menor de RD$250,000? | Sección 6.3 |
| ¿Puede la caja firmar sin conexión con el certificado de la empresa? Virtex entrega a la caja una copia cifrada, atada a ese equipo y que caduca. La Ley 32-23, art. 6, párrafo II, exige «un dispositivo seguro bajo el control exclusivo» de su dueño | Consúltalo también con tu abogado |

### 9.3 Depende de un trámite o de un tercero

| Qué falta | Quién lo da |
|---|---|
| Probar con un certificado real y el almacén de autoridades certificadoras | La entidad que emite tu certificado |
| Entregar un e-CF a otro emisor electrónico y recibir su acuse | Otra empresa. En la etapa de certificación no hay directorio de receptores |
| Autorización como emisor y certificación | La DGII |
