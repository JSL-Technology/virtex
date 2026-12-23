# Correcciones a la auditoría y a la QA de facturación electrónica RD (23-dic-2026)

Responde, hallazgo por hallazgo, a los dos informes hechos sobre `c99e9b32`:

- [Auditoría integral del 18-dic-2026](../2026-12-18-auditoria-integral-fe-RD-c99e9b32/INFORME.md): R-01 a R-24.
- [QA en ejecución del 19-dic-2026](../2026-12-19-qa-fe-RD-c99e9b32/INFORME.md): QA-01 a QA-28 (no hay QA-08 ni QA-09).

> **Conclusión: el producto sigue sin estar listo para facturar en producción.** Todo lo que se podía
> corregir en el código está corregido y probado. Lo que falta depende de terceros o de quien
> administra la empresa: ningún comprobante de Virtex ha sido aceptado por la DGII (R-01), y siguen
> abiertos los demás puntos de la sección 5.

## 1. Resultado

Son 49 hallazgos distintos: R-02 y QA-01 describen el mismo.

| Estado | Cuántos | Cuáles |
|---|---|---|
| Corregido y probado | 42 | QA-01 a QA-07, QA-10 a QA-28; R-02, R-03, R-05 a R-07, R-09 a R-12, R-16, R-18 a R-24 |
| Hecho en el repositorio; falta aplicarlo o medirlo fuera | 3 | R-04, R-14, R-15 |
| Depende de terceros o de una decisión de la empresa | 4 | R-01, R-08, R-13, R-17 |

Cinco hallazgos corregidos dejan además una parte que el código no puede cerrar: R-10 (prevalidación oficial), R-11 (percepción, sin reglamento), R-16 (Azul, CardNet y bancos), R-19 (la norma de la dispensa) y R-20 (avisos aceptados con fecha de revisión). Están en la sección 5.

### Cómo leer las pruebas

- «Antes» es el resultado de la misma prueba sobre el código anterior; «después», sobre el corregido. El mensaje de cada commit cita las dos cifras.
- **La DGII de estas pruebas es un simulador local**, el mismo de la QA. Valida contra los XSD oficiales y verifica la firma, pero sus respuestas no son de la DGII.
- AWS también es simulado (moto) y la red lenta de R-15 la produce un retransmisor local.
- Las rutas de los archivos son relativas a `apps/backend/api/src/app/` si no empiezan por `apps/`, `libs/`, `tools/`, `docs/` o `deploy/`.

## 2. Hallazgos de la auditoría

| ID | Qué se hizo | Commits | Prueba principal |
|---|---|---|---|
| R-01 | **Abierto.** El protocolo de certificación se puede ejecutar por completo (`docs/operacion/protocolo-certificacion-ecf.md`); falta el certificado digital de un contribuyente. | — | — |
| R-02 | Ver QA-01. | `50f330cd` `29a42756` `caef933a` | — |
| R-03 | La contingencia se declara, se termina y se reemplaza desde la web y desde la caja, con los plazos de 15, 30 días y 72 horas a la vista. Al preparar la pantalla salieron defectos del servidor: el rechazo de un reemplazo invalidaba el papel, y durante la contingencia una nota salía electrónica. | `07a72b36` `c66cb41e` | `contingency-cycle.integration.spec.ts` recorre el ciclo entero |
| R-04 | Versiones con etiqueta firmada, notas y CI en verde; tres rulesets listos para aplicar; la versión que corre se ve en la aplicación. Volver a la versión anterior estaba documentado y **no funcionaba**: ahora CI la ejecuta sobre el esquema nuevo. **Falta** que un administrador aplique los rulesets. | `abf49c91` | `npm run verify:previous-version`: antes fallaban 4 comprobaciones; después pasan 9 |
| R-05 | Una caja autorizada firma el e-CF sin conexión, lo imprime y lo envía al volver la red, dentro de las 72 horas (Decreto 587-24, art. 40). La clave viaja cifrada para ese dispositivo y solo vive en memoria. | `d0bf6eab` `bdd40f5e` `39d3f4c9` `5e448df8` `5c81b07e` `6ddc9e98` | `offline-signing.integration.spec.ts`, `offline-documents.integration.spec.ts` |
| R-06 | Una empresa con comprobantes en conservación no se borra: exige excepción y motivo, y queda registro. `TRUNCATE` se rechaza. Puede descargar su archivo fiscal, con cada XML firmado, su acuse y sus huellas. | `eef6faf3` | `database/fiscal-record-retention.integration.spec.ts`: 8 fallos antes, 11 en verde después |
| R-07 | El estado del producto se escribe desde el código, y CI falla si un documento vivo cita una ruta que no existe. | `af0b2894` | 138 rutas inexistentes antes, ninguna después |
| R-08 | **Abierto.** Licencia y visibilidad del repositorio las decide su dueño. | — | — |
| R-09 | Tras una caída, lo pendiente sale en orden de emisión: primero un lote de prueba de 3, y con el primer veredicto el resto a ritmo. | `8e5d0752` | `einvoicing/services/fiscal-submission.recovery.spec.ts` |
| R-10 | Los archivos se escriben como los escribe la herramienta de la DGII, leído de sus macros. El IT-1 admite lo que solo tiene el contribuyente (saldo a favor, retenciones de tarjeta, ITBIS de aduanas). | `48d0a411` | `markets/do/returns/returns.spec.ts`: 19 fallos antes |
| R-11 | Alquileres (15 %) y servicios técnicos (3 %) con su régimen y su fecha; proveedores y empresas en el RST, con el borrador de RS1 a RS4; ITBIS llevado al costo. | `5accda5c` `a34f5061` | 42 fallos antes, 0 después |
| R-12 | Balance y resultados probados contra dos años de libros sumados a mano. La prueba encontró tres errores de cálculo (sección 4). | `b3ccebd8` | `financial-reporting/financial-statements.integration.spec.ts`: 5 de 18 fallaban |
| R-13 | **Abierto.** Una prueba de penetración la hace un tercero. | — | — |
| R-14 | Infraestructura en AWS como código, en dos regiones, y un simulacro semanal que pierde la base en plena venta y la recupera. **Nunca se ha aplicado en una cuenta real.** | `40865fcf` `c0a2330b` `5b5e0e94` `450ee4be` `7537f936` `70e9340e` | Simulacro en CI: 8,3 s de escrituras perdidas y 17,8 s hasta que la API responde, con una base de 33 MB |
| R-15 | Causa explicada y corregida: ver la sección 6. **Falta** medir en un entorno como el de producción. | `2bba8342` `d6a333aa` `fc3451c1` `0f2e6014` | `npm run verify:load`, ahora en CI |
| R-16 | API pública con contrato OpenAPI, claves con permisos, caducidad y rotación, y webhooks firmados con reintentos de 72 horas. **Faltan** Azul, CardNet y los bancos: dependen de un contrato. | `e1ed64b0` `b3c8bb4e` `911a7612` `784df47d` | `npm run verify:public-api`, como dueño y como `virtex_app` |
| R-17 | **Abierto.** El nivel de servicio y la mesa de ayuda son un compromiso comercial. | — | — |
| R-18 | Anular un rango ya no retiene la base mientras la DGII responde. De paso se corrigió un defecto más grave: podía repetirse un e-NCF ya emitido. | `6b8b5472` | `einvoicing/regimes/do/dgii-range-void.integration.spec.ts` |
| R-19 | Cada empresa decide si aplica la dispensa del 607 y el 608, y el sistema cita en qué se apoya. | `c83ce55e` | `markets/do/returns/returns.spec.ts`: 8 fallos antes |
| R-20 | Sin avisos críticos ni sin justificar, y revisión diaria. La librería de correo, que traía 169 paquetes, se retiró. | `1db96188` | `npm run verify:dependency-advisories` |
| R-21 | Los servicios que la DGII no publica en certificación no se piden; la hora de firma nunca se inventa; `IndicadorMontoGravado` queda garantizado. | `cb377720` | 6 de 6 fallaban antes |
| R-22 | Queda un solo método de costo, el que se calcula. El IR-2 y el IR-1 avisan de que la ley pide UEPS o una autorización (Código Tributario, art. 303). | `c9aa6a81` | 3 fallos antes |
| R-23 | Se rechaza todo XML externo con `DOCTYPE` o entidades, antes de leerlo. | `5063a4f1` | `einvoicing/regimes/do/dgii-receptor.integration.spec.ts` |
| R-24 | Un solo motor de procesos. Se cerraron dos defectos: solicitudes atascadas al cambiar una política y dos personas decidiendo el mismo paso. | `e24ecfee` | `workflows/approval-flow.spec.ts` |

## 3. Hallazgos de la QA

| ID | Qué se hizo | Commits | Prueba principal | Figura |
|---|---|---|---|---|
| QA-01 | La factura de proveedor emite E41, E43 y E47: se numera, se firma, se envía y se corrige como cualquier e-CF. | `50f330cd` `29a42756` `caef933a` | `accounts-payable/self-issued-bill.rules.spec.ts`; 21 fallos antes en la web | 1 |
| QA-02 | Cada documento en divisa se declara en pesos a la tasa con que se registró, en 606, 607, 609, IT-1 e IR-17. | `04ff1b62` | `compliance/dgii-reports.integration.spec.ts`: 4 fallos antes | |
| QA-03 | No se emite una nota sobre un e-CF rechazado, y el IT-1 no la resta. | `e7c3afe5` | `invoices/notes-on-rejected-document.spec.ts` | |
| QA-04 | El comprador extranjero viaja con su documento y su país en el e-CF 46 y en el 607. | `66a4529c` | `einvoicing/regimes/do/dgii-foreign-buyer.spec.ts` | |
| QA-05 | El e-CF se valida entero **antes** de tomar un número. Lo que la DGII nunca recibió se corrige con el mismo número o se retira. | `6c52cba2` | `einvoicing/services/fiscal-preflight.integration.spec.ts` | 11 |
| QA-06 | El E31 de la caja lleva el vencimiento de su secuencia, y el diario de la caja muestra su estado. | `adc770f3` | `pos/pos-sale-fiscal-document.spec.ts` | 24 |
| QA-07 | Las direcciones del receptor ya no repiten el prefijo. | `b73634fb` | `einvoicing/regimes/do/dgii-receptor.integration.spec.ts` | 20 |
| QA-10 | Las retenciones se proponen con la norma que las obliga; cambiarlas pide un motivo. | `8d0e5d5b` `caef933a` | `accounts-payable/accounts-payable.spec.ts`: 10 fallos antes | 2 |
| QA-11 | Tasa de ITBIS por línea, y un solo cálculo en el servidor para crear, corregir y previsualizar. | `8d0e5d5b` `caef933a` | la misma | 2 |
| QA-12 | El comodín del administrador vale en todas partes: hay un solo comparador de permisos, y CI impide otro. | `bff43a24` | `npm run verify:permission-matcher` | |
| QA-13 | La dispensa se decide antes de construir el archivo, y solo se dice «recibido» de lo aceptado. | `c83ce55e` | `compliance/returns/returns.service.spec.ts` | 13 |
| QA-14 | El IT-1 separa aceptado, pendiente y no recibido, y mide cada causa de la diferencia de ITBIS. | `e7c3afe5` | `markets/do/returns/itbis-it1.spec.ts` | |
| QA-15 | Pantalla para anular números sin usar (ANECF), también de rangos retirados. | `ea7795af` | `einvoicing/regimes/do/dgii-range-void.integration.spec.ts` | 18 y 19 |
| QA-16 | Aceptar o rechazar un e-CF recibido, con su envío al proveedor y copia a la DGII; y ver lo que respondió el comprador. | `97e7ba7f` | `einvoicing/regimes/do/dgii-event-xml.spec.ts`; 26 fallos antes | 4 y 5 |
| QA-17 | Registrar desde un recibido trae líneas, tasas y proveedor. Lo leído del XML dice «Del documento». | `9f580583` | `accounts-payable/received-bills.integration.spec.ts`; 15 fallos antes | 3 y 6 |
| QA-18 | La tarjeta de la autoridad muestra si responde, lo pendiente y el plazo de 72 horas. | `07a72b36` `c66cb41e` | `einvoicing/services/fiscal-contingency.integration.spec.ts` | 16 |
| QA-19 | Un 401 renueva el token y repite el envío. Solo es contingencia que la DGII no responda. | `b22826fa` `154614fc` | `einvoicing/regimes/do/dgii-session.spec.ts` | |
| QA-20 | Un comprobante rechazado dice «Sin validez fiscal» y ofrece un solo camino. | `796a7c3b` `e7c3afe5` `301f7771` | `invoices/invoice-list-fiscal-validity.spec.ts` | 9 y 10 |
| QA-21 | El impreso lleva la denominación oficial de cada tipo (Informe Técnico e-CF, §18.2.1). | `f56b24d6` | `invoices/services/invoice-renderer.service.spec.ts` | 8 |
| QA-22 | El campo 8 del 609 es el documento del proveedor. | `bee039f5` | `markets/do/returns/returns.spec.ts` | |
| QA-23 | Sin claves, nombres internos ni UUID en pantalla. El verificador de textos encontraba 449 problemas en el catálogo anterior; en este, ninguno. | `b5aef577` `f77f87ae` | `npm run i18n:verify` | 20 |
| QA-24 | Los códigos internos de NG 02-05 no se muestran; los de la DGII, sí. | `b5aef577` | `markets/fiscal-fields.spec.ts` | |
| QA-25 | Un aviso por causa, con cuántas veces y desde cuándo, separado de lo que dijo la DGII. | `a009dd8b` | `einvoicing/services/fiscal-submission-notices.spec.ts`: 4 de 4 fallaban | 11 |
| QA-26 | «Hoy» y los vencimientos, en el calendario de la empresa. El mismo error estaba en 14 sitios. | `256ceb51` `965e9d74` | `npm run verify:server-calendar` | |
| QA-27 | La etiqueta 02 del 606 es la publicada por la DGII. | `b5aef577` | `markets/fiscal-fields.spec.ts` | 2 |
| QA-28 | Los textos del país se cambian de una vez: 31 avisos de traducción en la consola antes, ninguno después. | `560a9381` | `apps/core/client-web/src/app/core/i18n/regional-locale.effect.spec.ts` | |

Además, a petición posterior, los mensajes de la DGII se muestran en el idioma de quien lee, con el texto original al lado y su fuente (`c23c0601`) (figura 12).

## 4. Defectos que no estaban en los informes

Aparecieron al corregir, al medir o al recorrer la aplicación. Los que afectaban a un comprobante o a una declaración:

| Qué pasaba | Commit |
|---|---|
| Al pedir otra vez la anulación de un tramo ya declarado, la siguiente factura repetía un e-NCF emitido | `6b8b5472` |
| Al restaurar una copia de la base se volvían a emitir los números de los minutos perdidos | `40865fcf` |
| Al quitar una línea, 14 formularios seguían mostrando la quitada: se emitía algo distinto de lo que se leía | `af11fbb2` |
| Un comprobante reemitido salía minutos después, y su primer envío se descartaba sin aviso | `4af29d4f` |
| No se retenía el 100 % del ITBIS en bienes comprados con comprobante de compras (NG 05-19, art. 7) | `8d0e5d5b` |
| Un descuento de línea o global de un e-CF recibido se perdía: la compra entraba por más de lo facturado | `9f580583` |
| El IT-1 deducía dos veces el ITBIS de una compra a crédito pagada con retención en un mes posterior | `a34f5061` |
| Cualquier contribuyente con certificado podía responder por el comprador de una factura | `97e7ba7f` |
| Durante la contingencia, la nota sobre un e-CF salía electrónica, que es lo que no se podía emitir | `07a72b36` |
| Una venta de caja con devoluciones se podía anular: mercancía y dinero volvían dos veces | `07a72b36` |
| La caja redondeaba distinto que el servidor: 400 de cada 100.000 precios no se podían vender | `95f90b81` |
| Dos empresas en un mismo equipo compartían tickets, números reservados y ventas sin enviar | `5e448df8` |
| Un comprobante ya impreso volvía como libre y se habría impreso dos veces | `5e448df8` |
| El QR de la caja medía menos de los 22 mm que pide la DGII | `6ddc9e98` |

Los que afectaban a la contabilidad, a la seguridad o al servicio:

| Qué pasaba | Commit |
|---|---|
| La consolidación sumaba los gastos financieros como ingreso; el saldo en divisa a una fecha ignoraba empresa, estado y fecha; el impuesto sobre la renta no tenía cuenta ni línea | `b3ccebd8` |
| Venta, factura, nota y devolución se bloqueaban entre sí: de 80 documentos cruzados se perdían 45 | `d6a333aa` |
| 25 peticiones simultáneas detenían la API para todas las empresas | `b3c8bb4e` |
| Detrás de un proxy, cualquiera elegía la dirección que veían los límites de inicio de sesión | `0c9f2caa` |
| Una dirección interna escrita en IPv6 pasaba el filtro de los webhooks | `911a7612` |
| Las migraciones exigían un superusuario: no se podía instalar en un PostgreSQL gestionado | `40865fcf` |
| Cada despliegue cortaba las peticiones en curso, y una pestaña abierta dejaba de responder | `e6437e5b` `ccfea055` |
| Quince variables de configuración se leían sin validar | `df1d8ac8` |
| En producción, el PDF de una factura podía no imprimirse a veces | `7537f936` |

Y los últimos, encontrados al repasar las propias correcciones:

| Qué pasaba | Commit |
|---|---|
| El IT-1 no contaba las retenciones que un cliente hacía este mes sobre facturas de meses anteriores (casillas 29 y 31) | `435be64a` |
| Una empresa que ya emite e-CF podía registrar una compra con un B11 en papel, sin contingencia | `d808a7d7` |
| Un e-CF subido o recibido por correo a nombre de otra empresa se registraba como compra propia | `99ee3ac9` |
| «Documentos recibidos» mostraba los 500 más recientes sin decir que había más; los pendientes más antiguos no aparecían | `c3265e7b` |
| Cuatro listas de compras decían «true» en lugar de explicar que no se pudieron cargar | `c3265e7b` |
| Decidir una tarea de un proceso mientras otra persona lo cancelaba podía bloquear a las dos | `7adbdb04` |
| El proveedor creado desde una factura leída perdía su documento de identidad | `21d6a641` |
| El XML de un e-CF adjunto a mano o llegado por correo solo se leía si la empresa tenía contratada la IA, que no hace falta: los datos están en el XML (figura 6) | `f7d97a79` |
| Nueve tablas, entre ellas el calendario de declaraciones, podían quedar reducidas a una línea y no se podían usar (figuras 14 y 15) | `92730750` |
| Al recorrer Configuración con el teclado, el marco se desplazaba y dejaba fuera el título y el botón de cerrar | `92730750` |
| En la factura impresa, las cabeceras numéricas no caían sobre su columna (figura 8) | `317e35ce` |
| Una factura rechazada destacaba «Registrar cobro» por encima de corregirla (figura 9) | `301f7771` |
| La lista de facturas tachaba las notas de crédito vigentes, como si estuvieran anuladas (figura 10) | `8eac4e70` |
| Ocho pantallas mostraban el código del país («DO») en lugar de su nombre | `f77f87ae` |
| «RD$1.000 millones», en la ayuda de la retención al exterior, se lee en el país como un millón: el punto es el signo decimal | `bfdeabe5` |
| Dos controles de CI podían fallar sin que nada estuviera mal: uno contaba como consultas de una venta las de los trabajos programados, y otro se bloqueaba con las demás pruebas | `a6ffb419` `87a15059` |

## 5. Lo que queda y quién lo puede cerrar

| ID | Qué falta | Quién | Qué hay preparado |
|---|---|---|---|
| R-01 | Certificado digital de un contribuyente y certificación como emisor ante la DGII. **Hasta entonces no se puede facturar con efecto legal.** | La empresa emisora | `docs/operacion/certificacion-emisor-ecf-RD.md`, `docs/operacion/protocolo-certificacion-ecf.md` |
| R-10 | Pasar 606, 607, 608, 609 y 623 por el prevalidador oficial, con datos reales | Una empresa piloto | Los archivos que genera el producto |
| R-04 | Aplicar los rulesets, nombrar revisores de `production-release` y publicar la primera versión | Administrador del repositorio | `tools/ci/apply-rulesets.sh`, `docs/operacion/gobierno-de-main.md` |
| R-08 | Hacer privado el repositorio o ponerle licencia. Hoy es público y contiene estas auditorías | Dueño del repositorio | — |
| R-13 | Prueba de penetración de la web, la API y la caja, y nueva prueba tras corregir | Una firma externa | — |
| R-14 | Aplicar la infraestructura en cuentas reales y repetir allí la recuperación | Quien opere el servicio | `deploy/terraform/README.md`, `docs/operacion/recuperacion-ante-desastres.md` |
| R-15 | Medir en un entorno como el de producción | Quien opere el servicio | `npm run measure:pos-capacity` |
| R-16 | Cobro con Azul o CardNet y conexión con bancos | La empresa, con sus contratos | — |
| R-11 | Percepción de ITBIS a importadores informales (art. 354-1) | Pendiente del reglamento | — |
| R-19 | La dispensa del 607 y el 608 se apoya en una respuesta de la DGII, no en una norma | La DGII | Cada empresa puede desactivarla |
| R-17 | Nivel de servicio, canales y horarios de soporte | Dirección | — |

## 6. Rendimiento de la caja (R-15)

La auditoría midió 8,1 ventas por segundo con una caja y 9,5 con cuatro, sin explicación. La causa eran tres cosas:

1. **Consultas de más.** Cada venta hacía 145 consultas a la base. Ahora hace 102, y `npm run verify:load` falla en CI si pasan de 115.
2. **El número fiscal retenido demasiado tiempo.** Mientras una venta tiene su e-NCF en la mano, las demás ventas de esa empresa esperan. Durante esa espera se hacían 83 consultas; ahora, 45.
3. **Bloqueos cruzados.** Con documentos distintos sobre los mismos productos se perdían 45 de 80. Ahora terminan los 80.

Medido en una sola máquina (4 procesadores, compartidos con PostgreSQL y Redis), con 6 cajas por instancia y ventas con e-CF:

| Ventas por segundo | 1 instancia | 3 instancias |
|---|---|---|
| Una empresa por instancia, base en la misma máquina | 8,6 antes; 9 a 10 después | 22 antes; 18 a 24 después |
| Una empresa por instancia, red emulada de 0,9 ms | 4,2 antes; 6 a 7 después | 12 antes; 17 a 19 después |
| Una sola empresa, base en la misma máquina | 11 antes; 7 a 12 después | 10 antes; 7 a 12 después |
| Una sola empresa, red emulada de 0,9 ms | 4,8 antes; 6,5 a 7 después | 4,7 antes; 6 a 8 después |

Qué dicen estas cifras:

- **Con la base en la misma máquina, el cambio no se distingue del ruido** de una medición a otra. Con la red de por medio, que es lo normal en producción, se vende entre un 35 % y un 70 % más.
- **Añadir instancias sirve para atender a más empresas**, no para que una sola venda más rápido: sus ventas pasan de una en una por su secuencia fiscal.
- Como referencia, 100 cajas de una empresa que cobran una vez por minuto son 1,7 ventas por segundo.
- **No son cifras de producción.** Dimensionar pide repetir `npm run measure:pos-capacity` allí. El procedimiento está en `docs/operacion/despliegue-y-monitoreo.md`.

En todas las corridas hubo tantos números fiscales distintos como ventas.

## 7. Límites que conviene conocer

**Fiscales**

- Un E41 aceptado no se puede anular. Su corrección es un E34 que emite el comprador, y el producto no lo hace todavía.
- Una contingencia que empezó hace más de 15 días ya no se puede registrar.
- No se encontró una fuente oficial que diga tres cosas: qué número cita una nota tras reemplazar un comprobante en papel (el producto cita el de papel); cómo refleja el 607 una retención hecha en un mes posterior (el 607 no cambia y el IT-1 la cuenta en el mes en que se hace); y si se aceptan anulaciones de números de un rango vencido.
- Una anulación repetida tras un corte puede rechazarse aunque la primera hubiera entrado.
- El inventario solo se valora por costo promedio. Dejar el método UEPS pide autorización de la DGII (Código Tributario, art. 303).
- El balance y el estado de resultados no muestran el año anterior en columnas.

**Caja sin conexión**

- La caja no se puede recargar sin red, por diseño: la clave solo vive en memoria.
- Quien controle el equipo de una caja autorizada podría firmar mientras dure su autorización. Se revoca desde la web, y el riesgo está descrito en `docs/pos.md`.
- Una venta hecha sin red en un período que se cierra mientras tanto espera a que se reabra.

**Integraciones**

- Los webhooks se entregan al menos una vez y sin orden garantizado.
- La API pública no cubre compras, contabilidad, notas de crédito ni cobros.

**Operación**

- Antes de volver a una versión anterior, las cajas que firman sin conexión deben enviar lo pendiente.
- El simulacro de recuperación mide el procedimiento con una base pequeña, no el tiempo en producción.
- Tras restaurar una copia, los comprobantes emitidos en los minutos perdidos no se importan desde una pantalla.
- Quedan avisos de dependencias aceptados, con motivo y fecha de revisión, en `npm run verify:dependency-advisories`. BullMQ 6, TypeORM 1 y Angular 21 son cambios mayores sin hacer.
- `apps/core/client-web/src/environments/environment.ts` contiene una clave de Google Maps y la clave de sitio de reCAPTCHA. Son públicas por naturaleza, pero la de Maps debe limitarse por dominio en la consola de Google.

## 8. Qué nota quien ya usaba el producto

- **Emitir puede fallar antes, y es a propósito.** Un e-CF con un dato incorrecto se rechaza al emitirlo, con el motivo, en vez de gastar un número.
- **Un rechazado dice «Sin validez fiscal».** Se corrige y se emite de nuevo desde el propio documento.
- **La factura de proveedor pregunta quién emite el comprobante**, y calcula el impuesto por línea. Cambiar una retención propuesta pide un motivo.
- **Un B11, B13 o B17 en papel ya no se acepta** si la empresa emite e-CF, salvo contingencia declarada o si se emitió con otro sistema.
- **Solo hay un método de costo**, el promedio ponderado. Los otros se podían elegir y no se calculaban.
- **Una empresa con comprobantes en conservación no se puede borrar** sin una excepción motivada.
- **Una caja firma sin conexión solo si se autoriza** en «Configuración › Comprobantes fiscales».

Para quien integra o instala:

- `GET accounts-payable/received-documents` y `GET einvoicing/received` devuelven páginas (`items`, `nextCursor`), no una lista.
- Una configuración imposible detiene el arranque y dice cuál es.
- Los pasos de migración están en `CHANGELOG.md`. Para volver atrás se cambia la imagen, no el esquema (`docs/operacion/releases-y-reversion.md`).

## 9. Verificación final

Sobre el código de `301f7771`, el último que cambia el producto. Lo que se ejecutó sobre `bfdeabe5` y no se repitió, porque el cambio posterior es de una pantalla, lleva un asterisco:

| Qué | Cómo | Resultado |
|---|---|---|
| Pruebas de la API, contra PostgreSQL 16 | `npx jest -c apps/backend/api/jest.config.cts` | 6,897 en verde, 0 fallos * |
| Pruebas de la web | `npx jest -c apps/core/client-web/jest.config.cts` | 1,935 en verde |
| Pruebas de la caja | `npx jest -c apps/pos/jest.config.cts` | 152 en verde * |
| Pruebas de las librerías compartidas | un `jest` por librería de `libs/shared` | 113 en verde * |
| Controles sin base de datos | 43 órdenes `verify:*` y afines de `package.json` | 43 en verde * |
| Controles con base, como dueño | 27 órdenes | 27 en verde |
| Controles con base, como `virtex_app`, el usuario con que corre el producto | 13 órdenes | 13 en verde |
| Estilo y tipos | `npx nx run-many -t lint typecheck` | 0 errores |
| Compilación de producción | API *, web y caja * | Correctas |

Diez de las pruebas de la API necesitan además la contraseña de `virtex_app` (`APP_DB_PASSWORD`), y sin ella se omiten: se ejecutaron aparte y pasan. Ninguna prueba se desactivó para llegar a este resultado.

Los controles con base se pasaron antes de los últimos cambios, que son de texto y de pantalla. CI los repite enteros en cada envío, junto con la instalación desde cero, la actualización desde `main`, la vuelta a la versión anterior y el simulacro de recuperación. El motor de IA (`apps/ai-engine`) se prueba solo en CI, dentro de su imagen.

**En el navegador** se recorrieron de nuevo, con el código corregido: compras con E41, recibidos y su respuesta, facturas aceptadas, rechazadas y no enviadas, declaraciones, la configuración fiscal y la caja con la red cortada. Los envíos fueron siempre al simulador de la DGII.

**Lo que esta verificación no demuestra:** que la DGII acepte los comprobantes ni los archivos, cómo rinde el producto en un entorno de producción, ni que resista a un atacante. Es lo que queda abierto en la sección 5.

## 10. Figuras

Todas las respuestas de «DGII» que aparecen son del **simulador local**. Las empresas, personas y números son datos de prueba.

**Figura 1.** Factura de proveedor con su E41, emitido por la empresa: número, estado, identificador y código de seguridad. Con retención, de RD$14,750.00 quedan por pagar RD$10,625.00 (QA-01).

![Figura 1](evidencias/capturas/01-e41-aceptado.png)

**Figura 2.** Retenciones propuestas al comprar un servicio a una persona física: 100 % del ITBIS y 15 % de la renta, cada una con la norma que la obliga. Arriba, la etiqueta 02 del 606, como la publica la DGII (QA-10, QA-11, QA-27).

![Figura 2](evidencias/capturas/02-retenciones-propuestas.png)

**Figura 3.** Una compra registrada desde el e-CF recibido: lo leído del XML lleva la marca «Del documento» (QA-17).

![Figura 3](evidencias/capturas/03-registrar-desde-recibido.png)

**Figura 4.** Documentos recibidos, con lo que se respondió a cada proveedor y si DGII recibió la copia (QA-16).

![Figura 4](evidencias/capturas/04-documentos-recibidos.png)

**Figura 5.** Rechazar un e-CF recibido: el motivo es obligatorio y el texto dice qué pasa después (QA-16).

![Figura 5](evidencias/capturas/05-rechazar-recibido.png)

**Figura 6.** Un XML a nombre de otra empresa: se lee sin IA y avisa antes de guardar (`99ee3ac9`, `f7d97a79`).

![Figura 6](evidencias/capturas/06-xml-de-otra-empresa.png)

**Figura 7.** Un B11 en papel de una empresa que ya emite e-CF no se acepta, y el mensaje ofrece las tres salidas (`d808a7d7`).

![Figura 7](evidencias/capturas/07-b11-en-papel.png)

**Figura 8.** El PDF de una factura E31, con la denominación oficial y las cabeceras sobre su columna (QA-21, `317e35ce`). El archivo está en `descargas/`.

![Figura 8](evidencias/capturas/08-impreso-e31.png)

**Figura 9.** Factura rechazada: dice «Sin validez fiscal» y qué hacer con ella. Cobrarla se puede, pero ya no es la acción destacada (QA-20, `301f7771`).

![Figura 9](evidencias/capturas/09-rechazado-sin-validez.png)

**Figura 10.** La lista señala las facturas sin validez fiscal, aunque se deba su importe. La nota de crédito ya no sale tachada (QA-20, `8eac4e70`).

![Figura 10](evidencias/capturas/10-lista-de-facturas.png)

**Figura 11.** Un e-CF 46 que nunca salió hacia DGII: la causa, una sola vez, y las dos salidas: corregirlo con el mismo número o retirarlo (QA-05, QA-25).

![Figura 11](evidencias/capturas/11-no-enviado-con-motivo.png)

**Figura 12.** El mismo rechazo de la figura 9 con la interfaz en inglés: el mensaje traducido, su código y el texto original (`c23c0601`).

![Figura 12](evidencias/capturas/12-mensaje-dgii-en-ingles.png)

**Figura 13.** El 608 de diciembre: «No requerida», con el motivo y el fundamento. Se puede generar para revisarlo (QA-13, R-19).

![Figura 13](evidencias/capturas/13-608-no-requerida.png)

**Figura 14.** Antes: el calendario de declaraciones se quedaba en una línea gris bajo el texto, y los meses no se veían (`92730750`).

![Figura 14](evidencias/capturas/14-calendario-antes.png)

**Figura 15.** Después: el mismo calendario, completo.

![Figura 15](evidencias/capturas/15-calendario-despues.png)

**Figura 16.** La tarjeta de la autoridad: si responde, cuánto falta por enviar y qué documentos necesitan a una persona (QA-18).

![Figura 16](evidencias/capturas/16-tarjeta-de-la-autoridad.png)

**Figura 17.** Contingencias declaradas, con lo emitido en papel y la fecha límite para reemplazarlo (R-03).

![Figura 17](evidencias/capturas/17-contingencia-en-papel.png)

**Figura 18.** Números sin usar que se pueden anular, por tipo de comprobante (QA-15).

![Figura 18](evidencias/capturas/18-numeros-sin-usar.png)

**Figura 19.** Anular un tramo: no tiene vuelta atrás, y pide confirmarlo (QA-15).

![Figura 19](evidencias/capturas/19-anular-numeros.png)

**Figura 20.** Las direcciones del receptor sin el prefijo repetido, y el archivo fiscal descargable. El título de abajo dice el país por su nombre (QA-07, R-06, `f77f87ae`).

![Figura 20](evidencias/capturas/20-receptor-y-archivo.png)

**Figura 21.** Autorizar una caja a firmar sin conexión: se compara el código que muestra la caja (R-05).

![Figura 21](evidencias/capturas/21-autorizar-caja.png)

**Figura 22.** Plazo, reservas por tipo y cajas autorizadas, con la forma de quitarles la autorización (R-05).

![Figura 22](evidencias/capturas/22-cajas-autorizadas.png)

**Figura 23.** La caja sin conexión dice hasta cuándo puede seguir emitiendo y cuántos comprobantes le quedan (R-05).

![Figura 23](evidencias/capturas/23-caja-sin-conexion.png)

**Figura 24.** El ticket de un E31 firmado en la caja sin red, con su QR, su código y la leyenda de contingencia (R-05, QA-06).

![Figura 24](evidencias/capturas/24-ticket-e31-sin-conexion.png)

**Figura 25.** Las ventas hechas sin red, esperando salir. El E31 es el de la figura 24 (R-05).

![Figura 25](evidencias/capturas/25-ventas-por-enviar.png)

**Figura 26.** Dos cortes provocados justo después de que el servidor guardara la venta: la caja la cobró otra vez sin red. Al volver, señala cuál de las dos hay que devolver (R-05).

![Figura 26](evidencias/capturas/26-venta-registrada-dos-veces.png)
