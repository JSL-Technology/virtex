# Auditoría QA de Virtex en ejecución: frontend y backend

19 de diciembre de 2026 · Copia archivada del informe publicado en Claude Docs (revisión 50), exportada el 19 de diciembre de 2026. La versión viva está en https://claude.ai/artifact/MLdNDzJsMbUMEBi12zdsti (acceso restringido al propietario). Las imágenes y los archivos citados están en `evidencias/`.

## 1. Resumen ejecutivo

Este informe repite la auditoría de código anterior, hecha con la normativa vigente al 9 de diciembre de 2026, pero esta vez como QA. Levanté la API, la aplicación web y el punto de venta en local. Usé el producto como lo usaría una empresa dominicana: configurar el emisor, facturar, comprar, pagar, recibir comprobantes y preparar las declaraciones. El alcance es la facturación electrónica (Ley 32-23) y las obligaciones fiscales que dependen de ella: 606, 607, 608, 609, 623, IT-1, IR-1, IR-2, IR-3, IR-17, IR-18, anticipos y TSS. Cada hallazgo lleva su captura de pantalla.

**Clasificación: MVP EN DESARROLLO.** Nota QA global: **5.8 / 10**, sobre 12 criterios que se pueden comprobar usando la aplicación. La auditoría de código había dado 6.7. La diferencia es lo que solo aparece al usar el producto: documentos que el sistema deja emitir y luego no puede transmitir, declaraciones con importes en dólares sin convertir y una nota de crédito que reduce el ITBIS a declarar sobre una factura que la autoridad rechazó.

**Lo que funciona bien, probado de punta a punta contra el simulador de la DGII:**

- e-CF 31, 32, 33, 34 y 44 exento firmados y aceptados.
- El consumo de menos de RD$250,000 se envía como RFCE.
- La consulta de estado y el TrackID.
- La representación impresa con QR y código de seguridad.
- La contingencia: se activa sola, el PDF lleva la leyenda oficial, el documento se reenvía al volver el servicio y queda aceptado.
- El receptor: devuelve un acuse firmado y rechaza la firma alterada y el envío duplicado.
- Las validaciones del RNC, de la cédula y del certificado.
- Las retenciones vigentes de la Ley 30-26 y de la NG 02-2026.
- Los asientos contables en pesos.

**Lo que impide recomendar su uso comercial hoy:**

| Severidad | Hallazgo |
| --- | --- |
| CRÍTICO | No se pueden emitir E41, E43 ni E47. La compra a un proveedor informal queda bloqueada, y el pago al exterior solo pasa con un B17 de papel digitado a mano (QA-01). |
| ALTO | El 606, el 609, el IT-1 y el IR-17 llevan en dólares lo facturado en dólares. El IR-17 liquida RD$15 de ISR retenido donde los libros dicen RD$952.50 (QA-02). |
| ALTO | La aplicación deja emitir una nota de crédito contra un e-CF rechazado. El borrador del IT-1 la resta, aunque excluye la factura rechazada (QA-03). |
| ALTO | Es imposible emitir un E46 a un comprador extranjero (QA-04). |
| ALTO | Seis e-NCF quedaron en error sin salida: la interfaz dejó emitirlos con datos que el validador rechaza después de numerarlos, y no se pueden corregir ni anular (QA-05). |
| ALTO | El E31 del punto de venta nunca se transmite (QA-06). |
| ALTO | Las URL del receptor que la aplicación manda a registrar en la DGII están mal formadas y responden 404 (QA-07). |

No hay pruebas con la DGII real: todo el intercambio fue con un simulador local, que se indica como tal en cada caso. Que el software funcione técnicamente no significa que la DGII lo autorice a operar.

## 2. Alcance, entorno de pruebas y limitaciones

**Alcance.** Todo lo relacionado con la facturación electrónica y las obligaciones fiscales dominicanas, usado desde la interfaz:

- Configuración del emisor y del certificado.
- Secuencias e-NCF.
- Clientes y productos.
- Emisión de cada tipo de e-CF, notas de crédito y débito.
- Punto de venta.
- Contingencia.
- Comprobantes recibidos.
- Compras y retenciones, pagos.
- Asientos generados.
- Formatos 606, 607, 608, 609, 623 y 607 de consumo, más los borradores de IT-1, IR-1, IR-2, IR-3, IR-17, anticipo de ISR y Novedades TSS.

Quedan fuera, como en el primer informe, los trámites administrativos: la certificación ante la DGII y la autorización como proveedor.

**Entorno.**

| Componente | Detalle |
| --- | --- |
| Código | Rama `claude/elegant-edison-ukpni2`, idéntica a `main` en `c99e9b32`. No se modificó ningún archivo del repositorio. |
| API | NestJS 11 + Fastify en `localhost:3000/api/v1`, `NODE_ENV=development`. |
| Web | Angular 20 en `localhost:4200`. |
| Punto de venta | `localhost:4300`. |
| Datos | PostgreSQL 16 (base `virtex_qa`, migrada desde cero) y Redis. |
| Empresa de prueba | «Virtex Dev», RNC 130456781, usuario administrador con permiso «\*». |
| DGII | Simulador local escrito para esta prueba en `localhost:8085`. Reproduce el ambiente TesteCF: semilla, validación de semilla, recepción, consulta de resultado, RFCE, anulación de rangos y directorio. Valida el XSD y la firma, y permite forzar rechazos, caídas y estados. **No es la DGII.** |
| Certificado | `.p12` autofirmado, solo para pruebas. La DGII real no lo aceptaría. |
| Proveedor emisor | Un segundo RNC (101010632), con su propio certificado de prueba, para enviar un e-CF al receptor. |

**Limitaciones.**

1. No hubo intercambio con la DGII real ni prevalidación de ningún archivo en la Oficina Virtual. Lo que el simulador acepta solo demuestra que el XML pasa el XSD oficial y que la firma es correcta.
2. Una sola empresa y un solo usuario: no hay pruebas de carga ni de aislamiento entre empresas desde la interfaz.
3. El contenedor se reinició una vez durante la prueba. Al reiniciar el simulador se re-sembró el estado de un TrackID (E310000000005) y se perdió el token de sesión, lo que causó uno de los hallazgos (QA-19).
4. Los veredictos «Rechazado» y «En proceso» y la caída de la autoridad se forzaron en el simulador para probar cómo reacciona la aplicación.
5. No se ejercitaron: «Declarar presentada», el envío por correo de facturas, el modo sin conexión del POS, la nómina (bloqueada por QA-12) ni la aplicación móvil.
6. Fecha de corte: 19 de diciembre de 2026. Las normas citadas se verificaron en la documentación del repositorio y, donde hizo falta, en dgii.gov.do.

## 3. Metodología QA

1. **Puesta en marcha.** Base de datos nueva, migraciones, datos semilla de desarrollo, y la API, la web y el POS servidos con la configuración de `development`. Las URL de la DGII apuntan al simulador.
2. **Escenarios de usuario.** Pruebas exploratorias guiadas por la norma. Para cada flujo definí qué debe pasar según la DGII, lo hice desde la interfaz con Playwright (Chromium) y comparé el resultado esperado con el obtenido. Hice unos 95 pasos de prueba y capturé 171 pantallas; el informe usa 77.
3. **Verificación cruzada.**
   - Revisé cada respuesta de la API registrada por el navegador.
   - Consulté la base de datos (asientos, estados de envío, mensajes) y el registro de peticiones del simulador.
   - Abrí los archivos descargados: TXT de formatos y declaraciones, PDF y XML.
   - Solo para causas raíz, leí el código fuente, sin cambiarlo.
4. **Casos límite deliberados.**
   - RNC inválido.
   - Certificado vencido, de otro RNC o con contraseña errada.
   - Rango mal formado.
   - Factura rechazada por la autoridad.
   - Caída de la autoridad.
   - Token inválido.
   - e-CF alterado, duplicado o de un emisor desconocido.
   - Proveedor informal, proveedor extranjero, pago con retenciones y moneda extranjera.
5. **Severidad**, igual que en el primer informe:
   - **CRÍTICO**: impide operar de forma legal, segura o funcional en algo esencial.
   - **ALTO**: puede generar incumplimientos, pérdidas o fallos importantes.
   - **MEDIO**: deficiencia relevante con alternativa.
   - **BAJO**: mejora sin impacto inmediato.
6. **Evidencia.** Cada hallazgo tiene un identificador (QA-nn), los pasos, el resultado esperado y el obtenido, la norma y una figura. Las imágenes de archivos descargados muestran su contenido tal como salió de la aplicación, con las líneas en cuestión resaltadas. Las figuras 62, 65, 70, 72, 73 y 74 se capturaron de nuevo al final, con la aplicación levantada otra vez, porque la primera captura no mostraba el estado descrito. Para las figuras 9 y 59 se usó otra captura de la misma prueba. La figura 77 se capturó al final, porque el E46 con identificador no tenía imagen. La caída de la autoridad se repitió con E310000000007 (figuras 70 y 72).
7. **Puntuación.** Los 20 criterios del primer informe, del 1 al 10. Donde el uso de la aplicación no permite juzgar, como la calidad del código o la escalabilidad, se marca «No verificable por QA» y se deja la nota de la auditoría de código solo como referencia, fuera del promedio.

## 4. Inventario de módulos y flujos probados

Leyenda del resultado:

- ✅ funciona como exige la norma.
- ⚠️ funciona con defectos.
- ❌ falla.
- ⛔ no existe en la interfaz.

| # | Módulo | Pantalla | Flujos probados | Resultado | Hallazgos |
| --- | --- | --- | --- | --- | --- |
| 1 | Acceso | `/login` | Inicio de sesión, sesión vencida, reautenticación para acciones sensibles | ✅ | — |
| 2 | Perfil fiscal | Configuración › Perfil de la empresa | RNC con dígito verificador, razón social, dirección | ✅ | — |
| 3 | Certificado digital | Configuración › Comprobantes fiscales | `.p12` con clave errada, de otro RNC, vencido y válido | ✅ | QA-26 |
| 4 | Ambiente DGII | Configuración › Autoridad fiscal | TesteCF, CerteCF y producción; cambio con reautenticación | ✅ | — |
| 5 | Secuencias e-NCF | Comprobantes fiscales › Registrar rango | Rango invertido, solapado y válido por tipo | ✅ | — |
| 6 | Receptor electrónico | Autoridad fiscal › Servicios de receptor | URL a registrar en la DGII | ❌ | QA-07 |
| 7 | Clientes | Ventas › Clientes | RNC, cédula, consumidor final, extranjero | ⚠️ | QA-04 |
| 8 | Productos | Inventario › Productos | ITBIS 18 %, 16 % y exento | ✅ | — |
| 9 | Facturas de venta | Ventas › Facturas | E31, E32, E44, E45, E46, en DOP y en USD | ⚠️ | QA-04, QA-05 |
| 10 | Notas de crédito y débito | Detalle de la factura | E34 y E33 con referencia; nota de crédito sobre un e-CF rechazado | ⚠️ | QA-03 |
| 11 | Estado ante la DGII | Detalle de la factura | TrackID, estados, mensajes, reenviar, reemitir, anular | ⚠️ | QA-05, QA-20, QA-25 |
| 12 | Representación impresa | PDF | QR, código de seguridad, leyenda de contingencia | ⚠️ | QA-21 |
| 13 | Contingencia | Automática | Caída de la autoridad, emisión, reenvío y aceptación | ⚠️ | QA-18, QA-19 |
| 14 | Anulación de secuencias (ANECF) | — | Solo por API | ⛔ | QA-15 |
| 15 | Punto de venta | `localhost:4300` | Venta E32 (RFCE), E31 con RNC, RNC inválido | ⚠️ | QA-06, QA-23 |
| 16 | e-CF recibidos | Compras › Documentos electrónicos recibidos | Recepción, acuse firmado, firma alterada, duplicado, registrar factura | ⚠️ | QA-07, QA-16, QA-17 |
| 17 | Facturas de proveedor | Compras › Facturas de proveedor | Local, persona física, exterior, informal, NG 02-05 frente a NG 02-2026 | ⚠️ | QA-01, QA-10, QA-11 |
| 18 | Pagos a proveedores | Compras › Pagos | Pago con retenciones y reautenticación | ✅ | — |
| 19 | Contabilidad | Asientos (consultados en la base) | Ventas, compras, USD, retenciones | ✅ | — |
| 20 | Declaraciones fiscales | Contabilidad › Declaraciones fiscales | 606, 607, 608, 609, SUIR, 607 de consumo, IT-1, IR-17, IR-3, anticipo, IR-2, IR-1, 623, TSS | ⚠️ | QA-02, QA-03, QA-12, QA-13, QA-14 |

Documentos emitidos durante la prueba, con su estado final ante el simulador:

| Estado final | Documentos |
| --- | --- |
| Aceptado | E31 #1, #2, #5 y #6; E32 #1 y #2 (el #2 desde el POS); E33 #1; E34 #1 y #2; E44 #2 |
| Error, nunca transmitido | E44 #1, E45 #1, E46 #1 a #3 y E31 #3 (desde el POS) |
| Rechazado | E31 #4, por rechazo forzado en el simulador |

Datos de prueba principales:

| Tipo | Datos |
| --- | --- |
| Clientes | Comercial Alfa SRL (RNC 101010632), María Gómez (cédula), Zona Franca Beta SRL, Ministerio de Pruebas, Acme Imports LLC y Global Trade GmbH (extranjeros) |
| Proveedores | Suministros Delta SRL (RNC 101000112), Pedro Martínez (cédula 40200123459), Cloud Services Inc. (Estados Unidos), José Ramírez (informal) |
| Otros | Tasa de cambio USD de 63.50 |

## 5. Auditoría funcional por módulo

Cada apartado dice qué se hizo, qué debía pasar y qué pasó. Los defectos llevan su identificador; el detalle completo está en la matriz de hallazgos (sección 14).

### 5.1 Puesta en marcha y acceso

- **Arranque.**
  - Las 272 migraciones corren sobre una base vacía y los datos semilla crean la empresa y el usuario de pruebas.
  - `/api/v1/health/ready` responde 200. La web y el POS levantan con `nx serve`.
  - Para levantarlo hubo que alinear la contraseña del rol de base de datos con la configuración local. Es un ajuste del entorno, no un defecto del producto.
- **Inicio de sesión.**
  - Funciona con el usuario semilla.
  - La sesión vencida redirige a `/login` y, al volver a entrar, regresa a la pantalla donde estaba.
- **Reautenticación.**
  - Las acciones sensibles piden de nuevo la contraseña: cambiar el ambiente de la DGII, cargar certificados (alcance `manage_fiscal_credentials`) y pagar a un proveedor (`move_funds`).
  - Es una buena práctica que pocos productos del mercado local aplican.

*Evidencia: figura 1.*

![Pantalla de inicio de Virtex tras iniciar sesión: saludo, accesos rápidos, actividad reciente y próximos vencimientos](evidencias/capturas/02-tras-login.png)

Figura 1. Inicio de la web tras iniciar sesión con el usuario de desarrollo en la empresa «Virtex Dev» (RNC 130456781): accesos rápidos, actividad reciente y vencimientos.

### 5.2 Configuración fiscal del emisor

| Prueba | Esperado | Obtenido | Resultado |
| --- | --- | --- | --- |
| RNC de la empresa con dígito verificador errado | Rechazo | «El RNC no es válido para República Dominicana.» | ✅ |
| Certificado con contraseña incorrecta | Rechazo claro | «No se pudo abrir el certificado: archivo inválido o contraseña incorrecta.» | ✅ |
| Certificado emitido a otro RNC | Rechazo | «Este certificado es de otra empresa: «Otra Empresa SRL», RNC 101010632. El de tu empresa es 130456781.» | ✅ |
| Certificado vencido | Rechazo | Rechazado: «venció el 19/12/2026». La fecha sale en UTC; en Santo Domingo todavía era el 18 (QA-26) | ✅ con defecto bajo |
| Certificado de prueba válido | Se guarda cifrado, con su vencimiento | Activo, marcado «Prueba», vence el 18/12/2027 | ✅ |
| Cambio de ambiente a TesteCF | Reautenticación y aviso de que no tiene efecto fiscal | Pide la contraseña; avisa que en CerteCF la DGII no publica el directorio de receptores | ✅ |
| Rango e-NCF con «desde» mayor que «hasta» | Rechazo | Rechazado | ✅ |
| Rango E31 válido | Se registra con su vencimiento | Registrado; las facturas lo consumen en orden | ✅ |
| URL del receptor que se deben registrar en la DGII | `http://…/api/v1/einvoicing/do/receptor/<RNC>/fe/…` | `http://localhost:3000/api/v1/api/v1/einvoicing/…`: el prefijo sale duplicado. La pantalla dice «Regístralas ante la administración tributaria» | ❌ QA-07 |

*Evidencia: figuras 2 a 11.*

![Perfil de la empresa con el aviso de error del RNC](evidencias/capturas/10-rnc-invalido-respuesta.png)

Figura 2. Perfil de la empresa con un RNC inválido: al guardar, el sistema lo rechaza con «El RNC no es válido para República Dominicana.»

![Carga de certificado con el error de contraseña](evidencias/capturas/13a-cert-clave-incorrecta.png)

Figura 3. Carga del certificado con contraseña incorrecta: «No se pudo abrir el certificado: archivo inválido o contraseña incorrecta.»

![Carga de certificado de otra empresa rechazada](evidencias/capturas/13b-cert-otro-rnc.png)

Figura 4. Certificado de otro contribuyente: «Este certificado es de otra empresa: «Otra Empresa SRL», RNC 101010632. El de tu empresa es 130456781.»

![Carga de certificado vencido rechazada](evidencias/capturas/13c-cert-vencido.png)

Figura 5. Certificado vencido: «El certificado digital venció el 19/12/2026. Carga el certificado renovado antes de emitir comprobantes electrónicos.» Debajo, el aviso de que en CerteCF la DGII no publica el directorio de receptores.

![Certificado de prueba cargado y listado como activo](evidencias/capturas/13d-cert-valido.png)

Figura 6. Certificado de prueba válido: «Certificado cargado y validado correctamente.» Firma QA, titular Virtex Dev SRL (RNC 130456781), vence 18/12/2027, estado Activo y Prueba. Es un certificado autofirmado, solo para pruebas.

![Diálogo de verificación de seguridad que pide la contraseña](evidencias/capturas/15a-step-up.png)

Figura 7. Cambiar el ambiente fiscal pide reautenticación: «Verificación de seguridad — Acción protegida».

![Autoridad fiscal cambiada a Pre-certificación con el certificado Firma QA](evidencias/capturas/15b-ambiente-testecf.png)

Figura 8. «Ambiente cambiado.»: autoridad fiscal en «Pre-certificación (TesteCF)» con el certificado «Firma QA»; las URL del receptor ya muestran el prefijo duplicado «/api/v1/api/v1/».

![Formulario de rango con Desde 100 y Hasta 1 y el error](evidencias/capturas/18-rango-desde-mayor-hasta.png)

Figura 9. Registro de un rango con «Desde» 100 y «Hasta» 1: el sistema lo rechaza con «El número final no puede ser menor que el inicial.»

![Tabla de rangos autorizados E31 a E47 en vigor](evidencias/capturas/19b-rangos-registrados.png)

Figura 10. «Rango registrado.»: rangos E31, E32, E33, E34, E41, E43, E44, E45, E46 y E47 del 1 al 1,000, vigentes hasta el 31/12/2027, con autorizaciones de prueba (QA-E31…), todos «En vigor».

![Tarjetas Autoridad fiscal y Servicios de receptor electrónico con las URL](evidencias/capturas/56a-autoridad-fiscal.png)

Figura 11. Tarjetas «Autoridad fiscal» (TesteCF) y «Servicios de receptor electrónico» (Activo): las URL que se piden registrar ante la administración tributaria duplican el prefijo («/api/v1/api/v1/…»).

### 5.3 Clientes y productos

- **RNC y cédula.** Un cliente con RNC de dígito verificador errado se rechaza al guardar («El RNC no es válido. Revisa que esté completo y bien tecleado.»), y la cédula se valida con su propio algoritmo. ✅
- **Consumidor final.** Existe y se usa por defecto en las ventas de consumo. ✅
- **Cliente extranjero.** El formulario no tiene dónde guardar el identificador fiscal extranjero de forma que llegue al e-CF.
  - Con un pasaporte o identificador como «X1234567», la factura E46 manda solo los dígitos como `RNCComprador` y falla el esquema de la DGII (figura 77).
  - Sin identificador, la exportación queda en error.
  - Ver QA-04.
- **Productos.** Se crearon con ITBIS 18 %, 16 % y exento. La tasa del producto pasa a la línea de la factura. ✅

*Evidencia: figuras 12 y 13.*

![Alta de cliente con el error de RNC](evidencias/capturas/23b-cliente-rnc-invalido-guardar.png)

Figura 12. Alta de cliente con RNC inválido: «El RNC no es válido. Revisa que esté completo y bien tecleado.»

![Lista de cuatro productos con precio, costo y existencias](evidencias/capturas/27b-productos.png)

Figura 13. Catálogo de productos de la prueba: Arroz selecto 10 lb, Laptop QA 14, Servicio de consultoría (hora) y Yogur natural 1 L.

### 5.4 Facturación de ventas en la web

La factura tiene dos pestañas, «Contenido» y «Fiscal y cobro». El tipo de comprobante viene en «Automático: comprobante electrónico según el comprador», con tipo de ingreso y forma de pago, que la DGII exige en el e-CF.

| Caso | Esperado | Obtenido | Resultado |
| --- | --- | --- | --- |
| E31 a Comercial Alfa SRL: 97,500 + ITBIS 17,550 | Numerar, firmar, enviar y obtener TrackID y veredicto | E310000000001 aceptado, con TrackID, código de seguridad y QR | ✅ |
| E31 a persona con cédula | Igual | E310000000002 aceptado | ✅ |
| E32 a consumidor final, 1,016 | Menos de RD$250,000: resumen RFCE | Enviado al servicio RFCE del simulador y aceptado | ✅ |
| E44 a zona franca con ITBIS 18 % | La interfaz no debería permitir ITBIS en un e-CF 44 | «Factura E440000000001 emitida»; después queda en error, «la línea 1 lleva ITBIS…» | ❌ QA-05 |
| E44 exento | Aceptado | E440000000002 aceptado | ✅ |
| E45 a un ministerio con retención | Avisar antes de numerar | Error después de numerar: «el e-CF tipo 45 no admite retenciones» | ❌ QA-05 |
| E46 a Acme Imports LLC, en USD | Exportación con `IdentificadorExtranjero` | Tres intentos y tres errores: con ITBIS, con el identificador en `RNCComprador` (falla el XSD) y sin identificador | ❌ QA-04, QA-05 |
| Factura en USD con tasa 63.50 | Convertir a pesos en libros y en declaraciones | Libros convertidos, declaraciones no | ⚠️ QA-02 |

*Evidencia: figuras 14 a 16.*

![Pestaña Fiscal y cobro de una factura de venta](evidencias/capturas/29b-factura-e31-fiscal.png)

Figura 14. Pestaña «Fiscal y cobro» de una factura de venta: comprobante «Automático: comprobante electrónico según el comprador», tipo de ingreso 01 y forma de pago; debajo, «Retenciones en la fuente».

![Panel del documento electrónico con estado Aceptado y código QR](evidencias/capturas/35-e31-aceptado.png)

Figura 15. E310000000001 (FAC-00000001) «Aceptado» por el simulador DGII local: «El documento tiene validez fiscal.», con identificador de la autoridad, código de seguridad y QR.

![Lista de facturas de venta con estado Por cobrar](evidencias/capturas/34-lista-facturas.png)

Figura 16. Lista de facturas: e-NCF, cliente, monto y estado de cobro («Por cobrar»), sin columna de estado ante la DGII.

### 5.5 Compras y retenciones

| Caso | Esperado según la norma | Obtenido | Resultado |
| --- | --- | --- | --- |
| P1. Suministros Delta SRL, NCF B0100000123, bienes 3,000 + ITBIS 540 | Sin retención: sociedad que vende bienes | Se guarda en borrador; «Enviar a aprobación» la contabiliza | ✅ |
| P2. Pedro Martínez (cédula), B0100000045, honorarios 50,000 + ITBIS 9,000 | Retener 100 % del ITBIS (Decreto 293-11) y 15 % de ISR (Ley 30-26, desde el 1-jul-2026) | La interfaz deja ambas retenciones en 0. La API rechaza y pide llenar «withholdingOverrideReason», un campo que la interfaz no tiene. Con 9,000 y 7,500 digitados a mano se acepta: neto 42,500 | ⚠️ QA-10 |
| P3. Cloud Services Inc. (EE. UU.), servicio digital USD 200 | ISR 15 % (art. 305-2, Ley 30-26) | La API lo exige (régimen `DO-ISR-15-EXT-DIGITAL`) | ✅ |
| P3b. El mismo pago con el número de factura extranjera INV-2026-1202 en el campo NCF | Un emisor electrónico documenta el pago al exterior con un E47 | ««INV-2026-1202» no tiene la forma que DGII exige… (format)». Solo pasa con un B17 de papel digitado a mano (B1700000001) | ❌ QA-01 |
| P4. José Ramírez, informal con cédula, bienes 2,500 sin NCF | El comprador emite el E41 | Se guarda en borrador, pero el envío se bloquea: «{{authority}} numera el comprobante del proveedor, y {{supplier}} está registrado ante ella…». No hay forma de emitir el E41 | ❌ QA-01, QA-23 |
| P5. Suministros Delta, servicio profesional 20,000 + 3,600 con B0100000124 | Retener 30 % del ITBIS (NG 02-05) | Exigido: `DO-ITBIS-30-PROF` | ✅ |
| P5 con e-CF E310000000777 | Sin retención: la NG 02-2026 la elimina si el proveedor factura con e-CF (desde el 16-sep-2026) | Sin retención | ✅ |

Observaciones del formulario:

- **Desglose fiscal.** La sección viene plegada y el ITBIS se digita a mano: las líneas de una factura de proveedor no llevan tasa (QA-11).
- **Categoría NG 02-05.** El selector muestra códigos internos como PROFESSIONAL o MOVABLE\_RENTAL (QA-24).
- **Tipo 02.** La etiqueta abrevia el texto oficial del 606 (QA-27).

*Evidencia: figuras 17 a 25.*

![Formulario de factura de proveedor con líneas sin columna de impuesto](evidencias/capturas/59-ap-desglose.png)

Figura 17. Nueva factura de proveedor: las líneas no tienen tasa de ITBIS; el impuesto se escribe aparte, en «Desglose fiscal».

![Factura de honorarios a persona física con retenciones en cero](evidencias/capturas/61a-ap-p2-retenciones-sugeridas.png)

Figura 18. P2: honorarios de 50,000 al proveedor persona física Pedro Martínez (B0100000045). El desglose deja en 0 el ITBIS retenido y la retención de renta, sin sugerirlos; tipo «02 — Bienes y servicios para…».

![Factura de proveedor en borrador con retenciones de 16,500](evidencias/capturas/61d-ap-p2-guardada.png)

Figura 19. P2 guardada como borrador («Factura creada con éxito.») después de escribir a mano las retenciones: ITBIS retenido 9,000.00 y renta 7,500.00 (16,500.00 en total).

![Factura de proveedor bloqueada con un error que nombra un campo interno](evidencias/capturas/64a-ap-p5-b01-profesional-sin-retencion.png)

Figura 20. P5 de servicios profesionales con B01 de Suministros Delta SRL y sin retención: el sistema la bloquea con «La retención indicada (0 / 0) no corresponde al régimen aplicable (0.3 / 0, regímenes: DO-ITBIS-30-PROF)…», que pide llenar «withholdingOverrideReason», el nombre interno del campo.

![Factura de proveedor con e-CF guardada sin retenciones](evidencias/capturas/64b-ap-p5-ecf-profesional.png)

Figura 21. P5 con el e-CF E310000000777 de Suministros Delta SRL (20,000 + ITBIS 3,600): «Factura creada con éxito» sin retenciones (ITBIS y renta 0.00), como dispone la NG 02-2026 cuando el proveedor factura con e-CF. El campo NG 02-05 muestra el código crudo «PROFESSIONAL — Servicios profesionales liberales».

![Factura de proveedor del exterior en USD con retención de renta](evidencias/capturas/62c-ap-p3-exterior-retencion.png)

Figura 22. P3: Cloud Services Inc. (exterior), en USD, factura INV-2026-1201 por almacenamiento en la nube de 200, con retención de renta de 30 (15 %).

![Error al usar el número de factura del proveedor como NCF](evidencias/capturas/62e-ap-p3b-ncf-con-numero-factura.png)

Figura 23. P3b: «INV-2026-1202» escrito en el campo NCF se rechaza con «… no tiene la forma que DGII exige para el comprobante del proveedor (format)»; el mensaje deja ver la clave «(format)».

![Factura de proveedor B17 en USD guardada](evidencias/capturas/62f-ap-p3b-b17.png)

Figura 24. P3b solo se acepta al teclear un B17 a mano: B1700000001 de Cloud Services Inc. por USD 100.00, concepto DIGITAL (15 %) y retención de renta de 15.00.

![Factura de proveedor sin NCF bloqueada con marcadores sin reemplazar](evidencias/capturas/63c-ap-p4-sin-ncf-bloqueada.png)

Figura 25. P4: compra de 2,500 a José Ramírez sin NCF, bloqueada al enviarla a aprobación con un mensaje cuyos marcadores no se reemplazan: «{{authority}} numera el comprobante del proveedor, y {{supplier}} está registrado ante ella…».

### 5.6 Pagos a proveedores

P2 se pagó con PAY-2026-000001 por el neto de 42,500. La aplicación avisó que la cuenta quedaba en sobregiro y pidió la contraseña (alcance `move_funds`). La fecha de pago llega después al 606, que la exige cuando hay retenciones. ✅

*Evidencia: figuras 26 y 27.*

![Diálogo de verificación de seguridad al pagar](evidencias/capturas/66b2-ap-pago-stepup.png)

Figura 26. Pagar facturas de proveedor pide reautenticación («Verificación de seguridad»).

![Pago a proveedor registrado por 42,500](evidencias/capturas/66c-ap-pago-registrado.png)

Figura 27. Pago PAY-2026-000001 registrado: RD$42,500.00 a Pedro Martínez por la B0100000045, es decir, 59,000 menos 16,500 retenidos.

### 5.7 Punto de venta

- **Venta a consumidor final.** Turno abierto y venta por 1,016 en efectivo (ticket F8C46228). Sale el E320000000002, aceptado como RFCE. ✅
- **Venta con el RNC de Comercial Alfa SRL, 2,950.** Sale el E310000000003, que nunca se transmite.
  - En la base queda en error en cada intento (cinco en la primera revisión y siete al final de la prueba): «FechaVencimientoSecuencia: la autorización del rango no tiene fecha de vencimiento registrada; añádela en Ajustes › Comprobantes fiscales».
  - El rango sí tiene vencimiento: el PDF de las facturas web dice «Válido hasta: 31/12/2027». El mensaje manda a corregir algo que está bien.
  - La lista de tickets muestra la venta como «Cobrada», sin estado fiscal. La fila no abre un detalle y la configuración de la autoridad fiscal no lo lista para revisión. **El fallo no se ve en ninguna pantalla** (QA-06).
- **RNC inválido (131123456).** Al cobrar, la API responde 400 y el POS muestra la clave sin traducir `[[invoices.document_type_requires_buyer_tax_id]]` (QA-23).

*Evidencia: figuras 28 a 30.*

![Punto de venta con el diálogo Venta registrada](evidencias/capturas/52b-pos-venta-hecha.png)

Figura 28. POS: venta registrada con el ticket F8C46228, total RD$1,016.00, efectivo RD$1,020.00 y cambio RD$4.00.

![Lista de tickets del punto de venta](evidencias/capturas/55b-ticket-e31-error.png)

Figura 29. Tickets de punto de venta: E310000000003 y E320000000002 aparecen como «Cobrada», sin el estado del e-CF ante la DGII.

![Punto de venta con un error que muestra una clave sin traducir](evidencias/capturas/75b-pos-rnc-invalido-resultado.png)

Figura 30. POS: al cobrar a una empresa con RNC inválido, el error se muestra como la clave sin traducir «\[\[invoices.document\_type\_requires\_buyer\_tax\_id\]\]».

### 5.8 Comprobantes electrónicos recibidos

- **Preparación.** Generé un E31 de otro contribuyente (RNC 101010632) por 17,700, firmado con su propio certificado de prueba, y lo envié al receptor de Virtex Dev.
- **Pruebas del receptor.**

| Prueba | Resultado |
| --- | --- |
| URL que muestra la aplicación | 404 (QA-07) |
| URL correcta | 200 y acuse ARECF firmado, estado 0 |
| Monto alterado sin volver a firmar | ARECF estado 1, motivo 2: firma |
| Envío duplicado | Motivo 3 |
| RNC receptor inexistente | 404 |
| Archivo que no es XML | 415 |

El receptor valida bien.

- **Bandeja.** El documento aparece en «Documentos electrónicos recibidos», con el emisor identificado solo por su RNC.
- **«Registrar factura».**
  - Primero lo bloqueó porque el simulador no conocía el e-CF. Es una protección correcta contra facturas falsas. ✅
  - Registrado el e-CF en el simulador, la cabecera sale precargada (NCF, fechas, forma de pago 04, ITBIS 2,700), con la etiqueta «IA · 100 %» sobre datos que se leyeron del XML.
  - Las líneas quedan vacías. No crea el proveedor: «No tienes un proveedor con el RNC 101010632 (Otra Empresa SRL)» (QA-17).
- **Aprobación comercial.** No hay forma de aceptar o rechazar comercialmente un e-CF recibido, es decir, de enviar el ACECF (QA-16).

*Evidencia: figuras 31 a 34.*

![Lista de documentos electrónicos recibidos](evidencias/capturas/73a-recibidos-lista.png)

Figura 31. Documentos electrónicos recibidos: E310000000101 del RNC 101010632 por 17,700.00, «Por registrar». La fila solo ofrece «Registrar factura»: no hay acción para aceptarlo o rechazarlo comercialmente (ACECF).

![Aviso al registrar un comprobante recibido que la autoridad no tiene](evidencias/capturas/73c-recibido-no-encontrado-dgii.png)

Figura 32. Al registrar un e-CF recibido que el simulador DGII no tiene: «La autoridad tributaria aún no registra este comprobante. Puede que el proveedor no lo haya transmitido; vuelve a intentarlo más tarde o pídele que lo envíe.»

![Factura de proveedor prellenada desde un XML con campos marcados IA](evidencias/capturas/73d-registrar-desde-recibido-ok.png)

Figura 33. Factura de proveedor prellenada desde el XML recibido: la cabecera sale marcada «IA · 100 %» (NCF, fechas y forma de pago), pero la línea queda sin descripción y con precio 0; el proveedor (RNC 101010632) no existe y se ofrece registrarlo.

![Resultados de pruebas HTTP contra el receptor electrónico](evidencias/capturas/88-receptor-pruebas.png)

Figura 34. Pruebas con curl del receptor electrónico (salida de texto). La URL que muestra la app da 404 y la correcta devuelve un ARECF firmado (Estado 0). Rechaza la firma alterada (motivo 2), el duplicado (motivo 3), el RNC inexistente, el archivo que no es XML y el XML con entidad externa (XXE).

## 6. Auditoría técnica observada

Esta sección juzga lo que se ve desde afuera mientras se usa el producto: respuestas de la API, errores, consola del navegador, registros del servidor y del simulador, y tiempos. La calidad del código y la arquitectura quedaron en el primer informe.

**Tráfico registrado durante la prueba** (servidor local, un usuario):

| Indicador | Valor |
| --- | --- |
| Peticiones a la API | 5,838 |
| Respuestas 2xx | 5,780 (200: 2,934; 204: 2,758; 201: 88) |
| Respuestas 4xx | 57 (400: 29; 401: 9; 422: 8; 403: 6; 404: 5) |
| Respuestas 5xx | **0** |
| Tiempo de respuesta | p50 7 ms; p90 52 ms; p95 76 ms; p99 155 ms |
| Más lento | PDF de la factura: 1,018 ms |
| Emitir una factura (`POST /invoices`) | p50 135 ms, máximo 185 ms |
| Venta del POS | p50 72 ms |
| Nota de crédito | 139 ms |
| Recepción de un e-CF | 206 ms |

Cada 4xx corresponde a una prueba deliberada o a un hallazgo de este informe. Estos tiempos no anticipan el rendimiento en producción, porque no hubo carga ni red real.

**Lo que funciona bien:**

- **Errores con estructura estable.** Cada error trae `code`, `messageKey` y `params`, y casi siempre un mensaje en español que dice qué hacer.
- **Reglas fiscales en el servidor.** Las retenciones, el formato del NCF, el RNC y la cédula se validan en el servidor y no dependen de la pantalla.
- **Reconciliador.**
  - Corre cada 5 minutos.
  - Después de la caída forzada, que terminó a las 07:13 UTC, reenvió los dos documentos pendientes a las 07:25 (intento 2) y confirmó su aceptación a las 07:30 (intento 3), sin intervención.
  - El simulador registró la secuencia completa: semilla, validación de semilla, recepción, consulta de resultado y consulta de directorio.
- **Consola sin errores de página.** Ningún error de JavaScript en los pasos capturados.

**Defectos técnicos observados:**

| Defecto | Detalle | Hallazgo |
| --- | --- | --- |
| La validación de reglas del e-CF corre después de asignar el e-NCF | Un documento que no se puede transmitir consume un número de la secuencia autorizada. Es la causa de los seis e-NCF en error | QA-05 |
| Reintentos que no terminan bien | Un error de la validación previa se reintenta aunque no puede cambiar: el código prevé hasta 12 intentos, con esperas de hasta 6 horas (fiscal-submission.service.ts:57, 70 y 1209-1227). Iban 5 en la primera revisión y 7 al final. La pantalla dice «Se reintenta automáticamente» sin avisar de que cada intento fallará igual. Cada intento repite el mensaje en la lista. Errores de la validación propia aparecen bajo «Mensajes de DGII» | QA-25 |
| Un 401 de la autoridad se trata como contingencia | Con el token de sesión inválido, la nota de crédito E340000000002 quedó «En contingencia» sin que la autoridad estuviera caída | QA-19 |
| Mensajes obsoletos | Ya aceptado el documento, sigue a la vista «No se pudo contactar a la autoridad fiscal…» | QA-25 |
| Claves y campos internos en pantalla | Ver la sección 5 y QA-23: `[[invoices.document_type_requires_buyer_tax_id]]`, `{{authority}}`, `{{supplier}}`, `(format)`, «withholdingOverrideReason», «ingresosBrutosAnterior», `[[returns.do.option.tipo_anulacion.01]]` | QA-10, QA-23 |
| Traducciones faltantes en la consola | `common.skip_to_content`, `charts.types.*` | QA-28 |

**Registros del servidor:**

| Mensaje | Causa |
| --- | --- |
| «Fallo al obtener la semilla de autenticación ante la DGII: HTTP 503» | La caída forzada, como se esperaba |
| «Error reading the registry for 101010632» | La consulta del registro de RNC no tiene salida a internet en este entorno |
| Errores de verificación del refresh token | Sesiones vencidas |
| «must be owner of materialized view analytical\_report\_data» | Error de entorno: las migraciones corrieron con un rol de base de datos distinto al de la aplicación. Conviene documentarlo para el despliegue |

## 7. Seguridad observada (OWASP Top 10, 2021)

Son pruebas de usuario y de caja negra contra la instancia local. No son una prueba de penetración.

| Categoría | Observado en la prueba | Resultado |
| --- | --- | --- |
| A01 Control de acceso | Sin sesión, `/invoices` y `/einvoicing/sequences/void` responden 401. Las acciones sensibles piden reautenticación. El permiso «\*» del administrador no se respeta en IR-3, SUIR y Novedades TSS: falla cerrado, deniega y no expone datos. El aislamiento entre empresas no se probó: había una sola | ⚠️ QA-12 |
| A02 Criptografía | La pantalla del certificado indica que se guarda cifrado y solo se usa para firmar. Los tokens van en cookies `HttpOnly`. En local no llevan `Secure` ni hay HSTS porque se sirve por HTTP; hay que verificarlo en producción | ✅ en local |
| A03 Inyección | El receptor rechaza contenido que no es XML (415) y un e-CF con `DOCTYPE` y entidad externa (XXE) antes de interpretarlo. Los formularios validan RNC, cédula, NCF y montos en el servidor | ✅ |
| A04 Diseño inseguro | La validación del e-CF después de numerar rompe la integridad de la secuencia autorizada. La reautenticación para credenciales fiscales y movimientos de fondos es un buen diseño | ⚠️ QA-05 |
| A05 Configuración | CSP con `frame-ancestors 'none'` y `object-src 'none'`, pero `script-src` admite `'unsafe-inline'`. También `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, COOP y límite de 600 peticiones por minuto. Los errores no exponen trazas | ✅ con mejora |
| A06 Componentes vulnerables | No observable desde la aplicación | No verificable |
| A07 Autenticación | El refresh token está limitado a la ruta `/api/v1/auth/refresh`. Hay patrón `XSRF-TOKEN` (cookie y cabecera) y reCAPTCHA en el inicio de sesión. La sesión vencida vuelve a `/login` | ✅ |
| A08 Integridad de datos | El receptor verifica la firma (e-CF alterado: motivo 2) y los duplicados (motivo 3), y responde con ARECF firmado. Rechaza el certificado de otro RNC | ✅ |
| A09 Registro y monitoreo | Los registros son estructurados, con identificador de petición. El E31 del POS que nunca se transmitió no produce ninguna alerta visible | ⚠️ QA-06 |
| A10 SSRF | Las URL de la DGII son configuración del servidor, sin entrada del usuario desde la interfaz | No verificable |

**Endpoints públicos del receptor.** Los servicios de recepción y aprobación comercial deben ser públicos porque la DGII y los emisores los llaman sin sesión. La aplicación ofrece «Exigir autenticación a quienes envían documentos» para quien declare ese servicio ante la DGII. En la prueba se comportaron de forma defensiva: firma, duplicado, tipo de contenido y RNC inexistente.

## 8. Auditoría fiscal dominicana: formatos y declaraciones

Todo se generó desde **Contabilidad › Declaraciones fiscales** con los datos de diciembre de 2026 que dejó la prueba. Cada archivo descargado se abrió y se cuadró contra los documentos y los asientos. La factura E310000000007, emitida al final para repetir la caída, es posterior a esos archivos y no está en sus cifras.

Ninguno se prevalidó en la Oficina Virtual de la DGII. Que un archivo tenga la estructura correcta no prueba que la DGII lo acepte.

### 8.1 Calendario y declaraciones disponibles

- **Calendario.** Tiene las columnas 606, 607, 608, 609 y SUIR. Diciembre de 2026 aparece «Sin generar», con vencimiento el 15/01/2027, el día 15 del mes siguiente que fija la NG 07-2018. Enero a noviembre dicen «No aplica» porque la empresa no existía. ✅
- **Declaraciones a solicitud.** Se preparan mes a mes y solo se presentan cuando hay algo que declarar: 607 de consumo, IT-1, IR-17, IR-3, anticipo de ISR, IR-2, IR-1, 623 y Novedades TSS.
- **Ausentes.**
  - No aparecen ni IR-13 ni IR-18.
  - El IR-18 no aplica a la empresa: la DGII aclaró en septiembre de 2025 que corresponde solo a quien percibe salarios.
  - Del IR-13 no se confirmó si sigue siendo exigible al agente de retención. Es lo mismo que dijo el primer informe.

### 8.2 Formatos de envío de datos

**606 — Compras de bienes y servicios (NG 07-2018 y 05-2019)**

- Generó 3 registros y, después del pago al exterior con B17, 4. La comprobación no encontró errores.
- **Lo que está bien.**
  - Los 23 campos salen en el orden oficial.
  - «ITBIS por adelantar» es el facturado menos el llevado al costo.
  - La fecha de pago aparece en la compra con retenciones: 9,000 de ITBIS y 7,500 de ISR tipo 02.
  - La forma de pago es 04 (a crédito) mientras la factura no se ha pagado.
  - La compra con e-CF E310000000777 entra sin retención.
- **Lo que está mal.**
  - La línea del B17 lleva **100.00, el monto en dólares**. En libros la misma compra es RD$6,350.00 (QA-02).
  - El RNC del propio contribuyente en esa línea es intencional: el código cita el instructivo de julio de 2025.
  - La compra al proveedor informal no aparece, porque la aplicación no dejó registrarla (QA-01).

**607 — Ventas de bienes y servicios**

- La comprobación responde 422:

> «1 comprobante(s) no cumplen lo que la herramienta de la DGII valida en cada línea del 607 (… 1 identificación del comprador …): E460000000003 (1). Corrígelos y vuelve a generar el formato»

- El mensaje es preciso, pero el usuario no puede corregirlo: la interfaz no tiene dónde poner el identificador del comprador extranjero (QA-04), y el documento en error no se puede anular (QA-05).
- Además, la empresa solo emitió e-CF, así que no debería tener que presentar el 607. La dispensa que el 608 sí muestra nunca llega a mostrarse aquí, porque la validación de líneas corre antes (QA-13).

**608 — Comprobantes anulados**

- Muestra la dispensa: «No tienes que presentar el 608 de este período: todos tus comprobantes fueron electrónicos (e-CF) y la DGII ya los recibió… Fundamento: DGII, Comunidad de Ayuda (2024): Norma General 01-20 y Ley 32-23».
- Genera un archivo con 0 registros.
- **Dos defectos.**
  - La frase «la DGII ya los recibió» es falsa en este caso: seis e-CF nunca se transmitieron (QA-13).
  - Las opciones del tipo de anulación muestran claves sin traducir, `[[returns.do.option.tipo_anulacion.01]]` (QA-23).

**609 — Pagos al exterior**

- **Primer intento.** Con el pago a Cloud Services Inc. sin NCF, el 609 se bloqueó por el campo 8, «número de documento».
  - El instructivo pide el número del documento que sustenta el pago: contrato, factura, pagaré o recibo. El sistema solo lo toma del campo NCF e ignora el número de factura del proveedor.
  - El mensaje identifica la factura por su UUID interno: «25aa09f9-4266-… (Cloud Services Inc.: 8)» (QA-23).
- **Con el B17 digitado a mano** sale:

`Cloud Services Inc|2|987654321|840|2|24|0|B1700000001|20261219|100.00|20261219|100.00|15.00`

- País 840, tipo de servicio 2, detalle 24 y parte relacionada 0 son correctos.
- **Monto facturado, renta presunta e ISR retenido van en dólares**: 100.00 y 15.00. En libros son RD$6,350.00 y RD$952.50 (QA-02).
- Según la DGII, las operaciones en divisas se reportan a la tasa vigente al momento de la operación: Consulta 23-2023, CT art. 293 y Decreto 139-98, arts. 108-109.

**623 — Retenciones del Estado**

Responde «Ninguna entidad del Estado te retuvo ISR…». Es correcto: no se registró ningún cobro con retención de una entidad estatal. ✅

**607 de consumo — Resumen de facturas de consumo**

2 comprobantes, RD$2,000.00 facturado y RD$32.00 de ITBIS, los dos menores de RD$250,000. Cuadra con E32 #1 y E32 #2. ✅

*Evidencia: figuras 35 a 43.*

![Pantalla Declaraciones fiscales con borradores mensuales](evidencias/capturas/67a-declaraciones-lista.png)

Figura 35. «Declaraciones fiscales» (12 formatos, año 2026): borradores mensuales, como el resumen 607 de consumo, el IT-1 y el IR-17, que se descargan por período.

![Panel del 606 generado con huella y botones](evidencias/capturas/68a-606-comprobar.png)

Figura 36. 606 de diciembre de 2026 «Generada»: «Generado: 3 registros.», huella SHA-256 y los botones Descargar, Comprobar y Declarar presentada.

![Archivo 606 con la línea del B17 resaltada](evidencias/capturas/80-606-archivo.png)

Figura 37. Archivo 606 descargado (DGII\_F\_606\_130456781\_202612): la línea del B17 trae 100.00, el monto en USD sin convertir a pesos.

![Error al generar el 607](evidencias/capturas/69-607-comprobar.png)

Figura 38. 607 bloqueado: «1 comprobante(s) no cumplen lo que la herramienta de la DGII valida en cada línea del 607 (…)» por el E460000000003.

![Panel del 608 con advertencia y selector de tipo de anulación](evidencias/capturas/69-608-comprobar.png)

Figura 39. 608: «No tienes que presentar el 608 de este período: todos tus comprobantes fueron electrónicos (e-CF) y la DGII ya los recibió…» y «Generado: 0 registros.». Las opciones del selector «Tipo de anulación» son claves sin traducir («\[\[returns.do.option.tipo\_anulacion.01\]\]» y siguientes), según el texto de la página; en la captura el selector está cerrado.

![Error del 609 que identifica el pago con un UUID](evidencias/capturas/69-609-comprobar.png)

Figura 40. 609 bloqueado: el pago al exterior se identifica por el UUID interno de la factura («25aa09f9-4266-…» (Cloud Services Inc.: 8)), no por su número.

![Archivo 609 con montos en USD](evidencias/capturas/81-609-archivo.png)

Figura 41. Archivo 609 descargado: monto facturado 100.00 e ISR 15.00 en USD; en libros son RD$6,350.00 y RD$952.50.

![Error del 623 sin retenciones del Estado](evidencias/capturas/70-623.png)

Figura 42. 623: «Ninguna entidad del Estado te retuvo ISR en este año fiscal: no hay 623 que enviar…».

![Archivo del resumen 607 de facturas de consumo](evidencias/capturas/84-607fc-archivo.png)

Figura 43. Archivo del resumen 607 de facturas de consumo, descargado.

### 8.3 Declaraciones juradas

Las declaraciones salen como borradores en TXT con las casillas del formulario y avisos, para digitarlas en la Oficina Virtual. La aplicación no las presenta ni las prevalida.

**IT-1 y Anexo A — ITBIS de diciembre de 2026**

| Casilla | Borrador | Valor correcto según los documentos | Observación |
| --- | --- | --- | --- |
| A-1 Crédito fiscal (01 y 31) | 5 / 119,050 | — | Incluye el E31 del POS, que nunca se transmitió, y excluye el rechazado. Ver QA-14 |
| A-2 Consumo (02 y 32) | 2 / 2,000 | 2 / 2,000 | ✅ |
| A-3 Notas de débito | 1 / 1,500 | 1 / 1,500 | ✅ |
| A-4 Notas de crédito | **2 / 47,500** | 1 / 45,000 | Resta 2,500 de la NC emitida contra el e-CF **rechazado**, que no está en la casilla 1. Baja la base gravada y el ITBIS en 450 (QA-03) |
| A-6 Regímenes especiales (44) | 2 / 90,000 | — | Incluye el E44 #1, que cobró ITBIS 8,100 y nunca se transmitió; aquí cuenta como venta exenta (QA-05) |
| A-7 Gubernamentales (45) | 1 / 25,000 | — | Documento en error, nunca transmitido |
| A-8 Exportaciones (46) | **3 / 6,000** | 3 / RD$381,000 | **Montos en USD sin convertir** (QA-02) |
| IT-1 c1 Total de operaciones | 196,050 | — | Arrastra los errores anteriores |
| IT-1 c2 Exportaciones | 6,000 | RD$381,000 | QA-02 |
| IT-1 c11 Gravadas al 18 % | 96,500 | — | Ya restada la NC sobre el rechazado |
| IT-1 c21 ITBIS cobrado | 17,434 | — | — |
| IT-1 c25 ITBIS deducible | 13,140 (540 + 12,600) | 13,140 | ✅ Cuadra con el 606 |
| IT-1 c26 Impuesto a pagar | 4,294 | — | — |
| Sección A: ITBIS retenido a personas físicas | 50,000 / 9,000 | 50,000 / 9,000 | ✅ |
| Total general (c68) | 13,294 | — | — |

- El aviso del borrador dice: «El ITBIS facturado en los comprobantes del período suma 25939.00 y la casilla 21 (tasa × base) da 17434.00. La diferencia viene del redondeo por línea o del ITBIS sobre el Impuesto Selectivo al Consumo».
- La diferencia de RD$8,505 no viene de ninguna de esas dos cosas. Es el ITBIS de 8,100 cobrado en el E44 #1 más 405 dólares de ITBIS del E46 #1 sumados como si fueran pesos. El aviso manda a buscar en el lugar equivocado (QA-14).
- Lo positivo: la estructura sigue el formulario de 2020 con el Anexo A, separa el ITBIS deducible entre bienes y servicios, aplica la proporcionalidad del Reglamento 50-13 y explica qué casillas hay que digitar a mano.

**IR-17 — Otras retenciones, versión de julio de 2026**

- **Casilla 2, honorarios.** 50,000 × 15 % = 7,500, igual a lo retenido. La tasa sigue la Ley 30-26. ✅
- **Casilla 23, art. 305-2 (software, publicidad en línea y almacenamiento pagados al exterior).** Dice 100.00 de base y 15.00 de impuesto, en dólares. En libros es RD$6,350 y RD$952.50.
- **Total a pagar.** 7,515, cuando debería ser 8,452.50: **se declararían RD$937.50 menos de ISR retenido** (QA-02).
- Un agente de retención que paga menos de lo que retuvo se expone a las sanciones por retención no ingresada (Código Tributario).

**IR-2 — Personas jurídicas, ejercicio 2026**

- **Cálculo.** Sale de los libros en pesos: ingresos 581,050, beneficio 169,360 e ISR al 27 %, 45,727.20. ✅
- **Avisos.** Son correctos y vigentes: la tasa del 30 % si los ingresos llegan a RD$1,000 millones en 2026-2028, la compensación de pérdidas y los recargos de la Ley 30-26.
- **Inconsistencia con el IT-1.** Los libros incluyen la factura rechazada, las exportaciones convertidas a pesos y los documentos en error. El IT-1 excluye la rechazada y deja las exportaciones en dólares. Un fiscalizador que cruce ingresos del IR-2 contra el IT-1 encontrará diferencias que la aplicación no explica.

**Anticipo de ISR**

- **Sin datos.** El error nombra la clave interna «ingresosBrutosAnterior» en lugar de la etiqueta del campo (QA-23).
- **Con datos.** Ingresos brutos del año anterior 2,500,000, impuesto liquidado 60,000, pequeña empresa, cierre en diciembre y no agropecuaria.
  - Tasa efectiva de 2.4 %, mayor que 1.5 %, así que el anticipo es 60,000 / 12 = **5,000 mensuales**.
  - Es correcto para 2026 con el régimen anterior a la Ley 30-26. ✅

**IR-1 — Personas físicas**

Se niega porque el RNC de la empresa no es una cédula. Es correcto: el IR-1 es para personas físicas. ✅

**IR-3, SUIR y Novedades TSS**

- Las tres responden 403 al administrador, que tiene el permiso «\*»: «La declaración «IR-3» lleva datos que tu usuario no tiene permiso de ver (payroll:view)».
- En el SUIR el nombre sale en minúsculas, ««suir»».
- El servicio compara el permiso exacto y no reconoce el comodín (`returns.service.ts:113-118`). Por eso **no se pudieron probar** estas declaraciones (QA-12).

**IR-18 e IR-13.** Ver 8.1.

*Evidencia: figuras 44 a 52.*

![Borrador IT-1 con casillas resaltadas](evidencias/capturas/82-it1-archivo.png)

Figura 44. Borrador IT-1 descargado: exportaciones de 6,000.00 en USD y notas de crédito por 47,500.00 (entre ellas la NC sobre el e-CF rechazado). Además, un aviso atribuye al redondeo la diferencia entre el ITBIS facturado (25,939.00) y la casilla 21 (17,434.00).

![Borrador IR-17 con casillas resaltadas](evidencias/capturas/83-ir17-archivo.png)

Figura 45. Borrador IR-17 descargado: casilla 2 (honorarios) con 50,000.00 y 7,500.00 retenidos; casilla 23 (art. 305-2, Ley 30-26) con 100.00 / 15.00 en USD sin convertir.

![Borrador IR-2 con ingresos e impuesto](evidencias/capturas/85-ir2-archivo.png)

Figura 46. Borrador IR-2 descargado: ingresos de 581,050.00, beneficio de 169,360.00 e impuesto liquidado de 45,727.20 (27 %), tomados de los libros en RD$; incluyen la factura rechazada y la NC sobre ella.

![Error del anticipo que nombra un campo interno](evidencias/capturas/70-anticipo-sin-datos.png)

Figura 47. Anticipo del ISR sin datos: el error muestra la clave interna «ingresosBrutosAnterior».

![Formulario del anticipo con los datos del IR-2 anterior](evidencias/capturas/70-anticipo-con-datos.png)

Figura 48. Anticipo con los datos del IR-2 anterior (ingresos brutos 2,500,000, impuesto 60,000, pequeña empresa, cierre en diciembre): el borrador calcula 5,000 por mes.

![Error del IR-1 para una sociedad](evidencias/capturas/70-ir1.png)

Figura 49. IR-1 rechazado para una sociedad: «El IR-1 es la declaración de una persona física: su RNC es su cédula de 11 dígitos, y 130456781 no lo es. Una sociedad presenta el IR-2.»

![Error de permiso al generar el IR-3](evidencias/capturas/79-ir3-403.png)

Figura 50. IR-3: «La declaración «IR-3» lleva datos que tu usuario no tiene permiso de ver (payroll:view).»

![Error de permiso al comprobar el SUIR](evidencias/capturas/69-SUIR-comprobar.png)

Figura 51. SUIR: el mismo error, que nombra la declaración con la clave interna «suir» (payroll:view).

![Error de permiso al generar Novedades TSS](evidencias/capturas/70-tss.png)

Figura 52. Novedades TSS: el mismo error, con la clave interna «novedades» (payroll:view).

## 9. Auditoría contable: asientos de las operaciones de prueba

Revisé en la base los asientos que generó cada operación hecha desde la interfaz.

| Operación | Asiento generado | Resultado |
| --- | --- | --- |
| Factura E31 #1, 115,050 | Débito 1130 Cuentas por cobrar 115,050. Crédito 4100 Ventas 90,000, 4200 Servicios 7,500 y 2130 ITBIS por pagar 17,550 | ✅ Cuadrado; separa bienes de servicios |
| Factura E46 #1 en USD (2,655 a 63.50) | Débito 1130 168,592.50. Crédito 4100 142,875.00 y 2130 25,717.50. Guarda también la divisa | ✅ Conversión correcta |
| Compra de honorarios B0100000045 | Débito 5600 Honorarios 50,000 y 1150 ITBIS por cobrar 9,000. Crédito 2110 Cuentas por pagar 42,500 y 2135 Retenciones por pagar 16,500 | ✅ |
| Pago al exterior B1700000001 (USD 100) | Débito 5900 Otros gastos 6,350. Crédito 2110 5,397.50 y 2135 952.50 | ✅ |
| Anulación de la compra P3 | Asiento de reversión con motivo | ✅ |
| Factura E31 #4, rechazada por la autoridad | Sigue en libros: cuenta por cobrar de 11,800, ingreso de 10,000 e ITBIS de 1,800. La cabecera dice «POR COBRAR» | ⚠️ QA-20 |
| NC E34 #2 contra la factura rechazada | Débito 4200 2,500 y 2130 450. Crédito 1130 2,950 | ⚠️ QA-03 |

**Conclusión contable.**

- Los asientos son correctos, cuadrados, en pesos y con la divisa registrada. La contabilidad convierte bien; el error de moneda está solo en los generadores de formatos y declaraciones (QA-02).
- El punto débil es el e-CF rechazado. No es un comprobante válido, pero sigue como cuenta por cobrar e ingreso, y el sistema permite «corregirlo» con una nota de crédito en vez de reemitirlo o anularlo.

*Evidencia: figuras 53 y 54.*

![Factura de proveedor abierta con saldo pendiente de 42,500](evidencias/capturas/65b-ap-p2-contabilizada.png)

Figura 53. P2 enviada a aprobación («La factura se envió a aprobación.»): queda ABIERTA con saldo de 42,500.00, el total menos las retenciones.

![Asientos contables generados por la aplicación](evidencias/capturas/89-asientos.png)

Figura 54. Asientos de la prueba, leídos de la base (salida de texto). La venta en USD está a la tasa 63.50 y el e-CF rechazado sigue en libros, con su NC. La compra a la persona física carga 16,500.00 a retenciones por pagar.

## 10. Auditoría de facturación electrónica (Ley 32-23)

Todo el intercambio fue con el **simulador local**. El simulador valida el XSD oficial de cada tipo y la firma XMLDSig. Aceptar en el simulador demuestra que el documento está bien formado y firmado. No demuestra que la DGII real lo acepte, ni sus validaciones de negocio, como el RNC activo o el rango autorizado.

### 10.1 Emisión por tipo de e-CF

| Tipo | Nombre oficial | Probado desde la interfaz | Resultado |
| --- | --- | --- | --- |
| 31 | Factura de Crédito Fiscal Electrónica | Cinco desde la web y una desde el POS | ✅ web: #1, #2, #5 y #6 aceptados; #4 rechazado a propósito. ❌ POS: #3 nunca transmitido (QA-06) |
| 32 | Factura de Consumo Electrónica | Una desde la web y una desde el POS, menores de RD$250,000 | ✅ Las dos como RFCE. No se probó una de RD$250,000 o más |
| 33 | Nota de Débito Electrónica | Una contra el E31 #1 | ✅ |
| 34 | Nota de Crédito Electrónica | Una contra el E31 #1 y otra contra el E31 #4 rechazado | ✅ la primera; ⚠️ la segunda no debería existir (QA-03) |
| 41 | Comprobante Electrónico de Compras | No hay forma de emitirlo | ⛔ QA-01 |
| 43 | Comprobante Electrónico para Gastos Menores | No hay forma de emitirlo; se probó la anulación de su rango por API | ⛔ QA-01 |
| 44 | Comprobante Electrónico para Regímenes Especiales | Con ITBIS y exento | ❌ con ITBIS: error después de numerar. ✅ exento: aceptado |
| 45 | Comprobante Electrónico Gubernamental | Con retención | ❌ Error después de numerar (QA-05). No se probó sin retención |
| 46 | Comprobante Electrónico para Exportaciones | Tres intentos en USD | ❌ Los tres en error (QA-04, QA-05) |
| 47 | Comprobante Electrónico para Pagos al Exterior | No hay forma de emitirlo | ⛔ QA-01 |

El tipo de comprobante se elige solo según el comprador: E31 si tiene RNC o cédula, E32 si es consumidor final. Para E44, E45 y E46, el tipo depende de cómo está clasificado el cliente.

### 10.2 Ciclo de vida: firma, envío, TrackID y estados

| Etapa | Esperado (Informe Técnico e-CF) | Observado | Resultado |
| --- | --- | --- | --- |
| Firma y XML | XML conforme al XSD, firmado con el certificado del emisor | «Descargar XML firmado» funciona. El simulador validó el XSD y la firma de cada aceptado | ✅ |
| Autenticación | Semilla, firma de la semilla y token | Completa; el token se reutiliza mientras vale | ✅ |
| Envío y TrackID | TrackID visible | Se muestra como «Identificador de la autoridad», junto con la «Clave del documento» (código de seguridad) y el enlace «Abrir la consulta del timbre» | ✅ |
| En proceso | Consultar sin reenviar | «Enviado, esperando respuesta. La autoridad lo recibió; se consulta su veredicto periódicamente. No se reenvía para no duplicarlo» | ✅ |
| Aceptado | Validez fiscal | «Aceptado. El documento tiene validez fiscal» | ✅ |
| Rechazado | Corregir y reemitir | Ver la tabla siguiente | ⚠️ QA-03, QA-20 |
| Error antes de enviar | No numerar lo que no se puede enviar, o permitir corregirlo o anularlo | Seis e-NCF consumidos y atascados | ❌ QA-05 |

**E31 rechazado.** El rechazo del E310000000004 se forzó en el simulador con el código 613: el RNC del comprador no está activo.

| Qué muestra la pantalla | Valoración |
| --- | --- |
| «Rechazado», «La autoridad no consumió el número» y los botones «Reemitir corregido» y «Anular por rechazo» | Correcto |
| Al mismo tiempo aconseja emitir una nota de crédito | Contradice lo anterior |
| La cabecera sigue diciendo «POR COBRAR» | Engañoso |

La aplicación dejó emitir la nota de crédito E340000000002 contra el rechazado. Esa nota bloquea después la reemisión y entra en el IT-1 (QA-03).

**Documentos en error.** E44 #1, E45 #1 y E46 #1, #2 y #3 quedaron en error en la validación previa al envío, después de numerados.

- La pantalla repite el mismo mensaje una vez por intento, bajo «Mensajes de DGII», aunque el error es de la propia aplicación: eran cinco en la primera revisión y siete al final de la prueba (figuras 62 y 77).
- Dice «Se reintenta automáticamente», y lo hace, pero cada reintento falla igual porque los datos del documento no cambian. Según el código, lo intenta hasta 12 veces, con esperas de hasta 6 horas, y después lo marca para revisión.
- Ofrece «Reenviar a DGII», que vuelve a fallar.
- «Anular» solo ofrece «Emitir nota de crédito total», con el texto «Ante DGII, un documento fiscal emitido no se anula». Eso es falso para un e-CF que la DGII nunca recibió: lo que corresponde es la anulación de la secuencia (ANECF).
- Por API, el ANECF se niega porque el rango a anular debe empezar en el siguiente número no usado (`range_stretch_already_issued`).

No hay salida: el número queda perdido y sin justificar ante la DGII (QA-05).

*Evidencia: figuras 55 a 66.*

![Factura de venta recién emitida con el aviso de éxito](evidencias/capturas/30b-e31-emitida.png)

Figura 55. E31 emitido: «Factura E310000000001 emitida.» (FAC-00000001, Comercial Alfa SRL).

![Factura de consumo emitida en estado Pendiente de envío](evidencias/capturas/33b-e32-cf-emitida.png)

Figura 56. E32 a consumidor final: «Factura E320000000001 emitida.», total RD$1,016.00, estado «Pendiente de envío».

![Factura de régimen especial emitida con ITBIS en la línea](evidencias/capturas/40a-e44-resultado.png)

Figura 57. E44 a Zona Franca Beta SRL emitido («Factura E440000000001 emitida.») con ITBIS de 8,100.00 en la línea.

![Factura de régimen especial sin impuesto esperando respuesta](evidencias/capturas/45b-e44-exento.png)

Figura 58. E440000000002 sin ITBIS (impuesto 0.00, total RD$45,000.00): «Enviado, esperando respuesta».

![Panel del e-CF gubernamental con Error al preparar el envío](evidencias/capturas/41b-e45-estado.png)

Figura 59. E450000000001 a Ministerio de Pruebas: «Error al preparar el envío», «Se reintenta automáticamente…» y, bajo «Mensajes de DGII», un mensaje de la validación propia: «Retencion: el e-CF tipo 45 no admite retenciones».

![Panel del e-CF de exportación con Error al preparar el envío](evidencias/capturas/44b-e46-resultado.png)

Figura 60. E460000000001 por US$2,655.00 con ITBIS de 405.00: «Error al preparar el envío… Se reintenta automáticamente» y, bajo «Mensajes de DGII», «IndicadorFacturacion: la línea 1 lleva ITBIS, y el e-CF tipo 46 es exento o de tasa cero por definición».

![Factura de exportación a un comprador extranjero sin identificación](evidencias/capturas/47-e46-extranjero-sin-doc.png)

Figura 61. E460000000003 a Global Trade GmbH, emitido sin la identificación fiscal del comprador extranjero.

![Panel del e-CF de exportación con el mismo mensaje repetido](evidencias/capturas/r62-e46-mensajes-panel.png)

Figura 62. El mismo E460000000003, reabierto el 19-dic-2026: sigue en «Error al preparar el envío» y el mensaje «IdentificadorExtranjero…» aparece siete veces, porque se acumula en cada reintento.

![Diálogo Anular el comprobante con la única opción de nota de crédito](evidencias/capturas/74b-anular-dialogo.png)

Figura 63. «Anular» en un e-CF que nunca llegó a la DGII: el diálogo solo ofrece «Emitir nota de crédito total» («Ante DGII, un documento fiscal emitido no se anula: se revierte con una nota de crédito.»).

![Panel del e-CF enviado esperando respuesta](evidencias/capturas/57-5-estado.png)

Figura 64. E310000000005 (FAC-00000011): «Enviado, esperando respuesta… No se reenvía para no duplicarlo». El simulador DGII local lo mantiene «En Proceso».

![Panel del e-CF rechazado con los mensajes de la autoridad](evidencias/capturas/r65-e31-rechazado-panel.png)

Figura 65. E310000000004 (FAC-00000010) «Rechazado» por el simulador DGII local (rechazo forzado, código 613). La pantalla sugiere emitir una nota de crédito o un documento nuevo, y conserva el mensaje viejo «La autoridad fiscal rechazó la sesión de autenticación…».

![Nota de crédito emitida sobre un e-CF rechazado](evidencias/capturas/71d-nc-rechazado-resultado.png)

Figura 66. La app emite la nota de crédito E340000000002 sobre ese e-CF rechazado («Nota de crédito E340000000002 emitida.»).

### 10.3 Representación impresa

- **Contenido del PDF del E31.** Lleva:
  - Razón social y RNC del emisor y del comprador.
  - e-NCF y «Válido hasta» (vencimiento de la secuencia).
  - Fecha de emisión y fecha y hora de firma.
  - Detalle con ITBIS por línea y totales.
  - QR de verificación y código de seguridad de 6 caracteres.
  - La nota «Representación impresa de un comprobante fiscal electrónico…». ✅
- **Título.** Dice «FACTURA ELECTRÓNICA» para un e-CF 31, cuyo nombre oficial es «Factura de Crédito Fiscal Electrónica». El comprador no ve en el papel que tiene un comprobante válido para crédito fiscal (QA-21).
- **PDF en contingencia.** Lleva la leyenda oficial exacta: «e-CF emitido en modalidad de Contingencia, el cual podrá ser consultado para su validez fiscal, a partir de las setenta y dos (72) horas». ✅

### 10.4 Notas de crédito y de débito

- **Nota de crédito E34 #1.** Contra el E31 #1 por 45,000 + 8,100. Referencia el e-NCF modificado y el motivo, y se aceptó. El saldo de la factura original baja. ✅
- **Nota de débito E33 #1.** Por 1,500 + 270, aceptada. ✅
- **Nota de crédito contra un e-CF rechazado.** La aplicación la permite (QA-03).
- **No probado.** La nota de crédito emitida más de 30 días después de la factura, que va en la casilla 9 del Anexo A.

### 10.5 Punto de venta y RFCE

- **Consumo de menos de RD$250,000.** Se envía como resumen RFCE al servicio de facturas de consumo. ✅
- **E31 desde el POS.** No se transmite (QA-06).
- **Modo sin conexión.** No se probó. En el código depende de un rango B02 de papel, lo que solo es válido como contingencia (primer informe).

### 10.6 Contingencia

| Paso | Observado | Resultado |
| --- | --- | --- |
| Caída de la autoridad: el simulador devuelve 503 | Con la nueva factura E310000000006 por 5,900, el estado es «En contingencia. La autoridad no respondía; el documento es válido y se enviará…» | ✅ |
| Representación impresa | Leyenda oficial de contingencia | ✅ |
| Configuración › Autoridad fiscal durante la caída | No muestra que haya contingencia ni cuántos documentos esperan, aunque dice mostrar «el estado del intercambio con la autoridad y los documentos que requieren tu revisión» | ⚠️ QA-18 |
| Recuperación | La caída terminó a las 07:13 UTC. Reenvío a las 07:25 y aceptación a las 07:30, dentro de las 72 horas. La repetición con E310000000007 dio lo mismo: contingencia a las 12:07, reenvío a las 12:20 y aceptación a las 12:25 (figura 70) | ✅ |
| Después de aceptado | Sigue a la vista «No se pudo contactar a la autoridad fiscal…» | ⚠️ QA-25 |
| Token rechazado (401), sin caída | La nota de crédito E340000000002 quedó «En contingencia»; después se aceptó | ⚠️ QA-19 |
| Contingencia declarada por el usuario y reemplazo de comprobantes de papel (Decreto 587-24, arts. 40-43) | No hay pantalla para hacerlo | ⛔ Primer informe |

### 10.7 Comprobantes recibidos y aprobación comercial

- **Acuse de recibo (ARECF).** Correcto y firmado. El receptor rechaza firma alterada, duplicado, RNC inexistente, archivos que no son XML y XXE (sección 5.8).
- **URL del receptor.** La que se manda a registrar en la DGII está mal (QA-07).
- **Aprobación comercial.** El Informe Técnico e-CF §4.4 prevé que el receptor envíe la aprobación o el rechazo comercial (ACECF) a la DGII. No hay pantalla para hacerlo (QA-16).

### 10.8 Anulación de secuencias (ANECF)

- **Por API.** `POST /einvoicing/sequences/void` con E43 del 1 al 10 se aceptó: XSD válido y firma válida.
- **Por la interfaz.** No hay pantalla para hacerlo (QA-15).
- **Regla de la anulación.** El rango debe empezar en el siguiente número no usado. Por eso no sirve para los e-NCF que quedaron en error (QA-05).

*Evidencia: figuras 67 a 74.*

![Primera página del PDF del E31](evidencias/capturas/87-pdf-e31-1.png)

Figura 67. PDF del E310000000001: el título dice «FACTURA ELECTRÓNICA» en lugar del nombre del tipo de e-CF.

![Nota de crédito emitida sobre una factura aceptada](evidencias/capturas/37b-nc-emitida.png)

Figura 68. Nota de crédito E340000000001 emitida sobre FAC-00000001 (E310000000001, «Aceptado»).

![Nota de débito emitida sobre una factura aceptada](evidencias/capturas/39b-nd-emitida.png)

Figura 69. Nota de débito E330000000001 emitida sobre FAC-00000001.

![Panel del e-CF en contingencia](evidencias/capturas/r70-e31-contingencia-panel.png)

Figura 70. Repetición de la caída simulada (19-dic-2026): E310000000007 (FAC-00000013) queda «En contingencia» con «La autoridad no respondía; el documento es válido y se enviará en cuanto esté disponible.» Es el mismo estado que tuvo el E310000000006 en la primera prueba.

![Primera página del PDF en contingencia](evidencias/capturas/86-pdf-contingencia.png)

Figura 71. PDF del E310000000006 con la leyenda «e-CF emitido en modalidad de Contingencia…».

![Tarjeta Autoridad fiscal durante la caída del simulador](evidencias/capturas/r72-autoridad-fiscal-caida.png)

Figura 72. Tarjeta «Autoridad fiscal» durante la caída simulada: dice mostrar «el estado del intercambio con la autoridad», pero no avisa de la caída ni de los documentos en contingencia.

![Panel del e-CF aceptado que conserva un mensaje de error viejo](evidencias/capturas/r73-e31-contingencia-aceptado-panel.png)

Figura 73. E310000000006 ya «Aceptado» («El documento tiene validez fiscal.»), pero sigue mostrando el mensaje viejo «No se pudo contactar a la autoridad fiscal. El documento queda pendiente y se reintenta automáticamente.»

![Panel de la nota de crédito aceptada que conserva un mensaje viejo](evidencias/capturas/r74-nc2-aceptada-panel.png)

Figura 74. NC E340000000002 «Aceptado» tras el 401 del simulador DGII local, con el mensaje viejo «La autoridad fiscal rechazó la sesión de autenticación. Se renueva y el documento se reintenta automáticamente.» En la base, la nota pasó de pendiente a contingencia a las 07:11:25 UTC, en el envío que recibió ese 401; se reenvió a las 07:25 y se aceptó a las 07:30.

## 11. Evaluación como emisor electrónico

La pregunta es si una empresa dominicana puede usar Virtex hoy para cumplir sus obligaciones de emisor electrónico.

| # | Obligación del emisor | Evidencia QA | Estado |
| --- | --- | --- | --- |
| 1 | Firmar con un certificado digital a nombre de su RNC | Carga y validación correctas: clave, RNC y vencimiento. Probado con un certificado autofirmado | ✅ |
| 2 | Emitir los e-CF de su operación | 31, 32, 33, 34 y 44 exento funcionan. 45 con retención y 46 fallan. No existen 41, 43 ni 47 | ❌ QA-01, QA-04, QA-05 |
| 3 | Enviar a la DGII, obtener TrackID y consultar el resultado | Completo contra el simulador | ✅ simulador |
| 4 | Resumen RFCE del consumo menor de RD$250,000 | Web y POS | ✅ |
| 5 | Entregar el e-CF al comprador electrónico | La aplicación consulta el directorio. La entrega al receptor del comprador no se pudo ejercitar porque el directorio del simulador no tenía direcciones | No verificado |
| 6 | Recibir e-CF y responder con acuse firmado (ARECF) | Correcto, pero la URL que se registra ante la DGII está mal | ❌ QA-07 |
| 7 | Aprobación o rechazo comercial (ACECF) | Sin pantalla | ⛔ QA-16 |
| 8 | Anular las secuencias que no usará (ANECF) | Solo por API, e imposible para los números que quedaron en error | ⚠️ QA-05, QA-15 |
| 9 | Contingencia | La automática funciona; la declarada por el usuario no existe | ⚠️ |
| 10 | Representación impresa | Completa, con un título inexacto | ⚠️ QA-21 |
| 11 | Formatos 606 al 609 y declaraciones coherentes con lo emitido | Divisas sin convertir; nota de crédito sobre un rechazado | ❌ QA-02, QA-03 |
| 12 | Conservar los e-CF durante el plazo legal | No observable desde la interfaz | No verificable |
| 13 | Pasar la certificación de la DGII | Se seleccionan los ambientes TesteCF, CerteCF y producción. No se corrió el set de pruebas oficial | No verificado |

**Dictamen como emisor.**

- **Apto para empezar la certificación ante la DGII** con E31, E32, E33, E34 y E44 exento, una vez corregida la URL del receptor (QA-07).
- **No apto para operar en producción** como emisor de una empresa típica hasta corregir QA-01 a QA-06. Una empresa típica compra a informales, paga servicios digitales al exterior, vende con el POS y a veces exporta.

## 12. Evaluación como proveedor de servicios de facturación electrónica

Un proveedor de servicios de facturación electrónica emite y transmite e-CF por cuenta de terceros. Lo regula el Reglamento de la Ley 32-23 (Decreto 587-24), y necesita autorización de la DGII además de capacidad técnica.

**Lo que vio QA.**

- **Base multiempresa.** La configuración tiene «Mis empresas», y cada empresa guarda su propio certificado, ambiente, rangos y receptor con su RNC en la URL. Es la base técnica para atender a varios emisores. No se probó con una segunda empresa.
- **Faltan las funciones propias de un proveedor:**
  - una consola para operar las empresas clientes;
  - indicadores de disponibilidad o un acuerdo de servicio;
  - el estado de la cola de envíos por cliente;
  - una mesa de ayuda;
  - la conservación garantizada y los reportes a la DGII como proveedor.
- **Robustez del servicio.** Los defectos de QA-05 a QA-07 y QA-18 se multiplicarían por el número de clientes: e-NCF atascados, fallos silenciosos en el POS y una URL de receptor errada para todos.

**Dictamen como proveedor.**

- **No verificable por QA** como servicio y **no apto** hoy.
- La nota de referencia es la del primer informe (4/10).
- Recomendación: abordarlo solo después de operar con solvencia como emisor y de obtener la autorización.

## 13. Matriz de cumplimiento normativo

Leyenda:

- **Cumple**: se comprobó usando la aplicación.
- **Parcial**: cumple con defectos.
- **No cumple**: lo contradice la evidencia.
- **No verificable**: QA no pudo comprobarlo.

| # | Norma | Requisito | Estado QA | Hallazgo |
| --- | --- | --- | --- | --- |
| N-01 | Ley 32-23, art. 37; Avisos DGII 14-25 y 06-26 | Todos los contribuyentes emiten e-CF; los pequeños y micro desde el 15-nov-2026 | Parcial: no emite 41, 43 ni 47; el 46 falla | QA-01, QA-04 |
| N-02 | Informe Técnico e-CF v1.0 y XSD por tipo | XML válido, firma XMLDSig, semilla y token, recepción, consulta | Cumple, en el simulador | — |
| N-03 | Informe Técnico e-CF | Resumen RFCE del consumo menor de RD$250,000 | Cumple, en el simulador | — |
| N-04 | Informe Técnico e-CF | Recepción y ARECF firmado | Parcial: URL errada | QA-07 |
| N-05 | Informe Técnico e-CF §4.4 | Aprobación comercial (ACECF) | No cumple | QA-16 |
| N-06 | Informe Técnico e-CF (ANECF) | Anulación de secuencias no utilizadas | Parcial: solo por API e imposible tras un error | QA-05, QA-15 |
| N-07 | Decreto 587-24, arts. 40-43 | Contingencia, plazo de 72 horas y leyenda | Parcial: cumple la automática; falta la manual | QA-18, QA-19 |
| N-08 | Representación impresa del e-CF | Nombre del tipo, QR y código de seguridad | Parcial | QA-21 |
| N-09 | NG 07-2018 y 05-2019, formato 606 | Estructura, campos y fechas | Cumple en pesos; no cumple en divisas | QA-02 |
| N-10 | NG 07-2018, formato 607 | Ventas del período | No se pudo generar | QA-13 |
| N-11 | NG 01-20 y Ley 32-23 (dispensa del emisor electrónico) | No presentar 607 ni 608 si todo es e-CF | Parcial: el 608 sí; el 607 no; mensaje inexacto | QA-13 |
| N-12 | NG 07-2018, formato 609 | Pagos al exterior, en RD$, con el documento que sustenta el pago | No cumple | QA-02, QA-23 |
| N-13 | Formato 623 | Retenciones del Estado | Cumple | — |
| N-14 | Código Tributario, ITBIS; Reglamento 293-11; Reglamento 50-13 | IT-1 y Anexo A coherentes con lo emitido | No cumple | QA-02, QA-03, QA-14 |
| N-15 | Ley 30-26, IR-17 2026 | Tasas de retención: 15 % honorarios, 15 % art. 305-2 | Cumple en tasas; no cumple en divisas | QA-02 |
| N-16 | Código Tributario, art. 297, y Ley 30-26 (IR-2) | ISR del 27 % y avisos vigentes | Cumple | — |
| N-17 | Código Tributario, art. 314 | Anticipos | Cumple | QA-23 (bajo) |
| N-18 | Decreto 293-11 | Retención del 100 % del ITBIS a personas físicas | Cumple, pero la interfaz no la sugiere | QA-10 |
| N-19 | NG 02-05 y NG 02-2026 | Retención del 30 % del ITBIS; exención si el proveedor emite e-CF desde el 16-sep-2026 | Cumple | — |
| N-20 | Código Tributario, art. 293; Decreto 139-98, arts. 108-109; Consulta DGII 23-2023 | Operaciones en divisas a la tasa de la operación | Cumple en libros; no cumple en formatos y declaraciones | QA-02 |
| N-21 | Ley 87-01 (TSS) y retenciones de asalariados (IR-3) | SUIR, Novedades TSS e IR-3 | No verificable: 403 al administrador | QA-12 |
| N-22 | Consulta DGII de septiembre de 2025 | IR-18 lo presenta el asalariado | No aplica | — |
| N-23 | IR-13 | Declaración anual del agente de retención | No verificable | — |

## 14. Matriz de hallazgos QA

Hay 26 hallazgos: 1 crítico, 6 altos, 13 medios y 6 bajos. Las figuras están en las secciones 5 a 10, y las de los hallazgos sin pantalla propia al final de esta sección.

### 14.1 Críticos y altos

| ID | Sev. | Hallazgo | Pasos para reproducir | Esperado | Obtenido | Norma | Figuras |
| --- | --- | --- | --- | --- | --- | --- | --- |
| QA-01 | **CRÍTICO** | No se pueden emitir E41 (compras), E43 (gastos menores) ni E47 (pagos al exterior) | Compras › Nueva factura de proveedor: (a) proveedor informal con cédula, bienes 2,500, sin NCF, Guardar y Enviar a aprobación; (b) proveedor extranjero con su número de factura en el campo NCF | La aplicación emite el e-CF del comprador: 41, 43 o 47 | (a) bloqueada: «{{authority}} numera el comprobante del proveedor…»; (b) rechazada por formato; solo pasa con un B17 de papel digitado a mano. No hay opción para emitir esos tipos | Ley 32-23, art. 37; Avisos 14-25 y 06-26; Decreto 587-24 | 23, 24, 25 |
| QA-02 | ALTO | Montos en divisa sin convertir en 606, 609, IT-1 e IR-17 | Registrar un pago al exterior de USD 100 a 63.50 y facturas E46 en USD; generar 606, 609, IT-1 e IR-17 | RD$6,350 (606 y 609), RD$952.50 de ISR (609 e IR-17), RD$381,000 de exportaciones (IT-1) | 100.00, 15.00 y 6,000: dólares escritos como pesos. El IR-17 liquida 7,515 en vez de 8,452.50 (RD$937.50 de ISR retenido sin declarar) | CT art. 293; Decreto 139-98, arts. 108-109; Consulta DGII 23-2023 | 37, 41, 44, 45 |
| QA-03 | ALTO | Nota de crédito permitida sobre un e-CF rechazado, que reduce el ITBIS del IT-1 | Forzar el rechazo del E310000000004; en su detalle, «Nota de crédito» por 2,500 + 450 | Impedir la nota: el comprobante no tiene validez. Ofrecer reemitir o anular | E340000000002 emitida y aceptada. Bloquea la reemisión. El IT-1 la resta en la casilla 4 aunque excluye la factura rechazada: base 2,500 y ITBIS 450 de menos | Informe Técnico e-CF (la nota modifica un e-CF válido); IT-1 | 65, 66, 44 |
| QA-04 | ALTO | No se puede emitir un E46 a un comprador extranjero | Cliente extranjero (Acme Imports LLC con X1234567; Global Trade GmbH sin identificador), factura en USD, Emitir | e-CF 46 con `IdentificadorExtranjero` | Con identificador: viaja como `RNCComprador` «1234567» y falla el XSD. Sin identificador: «un comprobante de exportación requiere identificar al comprador extranjero». El 607 queda bloqueado | Formato e-CF v1.0; XSD e-CF 46 | 77, 61, 62, 38 |
| QA-05 | ALTO | Se numeran e-CF que la validación rechaza después, y quedan sin salida | Emitir un E44 con ITBIS a una zona franca, un E45 con retención y un E46 con ITBIS | Validar antes de numerar, o dejar corregir, reemitir o anular por ANECF | Seis e-NCF en error permanente. «Anular» solo ofrece nota de crédito total; el ANECF se rechaza por la regla del siguiente número; la pantalla dice «Se reintenta automáticamente», pero cada reintento falla igual | Informe Técnico e-CF (ANECF); Decreto 587-24 | 57, 59, 60, 62, 63 |
| QA-06 | ALTO | El E31 del POS nunca se transmite y el fallo no se ve | POS: venta al RNC 101010632 por 2,950, Cobrar | E31 firmado y aceptado, o una alerta visible | E310000000003 en error en cada intento (siete al final de la prueba): «FechaVencimientoSecuencia: la autorización del rango no tiene fecha de vencimiento…», aunque el rango la tiene. El ticket figura «Cobrada» y ninguna pantalla lo señala | Ley 32-23 (envío a la DGII como requisito de validez) | 29 |
| QA-07 | ALTO | Las URL del receptor tienen el prefijo duplicado | Configuración › Autoridad fiscal › Servicios de receptor: copiar la URL y enviarle un e-CF | `…/api/v1/einvoicing/do/receptor/130456781/fe/recepcion/api/ecf` | `…/api/v1/api/v1/…` responde 404; con la URL correcta, 200 y ARECF | Informe Técnico e-CF (servicios del receptor registrados ante la DGII) | 11, 34 |

### 14.2 Medios y bajos

| ID | Sev. | Hallazgo | Obtenido | Esperado | Figuras |
| --- | --- | --- | --- | --- | --- |
| QA-10 | MEDIO | Las retenciones obligatorias no se sugieren | Honorarios de persona física: «Impuesto retenido» y «Retención de renta» quedan en 0. La API rechaza con «Si la excepción es correcta, indica el motivo en «withholdingOverrideReason»», un campo que no existe en la pantalla | Precargar lo que el servidor ya calcula y ofrecer el campo del motivo | 18, 20 |
| QA-11 | MEDIO | El ITBIS de las compras se digita a mano | El desglose fiscal viene plegado y las líneas no llevan tasa | Tasa por línea y cálculo automático, con ajuste manual | 17 |
| QA-12 | MEDIO | El permiso «\*» del administrador no vale para la nómina | IR-3, SUIR y Novedades TSS responden 403 `payroll:view` | Reconocer el comodín (`returns.service.ts:113-118`) | 50, 51, 52 |
| QA-13 | MEDIO | El 607 se bloquea y la dispensa no aparece | El 607 da 422 por el E46 #3, que no se puede corregir. La dispensa del emisor electrónico no se muestra. El 608 dice «la DGII ya los recibió» con seis e-CF sin transmitir | Evaluar la dispensa antes de validar líneas y no afirmar la recepción si hay e-CF sin aceptar | 38, 39 |
| QA-14 | MEDIO | El IT-1 engloba documentos no aceptados y explica mal su diferencia | Cuenta e-CF en error como operaciones. Atribuye la diferencia de RD$8,505 al redondeo o al ISC | Separar lo aceptado de lo pendiente y explicar la diferencia real | 44 |
| QA-15 | MEDIO | No hay pantalla para la anulación de secuencias (ANECF) | Solo existe `POST /einvoicing/sequences/void` | Pantalla con el rango sugerido y su acuse | 63 |
| QA-16 | MEDIO | No hay aprobación comercial (ACECF) de los recibidos | La bandeja solo lista los recibidos y permite registrarlos como factura | Aceptar o rechazar con motivo y enviar el ACECF | 31 |
| QA-17 | MEDIO | «Registrar factura» desde un recibido sale incompleto | La cabecera se precarga con la etiqueta «IA · 100 %»; las líneas quedan vacías y el proveedor no se crea | Copiar las líneas del XML, ofrecer crear el proveedor y quitar la etiqueta IA de datos leídos del XML | 33 |
| QA-18 | MEDIO | La autoridad fiscal no muestra la contingencia | Durante la caída, la tarjeta no indica la contingencia ni los documentos pendientes | Estado del intercambio, cola de pendientes y plazo de 72 horas | 72 |
| QA-19 | MEDIO | Un 401 se trata como contingencia | Con el token inválido, la nota de crédito quedó «En contingencia» | Renovar el token y reenviar; contingencia solo si la autoridad no responde | 74 |
| QA-20 | MEDIO | El e-CF rechazado señala dos caminos contradictorios | Ofrece «Reemitir corregido» y a la vez aconseja una nota de crédito; la cabecera dice «POR COBRAR» | Un solo camino: corregir y reemitir, o anular | 65 |
| QA-21 | MEDIO | El título impreso del E31 no es el nombre oficial | «FACTURA ELECTRÓNICA» | «Factura de Crédito Fiscal Electrónica» | 67 |
| QA-22 | MEDIO | El campo 8 del 609 solo acepta un NCF | El 609 exige el número de documento desde el campo NCF e ignora el número de factura del proveedor | Usar el contrato, la factura, el pagaré o el recibo que sustenta el pago, como dice el instructivo | 40 |
| QA-23 | BAJO | Claves y textos internos a la vista | `[[invoices.document_type_requires_buyer_tax_id]]`, `{{authority}}`, `{{supplier}}`, «(format)», `[[returns.do.option.tipo_anulacion.01]]`, «ingresosBrutosAnterior», el UUID de la factura en el 609 y ««suir»» | Textos traducidos y nombres de campo o números de documento | 23, 25, 30, 39, 40, 47 |
| QA-24 | BAJO | Códigos internos en el selector NG 02-05 | «PROFESSIONAL — Servicios profesionales liberales…», MOVABLE\_RENTAL, SECURITY, COMMISSIONS | Solo la descripción | 75 |
| QA-25 | BAJO | Mensajes repetidos, obsoletos o mal rotulados | El mismo error una vez por intento (siete al final de la prueba); «No se pudo contactar…» después de aceptado; errores propios bajo «Mensajes de DGII» | Un mensaje por causa, limpiado al resolverse y con su origen | 62, 73, 77 |
| QA-26 | BAJO | El vencimiento del certificado sale en UTC | «venció el 19/12/2026» cuando en Santo Domingo era el 18 | Hora de Santo Domingo | 5 |
| QA-27 | BAJO | La etiqueta del tipo 02 del 606 está abreviada | «02 — Bienes y servicios para…» | El texto oficial del instructivo | 18 |
| QA-28 | BAJO | Faltan traducciones | `common.skip_to_content` y `charts.types.*` en la consola | Claves completas en `es` | 76 |

La numeración salta de QA-07 a QA-10: QA-08 y QA-09 quedaron vacíos al consolidar hallazgos duplicados.

*Evidencia adicional: figuras 75 a 77.*

![Selector NG 02-05 desplegado con códigos en inglés](evidencias/capturas/91-ng0205-selector.png)

Figura 75. Selector «Servicio sujeto a retención de ITBIS (NG 02-05)» desplegado; para que se vean las opciones se le añadió el atributo size. Las opciones PROFESSIONAL, MOVABLE\_RENTAL, SECURITY y COMMISSIONS son códigos internos sin traducir.

![Consola del navegador con avisos de traducción y un 403](evidencias/capturas/90-consola.png)

Figura 76. Consola del navegador en «Declaraciones fiscales»: avisos de traducciones que faltan («common.skip\_to\_content», «charts.types.\*») y el 403 del IR-3 por payroll:view.

![Panel del e-CF E460000000002 de Acme Imports LLC en «Error al preparar el envío», con el error de esquema RNCComprador repetido en cada intento](evidencias/capturas/r77-e46-con-identificador-panel.png)

Figura 77. E460000000002 (FAC-00000007) a Acme Imports LLC, cliente con el identificador X1234567: «Error al preparar el envío». Bajo «Mensajes de DGII», el mismo error aparece una vez por intento: «RNCComprador: el comprobante no cumple el esquema oficial de la DGII (e-CF 46 v.1.0.xsd)…», porque el valor «1234567» no tiene 9 ni 11 dígitos. La aplicación mandó los dígitos del identificador como RNC del comprador. Capturada al final de la prueba.

## 15. Matriz de evidencias

Relaciona cada requisito con la evidencia de uso. En la columna de evidencia, «BD» es una consulta a la base de datos QA y «simulador» es su registro de peticiones.

| ID | Área | Requisito | Estado | Evidencia | Fuente | Deficiencia | Riesgo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E-01 | e-CF | XML válido y firmado de E31, E32, E33, E34 y E44 | Cumple (simulador) | Figuras 15, 55, 56, 58, 68 y 69; simulador: 11 recepciones y 13 consultas | Informe Técnico e-CF v1.0; XSD por tipo | Sin prueba con la DGII real | Rechazos por reglas de negocio en la certificación |
| E-02 | e-CF | RFCE para consumo menor de RD$250,000 | Cumple | Figuras 28 y 56; simulador: 2 envíos a `recepcionfc` | Informe Técnico e-CF | — | — |
| E-03 | e-CF | TrackID y consulta sin reenviar | Cumple | Figuras 15 y 64 | Informe Técnico e-CF | — | — |
| E-04 | e-CF | Rechazo: corregir y reemitir | Parcial | Figuras 65 y 66; BD: E31 #4 rechazado, E34 #2 aceptado | Informe Técnico e-CF | Nota de crédito sobre un rechazado | ITBIS subdeclarado |
| E-05 | e-CF | E44, E45 y E46 válidos | No cumple | Figuras 57, 59, 60, 61, 62 y 77; BD: 5 en error | Formato e-CF v1.0 | Validación después de numerar; sin `IdentificadorExtranjero` | Secuencia rota; exportaciones imposibles |
| E-06 | e-CF | Emitir E41, E43 y E47 | No cumple | Figuras 23 a 25 | Ley 32-23, art. 37 | No existen | Compras bloqueadas o mal documentadas |
| E-07 | e-CF | Anulación de secuencias (ANECF) | Parcial | Por API, E43 del 1 al 10 aceptado; figura 63 | Informe Técnico e-CF | Sin pantalla | e-NCF sin justificar |
| E-08 | e-CF | Contingencia y 72 horas | Parcial | Figuras 70 a 73; BD: intentos de 1 a 3, aceptado a las 07:30; en la repetición, a las 12:25 | Decreto 587-24, arts. 40-43 | Sin estado visible; un 401 tratado como contingencia | Un retraso que nadie ve |
| E-09 | e-CF | Representación impresa | Parcial | Figuras 67 y 71 | Representación Impresa, modelos ilustrativos de la DGII | Título del E31 | Confusión del comprador |
| E-10 | Receptor | Acuse firmado y validación de lo recibido | Cumple | Figura 34 | Informe Técnico e-CF | — | — |
| E-11 | Receptor | URL para registrar ante la DGII | No cumple | Figuras 11 y 34 | Informe Técnico e-CF | Prefijo duplicado | No recibir e-CF ni aprobaciones |
| E-12 | Receptor | Aprobación comercial (ACECF) | No cumple | Figura 31 | Informe Técnico e-CF §4.4 | Sin pantalla | — |
| E-13 | POS | E31 desde la caja | No cumple | Figura 29; BD: E310000000003 en error en cada intento (siete al final) | Ley 32-23 | Fallo silencioso | Crédito fiscal del cliente sin respaldo |
| E-14 | Compras | Retenciones de Decreto 293-11, Ley 30-26, NG 02-05, NG 02-2026 y art. 305-2 | Cumple (servidor) | Figuras 18 a 22 | Normas citadas | La interfaz no las sugiere | Errores de digitación |
| E-15 | Formatos | 606 | Parcial | Figuras 36 y 37 | NG 07-2018 y 05-2019 | Divisas | Ajustes y rectificativas |
| E-16 | Formatos | 607 | No cumple | Figura 38 | NG 07-2018; NG 01-20 | Bloqueo; dispensa oculta | No poder presentar |
| E-17 | Formatos | 608 | Cumple con defecto | Figura 39 | NG 01-20; Ley 32-23 | Mensaje inexacto | — |
| E-18 | Formatos | 609 | No cumple | Figuras 40 y 41 | NG 07-2018; Consulta DGII 23-2023 | Divisas; campo 8 | Pagos al exterior subdeclarados |
| E-19 | Declaraciones | IT-1 y Anexo A | No cumple | Figura 44 | Código Tributario; Reglamento 293-11 | Divisas; nota de crédito; aviso | Liquidación errónea |
| E-20 | Declaraciones | IR-17 | Parcial | Figura 45 | Ley 30-26 | Divisas | ISR retenido no ingresado |
| E-21 | Declaraciones | IR-2 y anticipo | Cumple | Figuras 46 a 48 | CT arts. 297 y 314; Ley 30-26 | Interna a la vista en el anticipo | — |
| E-22 | Declaraciones | IR-1 y 623 | Cumple | Figuras 42 y 49 | — | — | — |
| E-23 | Declaraciones | IR-3, SUIR y TSS | No verificable | Figuras 50 a 52 | Ley 87-01 | Permiso | No poder declarar nómina |
| E-24 | Contabilidad | Asientos en pesos con divisa | Cumple | Figuras 53 y 54; BD | CT art. 293 | Factura rechazada en libros | — |
| E-25 | Seguridad | Reautenticación, cookies y cabeceras | Cumple | Figuras 7 y 26; cabeceras HTTP | OWASP 2021 | `'unsafe-inline'` en la CSP | — |
| E-26 | Configuración | Certificado, RNC y rangos | Cumple | Figuras 2 a 6, 9 y 10 | Ley 32-23 | Fecha en UTC | — |

## 16. Matriz de puntuaciones (20 criterios)

La escala es la del primer informe: 1-2 inexistente; 3-4 muy limitada; 5-6 parcial con carencias importantes; 7-8 buen nivel con mejoras pendientes; 9 muy alto; 10 plenamente demostrado. La columna «Código» es la nota de la auditoría de código anterior, solo como referencia.

| # | Criterio | QA | Código | Justificación | Evidencias | Deficiencias | Riesgos | Recomendación |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Completitud funcional | **6** | 7 | Los flujos centrales funcionan; faltan tipos y pantallas obligatorias | Secciones 4 y 10.1 | 41, 43 y 47; ANECF; ACECF; contingencia manual | Clientes que no pueden operar | Fase 1 |
| 2 | Robustez | **6** | 8 | La contingencia se recupera sola, pero la interfaz deja crear documentos que luego no se pueden transmitir | QA-05, QA-06, QA-19 | Validación tardía; fallos silenciosos | e-NCF perdidos | Validar antes de numerar |
| 3 | Madurez del producto | **5** | 5 | Claves sin traducir, mensajes contradictorios y estados obsoletos | QA-20, QA-23, QA-25 | Pulido | Mala impresión en un piloto | Fase 4 |
| 4 | Calidad de arquitectura | No verificable por QA | 8 | No se juzga usando la aplicación | — | — | — | — |
| 5 | Calidad del código | No verificable por QA | 8 | Ídem | — | — | — | — |
| 6 | Seguridad | **7** | 7 | Reautenticación, cookies `HttpOnly`, CSP y un receptor defensivo | Sección 7; figura 34 | `'unsafe-inline'`; comodín de permisos; sin pentest | Bajo en lo observado | Pentest antes de vender |
| 7 | Escalabilidad | No verificable por QA | 6 | Una sola instancia y un usuario | — | — | — | Prueba con varias instancias |
| 8 | Rendimiento | No verificable por QA | No verificable | En local: p50 7 ms, p95 76 ms y PDF en 1 s; sin carga | Sección 6 | Sin medición representativa | — | Medir en un entorno igual al de producción |
| 9 | Mantenibilidad | No verificable por QA | 7 | — | — | — | — | — |
| 10 | Calidad de base de datos | No verificable por QA | 9 | Los asientos cuadran (sección 9), pero eso no basta para calificar el esquema | — | — | — | — |
| 11 | APIs e integraciones | **6** | 6 | El intercambio con el simulador está completo, pero el receptor tiene la URL errada y un 401 se trata como contingencia | QA-07, QA-19 | — | No recibir e-CF | Corregir y probar en TesteCF |
| 12 | Automatización y DevOps | No verificable por QA | 5 | Solo se observó el error de permisos de la vista materializada en un despliegue con dos roles | Sección 6 | — | — | Documentar los roles de base de datos |
| 13 | Calidad contable | **7** | 8 | Asientos correctos en pesos; el e-CF rechazado sigue como ingreso y se «corrige» con nota de crédito | Sección 9 | QA-03, QA-20 | Libros que no cuadran con la DGII | Fase 1 |
| 14 | Cumplimiento tributario dominicano | **6** | 7 | Las retenciones vigentes están bien aplicadas; las divisas y la nota de crédito distorsionan lo que se declara | QA-02, QA-03 | — | Sanciones | Fase 1 |
| 15 | Preparación para formularios fiscales | **5** | 7 | 606, 608, 623, IR-2, anticipo e IR-1 bien; 607 bloqueado; 609, IT-1 e IR-17 con errores; nómina sin probar | Sección 8 | QA-02, QA-12 a QA-14, QA-22 | Declaraciones erróneas | Fases 1 y 2 |
| 16 | Preparación para facturación electrónica | **5** | 7 | Cinco tipos de punta a punta; 45 y 46 fallan; 41, 43 y 47 no existen; el E31 del POS no se transmite | Sección 10 | QA-01, QA-04 a QA-06 | — | Fase 1 |
| 17 | Preparación como emisor electrónico | **5** | 6 | Listo para empezar la certificación en los tipos básicos; no para operar | Sección 11 | QA-01 a QA-07 | — | Fases 1 y 2 |
| 18 | Proveedor de servicios de facturación electrónica | No verificable por QA | 4 | No se ejercitaron funciones de proveedor | Sección 12 | — | — | Después de operar como emisor |
| 19 | Adaptación al mercado dominicano | **7** | 8 | Español, DOP, RNC y cédula, normas vigentes y textos claros, con claves y códigos a la vista | QA-23, QA-24, QA-27 | — | — | Fase 4 |
| 20 | Preparación comercial | **4** | 4 | No se puede ofrecer a una empresa típica con un CRÍTICO y seis ALTOS abiertos | Secciones 14 y 19 | — | Reclamos | Fase 5 |

**Nota QA global: 5.8 / 10.** Es el promedio de los 12 criterios calificados: 69 / 12 = 5.75. Los 8 restantes no se pueden juzgar usando la aplicación y quedan fuera del cálculo. La auditoría de código dio 6.7 sobre 19 criterios. La diferencia viene de los criterios fiscales y de facturación electrónica, que bajan entre 1 y 2 puntos cuando se usa el producto.

## 17. Análisis de riesgos

Cada riesgo sale de uno o más hallazgos de la sección 14. La probabilidad estima si le ocurrirá a una empresa típica en su primer mes de uso. La prioridad sigue el roadmap: 1 se corrige antes de cualquier cliente, 2 antes de vender, 3 durante la maduración y 4 cuando convenga.

Por ley, el último grupo de contribuyentes (micro, pequeños y no clasificados) debía incorporarse a la facturación electrónica el 15-may-2026 (Ley 32-23, art. 37, numeral 3; Aviso 14-25). El Aviso 06-26 les dio una prórroga automática de seis meses, que venció el 15-nov-2026. El 2-dic-2026 la DGII anunció nuevos plazos para el primer trimestre de 2027 y dijo que por ahora no sancionará. En la práctica, todo cliente posible está obligado o lo estará en meses.

### 17.1 CRÍTICO

| ID | Riesgo | Evidencia | Consecuencia | Probabilidad | Impacto | Prioridad | Solución |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | Compras sin el e-CF del comprador: no se pueden emitir E41, E43 ni E47 (QA-01) | Figuras 23 a 25 | Las compras a informales, los gastos menores y los pagos al exterior quedan sin comprobante válido, que es lo que pide la DGII para deducir el gasto. La compra al informal ni siquiera se puede registrar. La empresa necesitaría otro sistema para esos tres tipos | Alta: casi toda empresa tiene al menos una de esas operaciones | Alto | 1 | Emitir E41, E43 y E47 desde Compras, con sus retenciones y el mismo ciclo de firma, envío y consulta (T1.1) |

### 17.2 ALTO

| ID | Riesgo | Evidencia | Consecuencia | Probabilidad | Impacto | Prioridad | Solución |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-02 | Declaraciones con importes en divisa sin convertir (QA-02) | Figuras 37, 41, 44 y 45 | El IR-17 de la prueba liquida RD$7,515 en vez de RD$8,452.50: RD$937.50 de ISR retenido que no se paga. El IT-1 declara 6,000 de exportaciones en vez de RD$381,000. En una fiscalización vendrían recargos, intereses y rectificativas | Alta para quien compra o vende en divisas | Alto | 1 | Convertir a pesos con la tasa guardada en cada documento, en todos los formatos y declaraciones (T1.2) |
| R-03 | ITBIS rebajado por una nota de crédito sobre un e-CF rechazado (QA-03, QA-20) | Figuras 44, 65 y 66 | El IT-1 resta RD$450 de ITBIS que nunca se declaró. La factura rechazada sigue como ingreso y cuenta por cobrar. El simulador aceptó la nota E340000000002 aunque modifica un comprobante que él rechazó; no se sabe qué haría la DGII real | Media: hace falta un rechazo, pero la propia pantalla aconseja la nota | Alto | 1 | Impedir notas sobre e-CF no aceptados y ofrecer solo reemitir o anular (T1.3) |
| R-04 | Exportaciones imposibles de facturar (QA-04) | Figuras 38, 61, 62 y 77 | El exportador no puede emitir el E46, y el documento en error bloquea el 607 del período (QA-13) | Alta para exportadores; nula para el resto | Alto | 1 | Identificador del comprador extranjero en el cliente, enviado como `IdentificadorExtranjero` (T1.4) |
| R-05 | e-NCF consumidos sin salida (QA-05) | Figuras 57, 59, 60, 62 y 63; BD: seis envíos en error | Huecos en la secuencia que no se pueden justificar ni anular. El cliente se lleva una factura sin validez fiscal, y la pantalla promete un reintento que no lo resuelve | Alta: basta un dato que la interfaz acepta y el validador no | Alto | 1 | Validar antes de numerar; corregir y reenviar lo que nunca llegó a la DGII, o anularlo por ANECF (T1.5) |
| R-06 | Ventas del POS con E31 sin transmitir y sin aviso (QA-06) | Figura 29; BD: E310000000003 en error en cada intento (siete al final) | El cliente empresarial pierde el crédito fiscal y la empresa cree haber facturado. El IT-1 cuenta la venta como operación (QA-14) | Alta: el POS no manda la fecha de vencimiento de la secuencia en el E31 (`pos-sale-fiscal-document.ts:72-100`) | Alto | 1 | Enviar ese dato, mostrar el estado fiscal del ticket y alertar los envíos en error (T1.6) |
| R-07 | Receptor inaccesible con las URL que muestra la pantalla (QA-07) | Figuras 11 y 34; 404 con la URL mostrada, 200 con la correcta | Los proveedores no pueden entregar sus e-CF y la empresa no devuelve acuses. Tampoco se pueden pasar los pasos 7 a 11 de la certificación, en los que la DGII envía e-CF y aprobaciones comerciales a esas URL | Alta: la pantalla las ofrece para registrarlas | Alto | 1 | Corregir el prefijo (`dgii-receptor.service.ts:254-256`) y probar la URL mostrada (T1.7) |
| R-08 | Comportamiento de la DGII real no probado. Es un límite de la prueba, no un hallazgo | Sección 3: todo el intercambio fue con un simulador local | La DGII puede rechazar lo que el simulador aceptó, como la nota del R-03, o responder con tiempos y errores distintos | Media | Alto | 1 | Repetir los casos de esta prueba en TesteCF con un certificado real (T1.8) |

### 17.3 MEDIO

| ID | Riesgo | Evidencia | Consecuencia | Probabilidad | Impacto | Prioridad | Solución |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-09 | Retenciones e ITBIS de compras digitados a mano (QA-10, QA-11) | Figuras 17, 18 y 20 | El servidor rechaza las retenciones equivocadas, pero el usuario no sabe cuál corresponde ni tiene dónde explicar una excepción. Un ITBIS mal digitado se iría al 606 y al IT-1 | Alta | Medio | 2 | Precargar lo que el servidor calcula, tasa por línea y campo de motivo (T2.1) |
| R-10 | Nómina sin declarar con el rol de administrador (QA-12) | Figuras 50 a 52 | IR-3, SUIR y Novedades TSS responden 403, así que no se pudo comprobar si sus borradores son correctos. Asignar `payroll:view` por separado probablemente lo evita; no se probó | Alta para quien usa la nómina | Medio | 2 | Reconocer el comodín «\*» (`returns.service.ts:113-118`) y probar los tres (T2.5) |
| R-11 | 607 bloqueado, dispensa oculta y 608 inexacto (QA-13) | Figuras 38 y 39 | Quien no está dispensado no puede presentar el 607, y quien lo está no lo sabe. El 608 afirma que la DGII recibió seis e-CF que nunca se transmitieron | Media | Medio | 2 | Evaluar la dispensa antes de validar líneas y no afirmar recepciones sin confirmar (T2.2) |
| R-12 | IT-1 que mezcla pendientes y explica mal su diferencia (QA-14) | Figura 44 | El aviso atribuye RD$8,505 al redondeo o al ISC. En realidad es el ITBIS de dos documentos en error: 8,100 del E44 #1 y 405 del E46 #1, este en dólares. Quien confíe en el aviso presenta un IT-1 equivocado | Media | Medio | 2 | Separar lo aceptado de lo pendiente y explicar la diferencia real (T2.3) |
| R-13 | ANECF y ACECF sin pantalla (QA-15, QA-16) | Figuras 31 y 63 | Las secuencias que no se usarán no se anulan sin un técnico, y no se puede aceptar ni rechazar comercialmente un e-CF recibido. El paso 3 de la certificación exige generar aprobaciones y rechazos comerciales. El servidor tiene `POST /einvoicing/received/approval`, que no se probó | Media | Medio | 2 | Pantallas para ambos, con su acuse (T2.6) |
| R-14 | Contingencia invisible y 401 tratado como contingencia (QA-18, QA-19) | Figuras 70 y 72 a 74 | Nadie ve cuántos documentos esperan ni cuánto falta para el plazo de 72 horas. Un fallo de credenciales queda «En contingencia» y puede ocultar un problema que no se resuelve solo. En la prueba sí se resolvió: E310000000006 y E340000000002 fueron aceptados al tercer intento | Media | Medio | 2 | Estado del intercambio, cola de pendientes y plazo; renovar el token antes de declarar contingencia (T2.7) |
| R-15 | Representación impresa con título no oficial (QA-21) | Figura 67 | El E31 impreso dice «FACTURA ELECTRÓNICA» en vez de «Factura de Crédito Fiscal Electrónica». El paso 6 de la certificación valida la representación impresa | Alta: todos los E31 | Medio | 2 | Título oficial por tipo (T2.8) |
| R-16 | El 609 no acepta el documento del proveedor extranjero (QA-22) | Figura 40 | Un pago al exterior registrado con la factura del proveedor no entra al 609; hay que digitar un B17. Junto con QA-01, el 609 de un pago típico no se genera sin un comprobante de papel | Alta para quien paga al exterior | Medio | 2 | Tomar el campo 8 del contrato, la factura o el recibo, como dice el instructivo (T2.4) |
| R-17 | Registro incompleto de los e-CF recibidos (QA-17) | Figura 33 | Las líneas se digitan de nuevo y el proveedor no se crea. La etiqueta «IA · 100 %» sugiere una lectura automática que no es tal | Alta para quien recibe e-CF | Medio | 3 | Copiar las líneas del XML, ofrecer crear el proveedor y quitar la etiqueta (T4.5) |

### 17.4 BAJO

| ID | Riesgo | Evidencia | Consecuencia | Probabilidad | Impacto | Prioridad | Solución |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-18 | Claves, códigos y textos internos a la vista (QA-23, QA-24, QA-27, QA-28) | Figuras 18, 23, 25, 30, 39, 40, 47, 75 y 76 | Mala impresión en un piloto y llamadas a soporte: el usuario no entiende «{{authority}}» ni «PROFESSIONAL» | Alta | Bajo | 4 | Completar las traducciones y mostrar solo descripciones (T4.1, T4.2) |
| R-19 | Mensajes repetidos u obsoletos (QA-25) | Figuras 62, 73 y 77 | Un documento aceptado sigue diciendo «No se pudo contactar…», y el usuario puede creer que falta algo | Media | Bajo | 3 | Un mensaje por causa, que se limpie al resolverse (T4.3) |
| R-20 | Vencimiento del certificado en UTC (QA-26) | Figura 5 | La fecha sale un día después cuando el certificado vence entre las 20:00 y la medianoche de Santo Domingo | Baja | Bajo | 4 | Hora de Santo Domingo (T4.4) |

Además del R-08, la prueba no cubre carga ni concurrencia (hubo un solo usuario), varias instancias, datos reales de un cliente ni un certificado de una entidad autorizada: el usado es autofirmado. Lo que dependa de eso figura como no verificable en la sección 16.

## 18. Roadmap de correcciones

Las estimaciones son preliminares. Suponen una persona que ya conoce el código y no incluyen los tiempos de la DGII. Las tareas de la Fase 1 pueden ir en paralelo; la T1.1 es la más larga y conviene empezarla primero. Con una persona, la Fase 1 suma unas 10 a 12 semanas; con dos, unas 6 a 8.

### Fase 1: Correcciones críticas

| Tarea | Prioridad | Descripción | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1.1 | 1 | Emitir E41, E43 y E47 desde Compras | QA-01 (R-01) | Rangos de esos tipos; reglas de retención existentes | Alta: 3-4 semanas | La compra al informal con cédula, un gasto menor y el pago a Cloud Services Inc. generan su e-CF, y queda aceptado | TrackID aceptado por tipo; 606 y 609 que los incluyen |
| T1.2 | 1 | Convertir a pesos los importes en divisa en 606, 607, 609, IT-1 e IR-17 | QA-02 (R-02) | La tasa guardada por documento, que ya usan los asientos | Media: 1 semana | Con los datos de esta prueba: 6,350 en 606 y 609; 8,452.50 en el IR-17; 381,000 de exportaciones en el IT-1 | Archivos generados y una prueba automatizada con una operación en USD |
| T1.3 | 1 | Impedir notas de crédito y débito sobre e-CF no aceptados | QA-03, QA-20 (R-03) | — | Baja: 2-3 días | Un e-CF rechazado no ofrece «Nota de crédito», la API responde 422 y el IT-1 no resta notas sobre rechazados | Captura del detalle; respuesta de la API; borrador del IT-1 |
| T1.4 | 1 | Identificador del comprador extranjero en el E46 | QA-04 (R-04) | — | Media: 1 semana | E46 a Acme Imports LLC aceptado; el 607 se genera | TrackID; XML con `IdentificadorExtranjero`; archivo 607 |
| T1.5 | 1 | Validar antes de numerar y dar salida a los e-NCF en error | QA-05 (R-05) | T1.4 | Alta: 2 semanas | E44 con ITBIS a una zona franca, E45 con retención y E46 con ITBIS se rechazan antes de consumir número. Los seis e-NCF en error se corrigen y quedan aceptados, o se anulan por ANECF | Secuencia sin huecos; acuses de la DGII |
| T1.6 | 1 | E31 del POS: enviar la fecha de vencimiento de la secuencia y mostrar el estado fiscal del ticket | QA-06 (R-06) | — | Baja a media: 3-5 días | La venta al RNC 101010632 queda aceptada; el ticket muestra su estado; un envío en error aparece en Autoridad fiscal | TrackID; capturas del ticket y de la alerta |
| T1.7 | 1 | URL del receptor sin el prefijo duplicado | QA-07 (R-07) | — | Baja: 1 día | La URL copiada de la pantalla responde 200 con ARECF | Prueba de humo automatizada |
| T1.8 | 1 | Repetir esta prueba en TesteCF | R-08 | T1.1 a T1.7; certificado digital real | Media: 1-2 semanas, sin contar a la DGII | Todos los casos de las secciones 5 y 10 dan el resultado esperado contra TesteCF | TrackID de cada caso |

### Fase 2: Cumplimiento fiscal y normativo

| Tarea | Prioridad | Descripción | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T2.1 | 2 | Retenciones sugeridas, motivo de excepción y tasa de ITBIS por línea en Compras | QA-10, QA-11 (R-09) | — | Media: 1-2 semanas | Las compras P2, P3 y P5 de la sección 5 se completan sin digitar retenciones | Capturas; 606 e IR-17 |
| T2.2 | 2 | Dispensa del 607 y del 608, y textos exactos | QA-13 (R-11) | T1.4 | Media: 3-5 días | La pantalla dice si la empresa está dispensada; el 608 no afirma recepciones sin confirmar | Capturas |
| T2.3 | 2 | IT-1: separar lo aceptado de lo pendiente | QA-14 (R-12) | T1.2, T1.3 | Media: 1 semana | Con los datos de esta prueba, el aviso explica los RD$8,505 | Borrador del IT-1 |
| T2.4 | 2 | Campo 8 del 609 con el documento del proveedor extranjero | QA-22 (R-16) | — | Baja: 2-3 días | La compra P3, con la factura INV-2026-1202, entra al 609 | Archivo 609 |
| T2.5 | 2 | Comodín de permisos y prueba de IR-3, SUIR y Novedades TSS | QA-12 (R-10) | — | Baja: 1-2 días, más la prueba | Los tres generan borrador con el rol de administrador y cuadran con sus instructivos | Archivos y comparación campo a campo |
| T2.6 | 2 | Pantallas de ANECF y ACECF | QA-15, QA-16 (R-13) | T1.8, para probarlas en TesteCF | Media: 2 semanas | Se anula un rango sugerido y se aprueba o rechaza un recibido, con acuse | TrackID y capturas |
| T2.7 | 2 | Contingencia visible, 401 distinto de contingencia, y contingencia declarada por el usuario con reemplazo de los comprobantes de papel (Decreto 587-24, arts. 40-43) | QA-18, QA-19 (R-14) | — | Alta: 2-3 semanas | Con la DGII caída, la tarjeta muestra pendientes y plazo; un 401 renueva el token y reenvía; un corte declarado se cierra con sus e-CF de reemplazo | Capturas con el simulador caído |
| T2.8 | 2 | Título oficial en la representación impresa de cada tipo | QA-21 (R-15) | — | Baja: 1-2 días | Los PDF de los cinco tipos aceptados llevan su nombre oficial | PDF |
| T2.9 | 3 | Confirmar si el IR-13 sigue exigible al agente de retención | Sección 8.1 | — | Baja: investigación | Respuesta documentada con fuente oficial; si aplica, tarea de implementación | Fuente citada |

### Fase 3: Robustecimiento tecnológico

| Tarea | Prioridad | Descripción | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T3.1 | 2 | Pruebas de extremo a extremo con los casos de esta QA, contra un simulador de TesteCF en el repositorio, en CI | Que vuelvan QA-01 a QA-07 | T1.1 a T1.7 | Media: 2 semanas | El pipeline falla si reaparece cualquiera de los siete | Pipeline en verde |
| T3.2 | 2 | Quitar `'unsafe-inline'` de `script-src` | Sección 7 | — | Media: 1 semana | CSP sin `'unsafe-inline'` y la aplicación funciona igual | Cabeceras y pruebas de extremo a extremo |
| T3.3 | 2 | Pentest externo con el receptor público dentro del alcance | Sección 7 | T1.7 | Media, externa | Sin hallazgos altos abiertos | Informe del pentest |
| T3.4 | 3 | Prueba de carga con varias instancias | Criterios 7 y 8 sin verificar | — | Media: 1-2 semanas | p95 por debajo de un objetivo acordado y ningún envío duplicado a la DGII | Informe de carga |
| T3.5 | 3 | Propietario de la vista materializada | Error «must be owner» (sección 6) | — | Baja: 1 día | El refresco funciona con el rol de la aplicación | Registro sin el error |

### Fase 4: Maduración del producto

| Tarea | Prioridad | Descripción | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T4.1 | 3 | Traducciones y claves | QA-23, QA-28 (R-18) | — | Baja: 3-5 días | Ninguna clave a la vista en las pantallas de esta prueba; consola sin avisos de traducción | Capturas y consola |
| T4.2 | 3 | Descripciones en vez de códigos | QA-24, QA-27 (R-18) | — | Baja: 1-2 días | Selector NG 02-05 y tipo 02 del 606 con su texto oficial | Capturas |
| T4.3 | 3 | Un mensaje por causa, limpiado al resolverse y con su origen | QA-25 (R-19) | — | Media: 1 semana | Un e-CF aceptado no muestra errores viejos | Capturas |
| T4.4 | 4 | Fechas en hora de Santo Domingo | QA-26 (R-20) | — | Baja: 1 día | Vencimiento del certificado en hora local | Captura |
| T4.5 | 3 | Registrar factura desde un recibido, completa | QA-17 (R-17) | — | Media: 1 semana | Líneas copiadas del XML y proveedor creado | Captura |

### Fase 5: Preparación comercial

| Tarea | Prioridad | Descripción | Problema | Dependencias | Complejidad | Criterio de aceptación | Evidencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T5.1 | 2 | Certificación como emisor ante la DGII. Es un trámite administrativo, fuera de esta evaluación | Requisito para emitir en producción | Fases 1 y 2 | Depende de la DGII | Constancia de emisor electrónico | Estatus en el portal de la DGII |
| T5.2 | 2 | Piloto con dos o tres clientes: uno exportador, uno con POS y uno con pagos al exterior | Validar en operación real | T5.1 | Media: 1-2 meses de operación | Un mes sin envíos en error desatendidos y declaraciones que cuadran con los libros | Informe del piloto |
| T5.3 | 3 | Guías de usuario: certificado, rangos, URL del receptor, contingencia y declaraciones | Llamadas a soporte | Fase 2 | Media: 2 semanas | Un usuario nuevo configura el emisor sin ayuda | Prueba con un usuario |
| T5.4 | 3 | Monitoreo de envíos en error por cliente, con alerta al soporte | QA-06, QA-18 | T1.6, T2.7 | Media: 1-2 semanas | Un envío en error genera una alerta en minutos | Panel y alerta |
| T5.5 | 3 | Material comercial solo con las afirmaciones legítimas de la sección 19 | Reclamos por publicidad engañosa | — | Baja | Revisión legal | Material aprobado |

Operar como proveedor de servicios de facturación electrónica no entra en este roadmap. Conviene decidirlo después de operar un tiempo como emisor (sección 12).

## 19. Preparación para el mercado dominicano

Esta prueba solo usó la parte fiscal del producto. Donde una categoría depende de módulos que no se usaron, se mantiene el veredicto de la auditoría de código y se dice así.

### 19.1 Adaptación al país

| Aspecto | Lo que se vio usando la aplicación | Valoración |
| --- | --- | --- |
| Idioma | Español claro en casi todo; claves sin traducir en varios mensajes (QA-23, QA-28) | Bien, con defectos |
| Moneda, números y fechas | Pesos por defecto, coma de miles y punto decimal, fechas dd/mm/aaaa; el vencimiento del certificado sale en UTC (QA-26) | Bien |
| RNC y cédula | Rechaza un RNC inválido y un certificado de otra empresa; distingue persona física y sociedad: el IR-1 se niega para el RNC 130456781 y remite al IR-2 | Bien |
| Tipos de comprobante | E31, E32, E33, E34 y E44 completos; E45 y E46 fallan; E41, E43 y E47 no existen | Insuficiente |
| Secuencias | Rangos por tipo, con validación y vencimiento; la anulación solo por API (QA-15) | Parcial |
| Retenciones | Reglamento 293-11, Ley 30-26, NG 02-05, NG 02-2026 y art. 305-2 impuestos por el servidor | Bien en el servidor; la interfaz no ayuda (QA-10) |
| Integración con la DGII | Semilla, token, recepción, consulta, RFCE, directorio y anulación, contra un simulador | Parcial: sin probar con la DGII |
| Formularios | 606, 608, 623, IR-2, anticipo e IR-1 bien; 607 bloqueado; 609, IT-1 e IR-17 con errores en divisas | Parcial |
| Configuración inicial | El certificado se valida contra clave, RNC y vigencia; ambiente TesteCF; rangos; URL del receptor mal formadas (QA-07) | Bien, salvo el receptor |
| Sucursales, multiempresa, planes, licencias, onboarding y soporte | No se usaron | No evaluado: ver el primer informe |

### 19.2 Categorías comerciales

| Categoría | Veredicto QA | Lo que se vio | Qué falta | Auditoría de código |
| --- | --- | --- | --- | --- |
| Software de facturación (NCF serie B) | No evaluado | La empresa de prueba es emisora electrónica; no se emitieron comprobantes de la serie B | Fuera del alcance. Como todos los contribuyentes deben pasar al e-CF, la categoría pierde vigencia | Solo piloto controlado |
| Sistema administrativo | Solo piloto controlado | Ventas, compras, pagos con reautenticación y POS funcionan, pero el POS esconde el fallo del E31 | T1.6, más lo que pidió el primer informe: versiones, licencia y soporte | Solo piloto controlado |
| Sistema contable | Solo piloto controlado | Asientos correctos en pesos, también con divisas; la factura rechazada sigue como ingreso | T1.3 | Solo piloto controlado |
| ERP | No evaluado más allá de lo fiscal | — | — | Solo piloto controlado |
| Software de facturación electrónica | No comercializable | Cinco tipos aceptados por el simulador; 41, 43 y 47 no existen; 45 y 46 fallan; el E31 del POS no sale; el receptor tiene mal la URL | La Fase 1 completa y probada en TesteCF. Después, con las limitaciones de la Fase 2 | No comercializable |
| Plataforma SaaS empresarial | No evaluado | Una empresa, un usuario y una instancia | — | No comercializable |
| Proveedor de servicios de facturación electrónica | No comercializable | No se usaron funciones de proveedor | Autorización de la DGII, y operar antes como emisor | No comercializable |

### 19.3 Afirmaciones comerciales

**Legítimas hoy**, con la salvedad indicada:

- «Valida las retenciones de ITBIS e ISR según la normativa vigente: Reglamento 293-11, Ley 30-26, NG 02-05 y NG 02-2026» (figuras 18 a 22).
- «Contabiliza ventas, compras y pagos de forma automática, en pesos aunque la operación sea en divisas» (sección 9).
- «Valida el RNC y la cédula, y comprueba que el certificado digital sea de la empresa y esté vigente» (figuras 2 a 6 y 12).
- «Pide reautenticación para las operaciones sensibles» (figuras 7 y 26).
- «Prepara borradores del 606, 608, 623, IR-2 y anticipo para revisión del contador», solo para operaciones en pesos (sección 8).

**Legítimas después de la Fase 1 y de la prueba en TesteCF:**

- «Emite e-CF de tipo 31, 32, 33, 34 y 44, con firma digital, envío a la DGII y consulta de estado». Hoy solo está probado contra el simulador.
- «Reenvía solo los documentos cuando la DGII no responde». Hoy solo está probado contra el simulador.
- «Recibe los e-CF de sus proveedores y devuelve el acuse firmado». Requiere la T1.7.

**No deben usarse** hasta cumplir lo indicado:

- «Certificado por la DGII», «emisor electrónico autorizado» o similares: no hay certificación.
- «Proveedor de servicios de facturación electrónica»: requiere autorización de la DGII.
- «Facturación electrónica completa» o «todos los tipos de e-CF»: faltan 41, 43 y 47, y 45 y 46 fallan.
- «Factura de crédito fiscal desde el punto de venta»: el E31 del POS no se transmite. El E32 del POS sí funciona.
- «Exportaciones con e-CF»: el E46 no se puede emitir.
- «Declaraciones listas para presentar» o «IT-1 e IR-17 automáticos»: con divisas o con notas sobre rechazados salen mal.
- «IR-3 y TSS desde la nómina»: no se pudieron probar.
- «Contingencia completa»: no existe la contingencia declarada por el usuario ni el reemplazo de comprobantes de papel.

## 20. Informe ejecutivo final

### 20.1 Respuestas directas

**1. ¿Qué tan desarrollado está realmente el software?** Bastante, pero no lo suficiente para vender. Usándolo, el núcleo funciona: se configura el emisor con certificado, RNC y rangos; se emiten E31, E32, E33, E34 y E44, que el simulador acepta; las compras aplican las retenciones vigentes; y las declaraciones salen como borradores. Pero tres tipos de e-CF no existen, dos fallan, el E31 del POS no se transmite y el receptor muestra URL que no funcionan.

**2. ¿Qué tan completo está?** De los diez tipos de e-CF, cinco funcionan de punta a punta contra el simulador (31, 32, 33, 34 y 44), dos fallan (45 y 46) y tres no existen (41, 43 y 47). De las declaraciones salen bien el 606 en pesos, el 608 con un mensaje inexacto, el 623, el IR-2 y el anticipo, y el IR-1 se niega con razón para una sociedad. El 607 se bloquea; el 609, el IT-1 y el IR-17 salen con errores; el IR-3, el SUIR y las Novedades TSS no se pudieron probar.

**3. ¿Qué tan robusto y maduro es?** El servidor es robusto: 5,838 peticiones sin un solo error 5xx, y tras la caída simulada de la DGII reenvió los documentos y los logró aceptar sin duplicarlos. La interfaz no lo es: deja crear documentos que luego no se pueden transmitir y esconde el fallo del POS. La madurez es la de un producto en desarrollo: claves sin traducir, mensajes que se contradicen y estados que no se limpian.

**4. ¿Qué tan seguro es?** En lo observado, bien: reautenticación para operaciones sensibles, cookies `HttpOnly`, CSP con `frame-ancestors 'none'`, 401 sin sesión y un receptor que rechaza firmas alteradas, duplicados, archivos que no son XML y XXE. Falta quitar `'unsafe-inline'` de la CSP y hacer un pentest, que esta prueba no reemplaza.

**5. ¿Puede escalar como SaaS?** No se puede saber usando la aplicación: hubo una instancia y un usuario. En local, el p95 fue de 76 ms. La auditoría de código le dio un 6.

**6. ¿Está adaptado fiscalmente a República Dominicana?** En el diseño, sí: valida RNC y cédula, maneja los tipos de comprobante, el ITBIS al 18 % y al 16 %, los exentos y las retenciones vigentes, todo en pesos y en español. En la práctica fallan dos cosas que cambian lo que se paga: las divisas no se convierten en las declaraciones, y una nota de crédito sobre un rechazado rebaja el ITBIS.

**7. ¿Cumple con las exigencias actuales de la DGII?** No del todo. Cumple con el formato y la firma de los cinco tipos probados, el resumen de consumo (RFCE), el acuse de recibo y las retenciones vigentes. No cumple con E41, E43 y E47, ni con el E46 a extranjeros, ni con las declaraciones en divisas, ni con las URL del receptor. Nada se probó contra la DGII real.

**8. ¿Está preparado para generar los formularios fiscales?** En parte. Genera borradores de todos los del alcance, pero no se pueden presentar sin revisarlos: el 607 se bloquea, y el 609, el IT-1 y el IR-17 salen mal con operaciones en divisas. Los de nómina no se pudieron probar por un error de permisos.

**9. ¿Está preparado para facturación electrónica?** Para vender en pesos con facturas hechas desde la aplicación web, casi. Para una empresa típica, no: necesita E41, E43 o E47 en sus compras, puede exportar o vender con E31 desde el POS, y debe poder recibir los e-CF de sus proveedores.

**10. ¿Puede operar como emisor electrónico?** Todavía no. Tras corregir la URL del receptor (T1.7) podría empezar la certificación con los tipos que funcionan, aunque las aprobaciones comerciales del paso 3 solo se pueden enviar por API, y eso no se probó. Para operar le faltan los tipos de compras, el E46 y el E31 del POS. La certificación en sí es un trámite que se pidió no evaluar; aquí solo se juzga si el software está técnicamente listo para pasarla.

**11. ¿Puede operar como proveedor de servicios de facturación electrónica?** No. No se usaron funciones de proveedor, y la figura exige autorización de la DGII (Decreto 587-24). Conviene operar antes como emisor.

**12. ¿Está listo para venderse comercialmente en República Dominicana?** No como facturación electrónica: tiene un hallazgo crítico y seis altos abiertos, y no se probó contra la DGII real. Como sistema administrativo o contable sigue en pie la conclusión del primer informe: solo en piloto controlado.

**13. ¿Qué impide su comercialización?** Los siete hallazgos crítico y altos (QA-01 a QA-07), la falta de una prueba en TesteCF y lo que señaló el primer informe en lo comercial: versiones publicadas, soporte y acuerdos de servicio.

**14. ¿Qué debe corregirse primero?** En este orden, por costo y riesgo: la URL del receptor, que es un día de trabajo; el E31 del POS; las notas sobre rechazados; la conversión de divisas; la validación antes de numerar; y el E46. En paralelo, desde el primer día, los E41, E43 y E47, que son lo más largo (T1.1 a T1.7).

**15. ¿Cuál es su calificación global?** 5.8 sobre 10 como QA, sobre 12 criterios verificables. La auditoría de código dio 6.7 sobre 19.

### 20.2 Tabla de puntuaciones

| # | Criterio | QA | Código |
| --- | --- | --- | --- |
| 1 | Completitud funcional | 6 | 7 |
| 2 | Robustez | 6 | 8 |
| 3 | Madurez del producto | 5 | 5 |
| 4 | Calidad de arquitectura | No verificable | 8 |
| 5 | Calidad del código | No verificable | 8 |
| 6 | Seguridad | 7 | 7 |
| 7 | Escalabilidad | No verificable | 6 |
| 8 | Rendimiento | No verificable | No verificable |
| 9 | Mantenibilidad | No verificable | 7 |
| 10 | Calidad de base de datos | No verificable | 9 |
| 11 | APIs e integraciones | 6 | 6 |
| 12 | Automatización y DevOps | No verificable | 5 |
| 13 | Calidad contable | 7 | 8 |
| 14 | Cumplimiento tributario dominicano | 6 | 7 |
| 15 | Formularios fiscales | 5 | 7 |
| 16 | Facturación electrónica | 5 | 7 |
| 17 | Emisor electrónico | 5 | 6 |
| 18 | Proveedor de servicios de facturación electrónica | No verificable | 4 |
| 19 | Adaptación al mercado dominicano | 7 | 8 |
| 20 | Preparación comercial | 4 | 4 |
|  | **Global** | **5.8** | **6.7** |

### 20.3 Diagnóstico final

Virtex tiene una base fiscal seria: modela bien los comprobantes, los impuestos y las retenciones del país, contabiliza correctamente y habla con la DGII con el protocolo correcto, al menos frente a un simulador. Lo que lo separa del mercado no es la arquitectura, sino flujos de uso que se rompen en casos comunes: comprar a un informal, pagar un servicio en el exterior, exportar, vender con crédito fiscal en caja u operar en dólares. Varios de esos fallos no se ven en pantalla, y eso los hace más peligrosos que un error visible.

### 20.4 Clasificación comercial final: **MVP EN DESARROLLO**

- **No es un PROTOTIPO.** Los flujos centrales funcionan de punta a punta, con datos consistentes, asientos correctos y recuperación automática tras una caída.
- **No es COMERCIALIZABLE CON LIMITACIONES.** Hay un impedimento crítico abierto (QA-01) y seis altos, tres de los cuales cambian lo que se declara o lo que recibe el cliente (QA-02, QA-03 y QA-06). La regla 20 del encargo impide declararlo listo así.
- **Qué lo cambia.** Pasa a COMERCIALIZABLE CON LIMITACIONES cuando la Fase 1 esté completa y sus casos se acepten en TesteCF.
- **Listo no es autorizado.** Aun después de la Fase 1, cada empresa cliente debe solicitar y obtener ante la DGII su autorización como emisor electrónico, y ofrecer la emisión a terceros exige la autorización como proveedor de servicios.

## 21. Conclusión y dictamen

La prueba de uso confirma la base que vio la auditoría de código y le pone números. El servidor no falló ni una vez en 5,838 peticiones, los asientos cuadran en pesos, las retenciones vigentes se imponen y el intercambio con el simulador de la DGII funciona de punta a punta, incluida la recuperación tras una caída.

También muestra lo que el código no dejaba ver. La aplicación deja crear documentos que luego no puede transmitir, y no avisa cuando el POS falla. Lleva a las declaraciones importes en dólares como si fueran pesos, y permite que una nota de crédito sobre una factura rechazada rebaje el ITBIS. Y no existen los tres e-CF que una empresa emite cuando compra.

**Dictamen.** Virtex no está listo para comercializarse como software de facturación electrónica en la República Dominicana. Su clasificación es MVP EN DESARROLLO, con una base técnica sólida. Con la Fase 1 completa y sus casos aceptados en TesteCF pasaría a COMERCIALIZABLE CON LIMITACIONES, y las limitaciones serían las de la Fase 2. Ese cambio no lo autoriza a operar: cada cliente necesita su autorización como emisor electrónico, y ofrecer la emisión a terceros exige la de proveedor de servicios.

**Límites del dictamen.** Todo el intercambio fue con un simulador escrito para esta prueba, no con la DGII. El certificado era autofirmado, y hubo un solo usuario y una sola instancia. Lo que no se pudo comprobar figura como no verificable; en ningún caso se supuso que funciona.

## 22. Fuentes

Consultadas el 19-dic-2026. Las copias del repositorio están en `docs/fiscal/do-republica-dominicana/`, con sus sumas en `SHA256SUMS.txt`.

**Leyes, reglamentos y normas**

- [Ley 32-23 de Facturación Electrónica](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Otras%20Leyes%20de%20Inter%C3%A9s/32-23.pdf), arts. 2 y 37
- [Decreto 587-24, reglamento de la Ley 32-23](https://dgii.gov.do/legislacion/decretos/Documents/2024/Decreto587-24.pdf), arts. 40-43
- [Ley 11-92, Código Tributario](https://dgii.gov.do/legislacion/leyesTributarias/Documents/Codigo%20Tributario%20y%20Leyes%20que%20lo%20modifican%20y%20complementan/11-92.pdf), arts. 293, 297 y 314
- Ley 30-26 de medidas pro-crecimiento y simplificación fiscal, 18-jun-2026: sin enlace oficial descargable; copia en `09-normativa-complementaria/`
- [Reglamento 293-11 del ITBIS](https://dgii.gov.do/legislacion/reglamentos/Documents/2011/293-11.pdf)
- Decreto 139-98, Reglamento del Impuesto sobre la Renta, arts. 108-109: sin enlace verificado
- [NG 01-20, emisión y uso de e-CF](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma01-20.pdf), y [NG 10-21, certificación de proveedores de facturación electrónica](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma10-21.pdf)
- [NG 02-05](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20%28ITBIS%29/norma02-05.pdf) y [NG 02-2026](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Impuesto%20sobre%20Transferencias%20de%20Bienes%20Industrializados%20y%20Servicios%20%28ITBIS%29/Norma02-26.pdf), retenciones de ITBIS
- NG 07-2018 y NG 05-2019, formatos de envío de datos: copias de las herramientas oficiales en `10-formatos-envio/`
- [Aviso 14-25](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2025/14-25.pdf) y [Aviso 06-26](https://dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2026/06-26.pdf), plazos de implementación de la facturación electrónica
- Ley 87-01 del Sistema Dominicano de Seguridad Social: sin enlace verificado

**Documentación técnica de la DGII**

- [Formato e-CF v1.0](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Formatos%20XML/Formato%20Comprobante%20Fiscal%20Electr%C3%B3nico%20%28e-CF%29%20V1.0.pdf)
- [Informe Técnico e-CF v1.0](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Informe%20T%C3%A9cnico%20e-CF%20v1.0.pdf)
- [Instructivo de Contingencia de FE](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Instructivos%20sobre%20Facturaci%C3%B3n%20Electr%C3%B3nica/Instructivo%20de%20Contingencia%20de%20FE.pdf)
- [Representación Impresa, modelos ilustrativos](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Informe%20y%20Descripci%C3%B3n%20T%C3%A9cnica/Representaci%C3%B3n%20Impresa%20%28Modelos%20ilustrativos%29.pdf)
- [Proceso de Certificación para ser Emisor Electrónico](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Documentaciones%20Proceso%20de%20Certificaci%C3%B3n%20FE/Proceso%20de%20Certificacion%20para%20ser%20Emisor%20Electronico.pdf), pasos 2 a 11
- Esquemas XSD v1.0 de e-CF, RFCE, ARECF, ACECF y ANECF: copias en `05-xsd/`

**Instructivos y consultas**

- [Instructivo de llenado y envío del 606](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/4-LlenadoyEnvioFormato606.pdf)
- [Instructivo de llenado y remisión del 609](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/8-Instructivo%20Llenado%20y%20Remisi%C3%B3n%20del%20Formato%20de%20Env%C3%ADo%20de%20Pagos%20por%20Servicios%20al%20Exterior%20%28609%29.pdf)
- [Consulta técnica 23-2023, reporte de pagos en dólares](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202023/Febrero/Consulta%2023-Reporte%20pagos%20en%20d%C3%B3lares.pdf)
- [Consulta técnica 23 de septiembre de 2025, declaración IR-18](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202025/Septiembre/Consulta%2023-Declaraci%C3%B3n%20IR-18.pdf)

**Contexto**

- [Listín Diario, 2-dic-2026: nuevos plazos de facturación electrónica en el primer trimestre de 2027](https://listindiario.com/economia/20261202/nuevos-plazos-facturacion-electronica-seran-anunciados-primer-trimestre-2027_932330.html)
- [OWASP Top 10, 2021](https://owasp.org/Top10/)

**Evidencia de la prueba**

- Las 77 figuras de este informe.
- Los archivos descargados de cada declaración, el registro de peticiones del simulador y las consultas a la base `virtex_qa` quedaron en el entorno temporal de la prueba. Los datos que sostienen cada hallazgo están transcritos en el texto.
