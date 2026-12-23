# Índice de figuras y capturas

Cada figura del informe es el PNG original de `capturas/`, sin recortes ni recompresión; su SHA-256 está en `SHA256SUMS.txt`. Que cada archivo es el que se subió al documento se comprobó así: las figuras 9, 59, 62, 65, 70, 72, 73, 74 y 77 (las reemplazadas o añadidas al final) tienen el mismo SHA-256 que el activo publicado; las otras 68 coinciden con el registro de subida (nombre `figNN.png` ← ruta de la captura). Las capturas sin número de figura son pasos intermedios de las mismas pruebas.

| Figura | Captura | Pie de figura |
| --- | --- | --- |
| 1 | [`02-tras-login.png`](capturas/02-tras-login.png) | Inicio de la web tras iniciar sesión con el usuario de desarrollo en la empresa «Virtex Dev» (RNC 130456781): accesos rápidos, actividad reciente y vencimientos. |
| 2 | [`10-rnc-invalido-respuesta.png`](capturas/10-rnc-invalido-respuesta.png) | Perfil de la empresa con un RNC inválido: al guardar, el sistema lo rechaza con «El RNC no es válido para República Dominicana.» |
| 3 | [`13a-cert-clave-incorrecta.png`](capturas/13a-cert-clave-incorrecta.png) | Carga del certificado con contraseña incorrecta: «No se pudo abrir el certificado: archivo inválido o contraseña incorrecta.» |
| 4 | [`13b-cert-otro-rnc.png`](capturas/13b-cert-otro-rnc.png) | Certificado de otro contribuyente: «Este certificado es de otra empresa: «Otra Empresa SRL», RNC 101010632. El de tu empresa es 130456781.» |
| 5 | [`13c-cert-vencido.png`](capturas/13c-cert-vencido.png) | Certificado vencido: «El certificado digital venció el 19/12/2026. Carga el certificado renovado antes de emitir comprobantes electrónicos.» Debajo, el aviso de que en CerteCF la DGII no publica el directorio de receptores. |
| 6 | [`13d-cert-valido.png`](capturas/13d-cert-valido.png) | Certificado de prueba válido: «Certificado cargado y validado correctamente.» Firma QA, titular Virtex Dev SRL (RNC 130456781), vence 18/12/2027, estado Activo y Prueba. Es un certificado autofirmado, solo para pruebas. |
| 7 | [`15a-step-up.png`](capturas/15a-step-up.png) | Cambiar el ambiente fiscal pide reautenticación: «Verificación de seguridad — Acción protegida». |
| 8 | [`15b-ambiente-testecf.png`](capturas/15b-ambiente-testecf.png) | «Ambiente cambiado.»: autoridad fiscal en «Pre-certificación (TesteCF)» con el certificado «Firma QA»; las URL del receptor ya muestran el prefijo duplicado «/api/v1/api/v1/». |
| 9 | [`18-rango-desde-mayor-hasta.png`](capturas/18-rango-desde-mayor-hasta.png) | Registro de un rango con «Desde» 100 y «Hasta» 1: el sistema lo rechaza con «El número final no puede ser menor que el inicial.» |
| 10 | [`19b-rangos-registrados.png`](capturas/19b-rangos-registrados.png) | «Rango registrado.»: rangos E31, E32, E33, E34, E41, E43, E44, E45, E46 y E47 del 1 al 1,000, vigentes hasta el 31/12/2027, con autorizaciones de prueba (QA-E31…), todos «En vigor». |
| 11 | [`56a-autoridad-fiscal.png`](capturas/56a-autoridad-fiscal.png) | Tarjetas «Autoridad fiscal» (TesteCF) y «Servicios de receptor electrónico» (Activo): las URL que se piden registrar ante la administración tributaria duplican el prefijo («/api/v1/api/v1/…»). |
| 12 | [`23b-cliente-rnc-invalido-guardar.png`](capturas/23b-cliente-rnc-invalido-guardar.png) | Alta de cliente con RNC inválido: «El RNC no es válido. Revisa que esté completo y bien tecleado.» |
| 13 | [`27b-productos.png`](capturas/27b-productos.png) | Catálogo de productos de la prueba: Arroz selecto 10 lb, Laptop QA 14, Servicio de consultoría (hora) y Yogur natural 1 L. |
| 14 | [`29b-factura-e31-fiscal.png`](capturas/29b-factura-e31-fiscal.png) | Pestaña «Fiscal y cobro» de una factura de venta: comprobante «Automático: comprobante electrónico según el comprador», tipo de ingreso 01 y forma de pago; debajo, «Retenciones en la fuente». |
| 15 | [`35-e31-aceptado.png`](capturas/35-e31-aceptado.png) | E310000000001 (FAC-00000001) «Aceptado» por el simulador DGII local: «El documento tiene validez fiscal.», con identificador de la autoridad, código de seguridad y QR. |
| 16 | [`34-lista-facturas.png`](capturas/34-lista-facturas.png) | Lista de facturas: e-NCF, cliente, monto y estado de cobro («Por cobrar»), sin columna de estado ante la DGII. |
| 17 | [`59-ap-desglose.png`](capturas/59-ap-desglose.png) | Nueva factura de proveedor: las líneas no tienen tasa de ITBIS; el impuesto se escribe aparte, en «Desglose fiscal». |
| 18 | [`61a-ap-p2-retenciones-sugeridas.png`](capturas/61a-ap-p2-retenciones-sugeridas.png) | P2: honorarios de 50,000 al proveedor persona física Pedro Martínez (B0100000045). El desglose deja en 0 el ITBIS retenido y la retención de renta, sin sugerirlos; tipo «02 — Bienes y servicios para…». |
| 19 | [`61d-ap-p2-guardada.png`](capturas/61d-ap-p2-guardada.png) | P2 guardada como borrador («Factura creada con éxito.») después de escribir a mano las retenciones: ITBIS retenido 9,000.00 y renta 7,500.00 (16,500.00 en total). |
| 20 | [`64a-ap-p5-b01-profesional-sin-retencion.png`](capturas/64a-ap-p5-b01-profesional-sin-retencion.png) | P5 de servicios profesionales con B01 de Suministros Delta SRL y sin retención: el sistema la bloquea con «La retención indicada (0 / 0) no corresponde al régimen aplicable (0.3 / 0, regímenes: DO-ITBIS-30-PROF)…», que pide llenar «withholdingOverrideReason», el nombre interno del campo. |
| 21 | [`64b-ap-p5-ecf-profesional.png`](capturas/64b-ap-p5-ecf-profesional.png) | P5 con el e-CF E310000000777 de Suministros Delta SRL (20,000 + ITBIS 3,600): «Factura creada con éxito» sin retenciones (ITBIS y renta 0.00), como dispone la NG 02-2026 cuando el proveedor factura con e-CF. El campo NG 02-05 muestra el código crudo «PROFESSIONAL — Servicios profesionales liberales». |
| 22 | [`62c-ap-p3-exterior-retencion.png`](capturas/62c-ap-p3-exterior-retencion.png) | P3: Cloud Services Inc. (exterior), en USD, factura INV-2026-1201 por almacenamiento en la nube de 200, con retención de renta de 30 (15 %). |
| 23 | [`62e-ap-p3b-ncf-con-numero-factura.png`](capturas/62e-ap-p3b-ncf-con-numero-factura.png) | P3b: «INV-2026-1202» escrito en el campo NCF se rechaza con «… no tiene la forma que DGII exige para el comprobante del proveedor (format)»; el mensaje deja ver la clave «(format)». |
| 24 | [`62f-ap-p3b-b17.png`](capturas/62f-ap-p3b-b17.png) | P3b solo se acepta al teclear un B17 a mano: B1700000001 de Cloud Services Inc. por USD 100.00, concepto DIGITAL (15 %) y retención de renta de 15.00. |
| 25 | [`63c-ap-p4-sin-ncf-bloqueada.png`](capturas/63c-ap-p4-sin-ncf-bloqueada.png) | P4: compra de 2,500 a José Ramírez sin NCF, bloqueada al enviarla a aprobación con un mensaje cuyos marcadores no se reemplazan: «{{authority}} numera el comprobante del proveedor, y {{supplier}} está registrado ante ella…». |
| 26 | [`66b2-ap-pago-stepup.png`](capturas/66b2-ap-pago-stepup.png) | Pagar facturas de proveedor pide reautenticación («Verificación de seguridad»). |
| 27 | [`66c-ap-pago-registrado.png`](capturas/66c-ap-pago-registrado.png) | Pago PAY-2026-000001 registrado: RD$42,500.00 a Pedro Martínez por la B0100000045, es decir, 59,000 menos 16,500 retenidos. |
| 28 | [`52b-pos-venta-hecha.png`](capturas/52b-pos-venta-hecha.png) | POS: venta registrada con el ticket F8C46228, total RD$1,016.00, efectivo RD$1,020.00 y cambio RD$4.00. |
| 29 | [`55b-ticket-e31-error.png`](capturas/55b-ticket-e31-error.png) | Tickets de punto de venta: E310000000003 y E320000000002 aparecen como «Cobrada», sin el estado del e-CF ante la DGII. |
| 30 | [`75b-pos-rnc-invalido-resultado.png`](capturas/75b-pos-rnc-invalido-resultado.png) | POS: al cobrar a una empresa con RNC inválido, el error se muestra como la clave sin traducir «\[\[invoices.document\_type\_requires\_buyer\_tax\_id\]\]». |
| 31 | [`73a-recibidos-lista.png`](capturas/73a-recibidos-lista.png) | Documentos electrónicos recibidos: E310000000101 del RNC 101010632 por 17,700.00, «Por registrar». La fila solo ofrece «Registrar factura»: no hay acción para aceptarlo o rechazarlo comercialmente (ACECF). |
| 32 | [`73c-recibido-no-encontrado-dgii.png`](capturas/73c-recibido-no-encontrado-dgii.png) | Al registrar un e-CF recibido que el simulador DGII no tiene: «La autoridad tributaria aún no registra este comprobante. Puede que el proveedor no lo haya transmitido; vuelve a intentarlo más tarde o pídele que lo envíe.» |
| 33 | [`73d-registrar-desde-recibido-ok.png`](capturas/73d-registrar-desde-recibido-ok.png) | Factura de proveedor prellenada desde el XML recibido: la cabecera sale marcada «IA · 100 %» (NCF, fechas y forma de pago), pero la línea queda sin descripción y con precio 0; el proveedor (RNC 101010632) no existe y se ofrece registrarlo. |
| 34 | [`88-receptor-pruebas.png`](capturas/88-receptor-pruebas.png) | Pruebas con curl del receptor electrónico (salida de texto). La URL que muestra la app da 404 y la correcta devuelve un ARECF firmado (Estado 0). Rechaza la firma alterada (motivo 2), el duplicado (motivo 3), el RNC inexistente, el archivo que no es XML y el XML con entidad externa (XXE). |
| 35 | [`67a-declaraciones-lista.png`](capturas/67a-declaraciones-lista.png) | «Declaraciones fiscales» (12 formatos, año 2026): borradores mensuales, como el resumen 607 de consumo, el IT-1 y el IR-17, que se descargan por período. |
| 36 | [`68a-606-comprobar.png`](capturas/68a-606-comprobar.png) | 606 de diciembre de 2026 «Generada»: «Generado: 3 registros.», huella SHA-256 y los botones Descargar, Comprobar y Declarar presentada. |
| 37 | [`80-606-archivo.png`](capturas/80-606-archivo.png) | Archivo 606 descargado (DGII\_F\_606\_130456781\_202612): la línea del B17 trae 100.00, el monto en USD sin convertir a pesos. |
| 38 | [`69-607-comprobar.png`](capturas/69-607-comprobar.png) | 607 bloqueado: «1 comprobante(s) no cumplen lo que la herramienta de la DGII valida en cada línea del 607 (…)» por el E460000000003. |
| 39 | [`69-608-comprobar.png`](capturas/69-608-comprobar.png) | 608: «No tienes que presentar el 608 de este período: todos tus comprobantes fueron electrónicos (e-CF) y la DGII ya los recibió…» y «Generado: 0 registros.». Las opciones del selector «Tipo de anulación» son claves sin traducir («\[\[returns.do.option.tipo\_anulacion.01\]\]» y siguientes), según el texto de la página; en la captura el selector está cerrado. |
| 40 | [`69-609-comprobar.png`](capturas/69-609-comprobar.png) | 609 bloqueado: el pago al exterior se identifica por el UUID interno de la factura («25aa09f9-4266-…» (Cloud Services Inc.: 8)), no por su número. |
| 41 | [`81-609-archivo.png`](capturas/81-609-archivo.png) | Archivo 609 descargado: monto facturado 100.00 e ISR 15.00 en USD; en libros son RD$6,350.00 y RD$952.50. |
| 42 | [`70-623.png`](capturas/70-623.png) | 623: «Ninguna entidad del Estado te retuvo ISR en este año fiscal: no hay 623 que enviar…». |
| 43 | [`84-607fc-archivo.png`](capturas/84-607fc-archivo.png) | Archivo del resumen 607 de facturas de consumo, descargado. |
| 44 | [`82-it1-archivo.png`](capturas/82-it1-archivo.png) | Borrador IT-1 descargado: exportaciones de 6,000.00 en USD y notas de crédito por 47,500.00 (entre ellas la NC sobre el e-CF rechazado). Además, un aviso atribuye al redondeo la diferencia entre el ITBIS facturado (25,939.00) y la casilla 21 (17,434.00). |
| 45 | [`83-ir17-archivo.png`](capturas/83-ir17-archivo.png) | Borrador IR-17 descargado: casilla 2 (honorarios) con 50,000.00 y 7,500.00 retenidos; casilla 23 (art. 305-2, Ley 30-26) con 100.00 / 15.00 en USD sin convertir. |
| 46 | [`85-ir2-archivo.png`](capturas/85-ir2-archivo.png) | Borrador IR-2 descargado: ingresos de 581,050.00, beneficio de 169,360.00 e impuesto liquidado de 45,727.20 (27 %), tomados de los libros en RD$; incluyen la factura rechazada y la NC sobre ella. |
| 47 | [`70-anticipo-sin-datos.png`](capturas/70-anticipo-sin-datos.png) | Anticipo del ISR sin datos: el error muestra la clave interna «ingresosBrutosAnterior». |
| 48 | [`70-anticipo-con-datos.png`](capturas/70-anticipo-con-datos.png) | Anticipo con los datos del IR-2 anterior (ingresos brutos 2,500,000, impuesto 60,000, pequeña empresa, cierre en diciembre): el borrador calcula 5,000 por mes. |
| 49 | [`70-ir1.png`](capturas/70-ir1.png) | IR-1 rechazado para una sociedad: «El IR-1 es la declaración de una persona física: su RNC es su cédula de 11 dígitos, y 130456781 no lo es. Una sociedad presenta el IR-2.» |
| 50 | [`79-ir3-403.png`](capturas/79-ir3-403.png) | IR-3: «La declaración «IR-3» lleva datos que tu usuario no tiene permiso de ver (payroll:view).» |
| 51 | [`69-SUIR-comprobar.png`](capturas/69-SUIR-comprobar.png) | SUIR: el mismo error, que nombra la declaración con la clave interna «suir» (payroll:view). |
| 52 | [`70-tss.png`](capturas/70-tss.png) | Novedades TSS: el mismo error, con la clave interna «novedades» (payroll:view). |
| 53 | [`65b-ap-p2-contabilizada.png`](capturas/65b-ap-p2-contabilizada.png) | P2 enviada a aprobación («La factura se envió a aprobación.»): queda ABIERTA con saldo de 42,500.00, el total menos las retenciones. |
| 54 | [`89-asientos.png`](capturas/89-asientos.png) | Asientos de la prueba, leídos de la base (salida de texto). La venta en USD está a la tasa 63.50 y el e-CF rechazado sigue en libros, con su NC. La compra a la persona física carga 16,500.00 a retenciones por pagar. |
| 55 | [`30b-e31-emitida.png`](capturas/30b-e31-emitida.png) | E31 emitido: «Factura E310000000001 emitida.» (FAC-00000001, Comercial Alfa SRL). |
| 56 | [`33b-e32-cf-emitida.png`](capturas/33b-e32-cf-emitida.png) | E32 a consumidor final: «Factura E320000000001 emitida.», total RD$1,016.00, estado «Pendiente de envío». |
| 57 | [`40a-e44-resultado.png`](capturas/40a-e44-resultado.png) | E44 a Zona Franca Beta SRL emitido («Factura E440000000001 emitida.») con ITBIS de 8,100.00 en la línea. |
| 58 | [`45b-e44-exento.png`](capturas/45b-e44-exento.png) | E440000000002 sin ITBIS (impuesto 0.00, total RD$45,000.00): «Enviado, esperando respuesta». |
| 59 | [`41b-e45-estado.png`](capturas/41b-e45-estado.png) | E450000000001 a Ministerio de Pruebas: «Error al preparar el envío», «Se reintenta automáticamente…» y, bajo «Mensajes de DGII», un mensaje de la validación propia: «Retencion: el e-CF tipo 45 no admite retenciones». |
| 60 | [`44b-e46-resultado.png`](capturas/44b-e46-resultado.png) | E460000000001 por US$2,655.00 con ITBIS de 405.00: «Error al preparar el envío… Se reintenta automáticamente» y, bajo «Mensajes de DGII», «IndicadorFacturacion: la línea 1 lleva ITBIS, y el e-CF tipo 46 es exento o de tasa cero por definición». |
| 61 | [`47-e46-extranjero-sin-doc.png`](capturas/47-e46-extranjero-sin-doc.png) | E460000000003 a Global Trade GmbH, emitido sin la identificación fiscal del comprador extranjero. |
| 62 | [`r62-e46-mensajes-panel.png`](capturas/r62-e46-mensajes-panel.png) | El mismo E460000000003, reabierto el 19-dic-2026: sigue en «Error al preparar el envío» y el mensaje «IdentificadorExtranjero…» aparece siete veces, porque se acumula en cada reintento. |
| 63 | [`74b-anular-dialogo.png`](capturas/74b-anular-dialogo.png) | «Anular» en un e-CF que nunca llegó a la DGII: el diálogo solo ofrece «Emitir nota de crédito total» («Ante DGII, un documento fiscal emitido no se anula: se revierte con una nota de crédito.»). |
| 64 | [`57-5-estado.png`](capturas/57-5-estado.png) | E310000000005 (FAC-00000011): «Enviado, esperando respuesta… No se reenvía para no duplicarlo». El simulador DGII local lo mantiene «En Proceso». |
| 65 | [`r65-e31-rechazado-panel.png`](capturas/r65-e31-rechazado-panel.png) | E310000000004 (FAC-00000010) «Rechazado» por el simulador DGII local (rechazo forzado, código 613). La pantalla sugiere emitir una nota de crédito o un documento nuevo, y conserva el mensaje viejo «La autoridad fiscal rechazó la sesión de autenticación…». |
| 66 | [`71d-nc-rechazado-resultado.png`](capturas/71d-nc-rechazado-resultado.png) | La app emite la nota de crédito E340000000002 sobre ese e-CF rechazado («Nota de crédito E340000000002 emitida.»). |
| 67 | [`87-pdf-e31-1.png`](capturas/87-pdf-e31-1.png) | PDF del E310000000001: el título dice «FACTURA ELECTRÓNICA» en lugar del nombre del tipo de e-CF. |
| 68 | [`37b-nc-emitida.png`](capturas/37b-nc-emitida.png) | Nota de crédito E340000000001 emitida sobre FAC-00000001 (E310000000001, «Aceptado»). |
| 69 | [`39b-nd-emitida.png`](capturas/39b-nd-emitida.png) | Nota de débito E330000000001 emitida sobre FAC-00000001. |
| 70 | [`r70-e31-contingencia-panel.png`](capturas/r70-e31-contingencia-panel.png) | Repetición de la caída simulada (19-dic-2026): E310000000007 (FAC-00000013) queda «En contingencia» con «La autoridad no respondía; el documento es válido y se enviará en cuanto esté disponible.» Es el mismo estado que tuvo el E310000000006 en la primera prueba. |
| 71 | [`86-pdf-contingencia.png`](capturas/86-pdf-contingencia.png) | PDF del E310000000006 con la leyenda «e-CF emitido en modalidad de Contingencia…». |
| 72 | [`r72-autoridad-fiscal-caida.png`](capturas/r72-autoridad-fiscal-caida.png) | Tarjeta «Autoridad fiscal» durante la caída simulada: dice mostrar «el estado del intercambio con la autoridad», pero no avisa de la caída ni de los documentos en contingencia. |
| 73 | [`r73-e31-contingencia-aceptado-panel.png`](capturas/r73-e31-contingencia-aceptado-panel.png) | E310000000006 ya «Aceptado» («El documento tiene validez fiscal.»), pero sigue mostrando el mensaje viejo «No se pudo contactar a la autoridad fiscal. El documento queda pendiente y se reintenta automáticamente.» |
| 74 | [`r74-nc2-aceptada-panel.png`](capturas/r74-nc2-aceptada-panel.png) | NC E340000000002 «Aceptado» tras el 401 del simulador DGII local, con el mensaje viejo «La autoridad fiscal rechazó la sesión de autenticación. Se renueva y el documento se reintenta automáticamente.» En la base, la nota pasó de pendiente a contingencia a las 07:11:25 UTC, en el envío que recibió ese 401; se reenvió a las 07:25 y se aceptó a las 07:30. |
| 75 | [`91-ng0205-selector.png`](capturas/91-ng0205-selector.png) | Selector «Servicio sujeto a retención de ITBIS (NG 02-05)» desplegado; para que se vean las opciones se le añadió el atributo size. Las opciones PROFESSIONAL, MOVABLE\_RENTAL, SECURITY y COMMISSIONS son códigos internos sin traducir. |
| 76 | [`90-consola.png`](capturas/90-consola.png) | Consola del navegador en «Declaraciones fiscales»: avisos de traducciones que faltan («common.skip\_to\_content», «charts.types.\*») y el 403 del IR-3 por payroll:view. |
| 77 | [`r77-e46-con-identificador-panel.png`](capturas/r77-e46-con-identificador-panel.png) | E460000000002 (FAC-00000007) a Acme Imports LLC, cliente con el identificador X1234567: «Error al preparar el envío». Bajo «Mensajes de DGII», el mismo error aparece una vez por intento: «RNCComprador: el comprobante no cumple el esquema oficial de la DGII (e-CF 46 v.1.0.xsd)…», porque el valor «1234567» no tiene 9 ni 11 dígitos. La aplicación mandó los dígitos del identificador como RNC del comprador. Capturada al final de la prueba. |

## Capturas sin figura en el informe

- [`01-inicio.png`](capturas/01-inicio.png)
- [`03-menu-usuario.png`](capturas/03-menu-usuario.png)
- [`04-configuracion.png`](capturas/04-configuracion.png)
- [`06-perfil-empresa.png`](capturas/06-perfil-empresa.png)
- [`07-rnc-invalido.png`](capturas/07-rnc-invalido.png)
- [`11-perfil-guardado.png`](capturas/11-perfil-guardado.png)
- [`12-comprobantes-fiscales.png`](capturas/12-comprobantes-fiscales.png)
- [`14a-ambiente-cambio.png`](capturas/14a-ambiente-cambio.png)
- [`16-registrar-rango-form.png`](capturas/16-registrar-rango-form.png)
- [`17a-rango-desde-mayor.png`](capturas/17a-rango-desde-mayor.png)
- [`17b-rango-desde-mayor-guardar.png`](capturas/17b-rango-desde-mayor-guardar.png)
- [`19a-rango-e31-registrado.png`](capturas/19a-rango-e31-registrado.png)
- [`21-menu-ventas.png`](capturas/21-menu-ventas.png)
- [`22a-clientes.png`](capturas/22a-clientes.png)
- [`22b-nuevo-cliente.png`](capturas/22b-nuevo-cliente.png)
- [`23a-cliente-rnc-invalido.png`](capturas/23a-cliente-rnc-invalido.png)
- [`24-clientes-creados.png`](capturas/24-clientes-creados.png)
- [`26-nuevo-producto.png`](capturas/26-nuevo-producto.png)
- [`27a-producto-itbis16.png`](capturas/27a-producto-itbis16.png)
- [`28a-facturas.png`](capturas/28a-facturas.png)
- [`28b-nueva-factura.png`](capturas/28b-nueva-factura.png)
- [`29a-factura-e31-contenido.png`](capturas/29a-factura-e31-contenido.png)
- [`30a-emitir-e31-click.png`](capturas/30a-emitir-e31-click.png)
- [`31-e31-estado-dgii.png`](capturas/31-e31-estado-dgii.png)
- [`32a-e32-contenido.png`](capturas/32a-e32-contenido.png)
- [`32b-e32-emitida.png`](capturas/32b-e32-emitida.png)
- [`33a-e32-cf-fiscal.png`](capturas/33a-e32-cf-fiscal.png)
- [`36a-nc-form.png`](capturas/36a-nc-form.png)
- [`37a-nc-llena.png`](capturas/37a-nc-llena.png)
- [`38a-nd-form.png`](capturas/38a-nd-form.png)
- [`39a-nd-llena.png`](capturas/39a-nd-llena.png)
- [`40a-e44-fiscal.png`](capturas/40a-e44-fiscal.png)
- [`40b-e45-fiscal.png`](capturas/40b-e45-fiscal.png)
- [`40b-e45-resultado.png`](capturas/40b-e45-resultado.png)
- [`40c-e46-fiscal.png`](capturas/40c-e46-fiscal.png)
- [`40c-e46-resultado.png`](capturas/40c-e46-resultado.png)
- [`41a-e44-estado.png`](capturas/41a-e44-estado.png)
- [`43-tasa-usd.png`](capturas/43-tasa-usd.png)
- [`44a-e46-contenido.png`](capturas/44a-e46-contenido.png)
- [`45a-e46-tasa-cero.png`](capturas/45a-e46-tasa-cero.png)
- [`49-pdf-e31-1.png`](capturas/49-pdf-e31-1.png)
- [`50a-pos-inicio.png`](capturas/50a-pos-inicio.png)
- [`50b-pos-tras-login.png`](capturas/50b-pos-tras-login.png)
- [`51a-pos-carrito.png`](capturas/51a-pos-carrito.png)
- [`52a-pos-cobro.png`](capturas/52a-pos-cobro.png)
- [`53a-pos-ventas-turno.png`](capturas/53a-pos-ventas-turno.png)
- [`54a-pos-rnc-invalido.png`](capturas/54a-pos-rnc-invalido.png)
- [`54b-pos-ticket-print.png`](capturas/54b-pos-ticket-print.png)
- [`55a-tickets-pos.png`](capturas/55a-tickets-pos.png)
- [`55c-pos-e31-detalle.png`](capturas/55c-pos-e31-detalle.png)
- [`57-4-estado.png`](capturas/57-4-estado.png)
- [`58-ap-nueva.png`](capturas/58-ap-nueva.png)
- [`60a-ap-p1-lleno.png`](capturas/60a-ap-p1-lleno.png)
- [`60b-ap-p1-guardada.png`](capturas/60b-ap-p1-guardada.png)
- [`61b-ap-p2-guardada.png`](capturas/61b-ap-p2-guardada.png)
- [`61c-ap-p2-retenciones-manuales.png`](capturas/61c-ap-p2-retenciones-manuales.png)
- [`62a-ap-p3-exterior.png`](capturas/62a-ap-p3-exterior.png)
- [`62b-ap-p3-guardada.png`](capturas/62b-ap-p3-guardada.png)
- [`62d-ap-p3-guardada.png`](capturas/62d-ap-p3-guardada.png)
- [`62g-ap-p3-anular.png`](capturas/62g-ap-p3-anular.png)
- [`63a-ap-p4-informal-sin-ncf.png`](capturas/63a-ap-p4-informal-sin-ncf.png)
- [`63b-ap-p4-guardada.png`](capturas/63b-ap-p4-guardada.png)
- [`65a-ap-enviar-aprobacion.png`](capturas/65a-ap-enviar-aprobacion.png)
- [`66a-ap-pago-form.png`](capturas/66a-ap-pago-form.png)
- [`66b-ap-pago-confirmacion.png`](capturas/66b-ap-pago-confirmacion.png)
- [`67b-606-panel.png`](capturas/67b-606-panel.png)
- [`68b-606-descargado.png`](capturas/68b-606-descargado.png)
- [`69-609-generado.png`](capturas/69-609-generado.png)
- [`70a-ir2-panel.png`](capturas/70a-ir2-panel.png)
- [`71a-e31-rechazado.png`](capturas/71a-e31-rechazado.png)
- [`71b-nc-sobre-rechazado.png`](capturas/71b-nc-sobre-rechazado.png)
- [`72a-e31-durante-caida-dgii.png`](capturas/72a-e31-durante-caida-dgii.png)
- [`72b-autoridad-fiscal-caida.png`](capturas/72b-autoridad-fiscal-caida.png)
- [`72c-e31-contingencia-aceptado.png`](capturas/72c-e31-contingencia-aceptado.png)
- [`72d-nc2-aceptada-tras-401.png`](capturas/72d-nc2-aceptada-tras-401.png)
- [`73b-registrar-desde-recibido.png`](capturas/73b-registrar-desde-recibido.png)
- [`74a-e46-error-antes-anular.png`](capturas/74a-e46-error-antes-anular.png)
- [`75a-pos-rnc-invalido-cobrar.png`](capturas/75a-pos-rnc-invalido-cobrar.png)
- [`76-it1-panel.png`](capturas/76-it1-panel.png)
- [`77-ir17-panel.png`](capturas/77-ir17-panel.png)
- [`78-607fc-panel.png`](capturas/78-607fc-panel.png)
- [`_crop.png`](capturas/_crop.png)
- [`_pos-after-login.png`](capturas/_pos-after-login.png)
- [`_pos-now.png`](capturas/_pos-now.png)
- [`r73b-e31-contingencia-aceptado-panel.png`](capturas/r73b-e31-contingencia-aceptado-panel.png)
- [`ref-dgii-ri-03.png`](capturas/ref-dgii-ri-03.png)
- [`s08-error.png`](capturas/s08-error.png)
- [`s15-error.png`](capturas/s15-error.png)
- [`s17-error.png`](capturas/s17-error.png)
- [`s22-error.png`](capturas/s22-error.png)
- [`s50-error.png`](capturas/s50-error.png)
- [`s54-error.png`](capturas/s54-error.png)
- [`s55-error.png`](capturas/s55-error.png)
- [`s71-error.png`](capturas/s71-error.png)
