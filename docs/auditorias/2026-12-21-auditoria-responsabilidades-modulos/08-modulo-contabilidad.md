# 08. El módulo de Contabilidad, a fondo

| Campo | Valor |
|---|---|
| Alcance | Las 65 rutas y las 32 entradas de menú de Contabilidad, las 134 acciones que llevan a la API o a otra vista, las 126 rutas de la API del módulo (67 escriben) y los servicios del mayor |
| Medido sobre | `bbe84482`, 22 de diciembre de 2026. Las rutas de código son relativas a `apps/backend/api/src/app` (servidor) o a `apps/core/client-web/src/app` (cliente) |
| Empresas de prueba | «Conta33», con flujos normales, y «Conta33P», con pruebas que alteran la empresa. Son sintéticas (`QA-`), de República Dominicana, y no hubo efectos externos |
| Anexos | [Acciones de cada vista](evidencias/acciones-de-contabilidad.md) · [mapa del menú, entrada por entrada](evidencias/mapa-del-menu-de-contabilidad.md) · [salidas del cuadre](evidencias/salidas/) · [herramientas](herramientas/README.md) |
| Estado | Los 41 hallazgos están **ABIERTOS**. Este documento analiza y propone; no cambia el producto. Aparte, la auditoría visual encontró un defecto en tres formularios de este módulo (asiento, ajuste de auditoría y presupuesto), y ya está **CORREGIDO**: [V-35](09-auditoria-visual.md#v-35-lo-que-se-veía-en-una-línea-no-era-lo-que-se-guardaba) |
| Naturaleza | Dictamen técnico. Lo marcado **[PC]** debe confirmarlo un contador público autorizado o un abogado local |

**Contenido.** [1. Respuesta corta](#1-respuesta-corta) · [2. Cómo se revisó](#2-cómo-se-revisó) · [3. Cómo está
hoy](#3-cómo-está-hoy) · [4. Vista por vista](#4-vista-por-vista) · [5. Los
flujos](#5-los-flujos-de-punta-a-punta) · [6. Hallazgos](#6-hallazgos) · [7. ¿Cuadran los
números?](#7-cuadran-los-números) · [8. Arquitectura de la información](#8-arquitectura-de-la-información) · [9.
Cómo está construido](#9-cómo-está-construido-por-dentro) · [10. La
competencia](#10-cómo-lo-hace-la-competencia) · [11. Plan](#11-plan-por-fases-y-controles) · [12. Lo que está
bien](#12-lo-que-está-bien-y-hay-que-conservar) · [13. Límites](#13-límites) · [14. Fuentes](#14-fuentes)

---

## 1. Respuesta corta

**El corazón del módulo está bien construido. Las puertas de entrada no.**

Un asiento contabilizado cuadra al centavo, no se puede editar ni borrar (lo impide también la base de datos) y
se numera sin huecos. Todos los estados leen el mismo diario: al comparar 38 cuentas con la base de datos no
hubo ninguna diferencia ([sección 7](#7-cuadran-los-números)).

El problema es lo que rodea a ese corazón. Quién puede escribir en el diario, con qué tipo, con qué aprobación y
en qué cuenta depende de la puerta por la que se entra. Casi todos los defectos graves son el mismo error
repetido: **la regla correcta ya existe en el producto, pero otra puerta mira una marca, una lista o una fórmula
distinta**.

| Pregunta | Respuesta |
|---|---|
| ¿La arquitectura actual es correcta? | A medias. Es correcto que sea un solo contexto, el mayor. No lo es que esté partido en ocho carpetas sin una puerta pública: 17 carpetas ajenas entran a su interior con 110 imports ([sección 9](#9-cómo-está-construido-por-dentro)) |
| ¿Y la arquitectura de la información? | No. Son 32 entradas en una sola barra, ordenadas por tipo de ventana y no por tarea. El cierre está repartido en seis entradas y dos grupos ([sección 8](#8-arquitectura-de-la-información)) |
| ¿Los flujos? | Registrar, contabilizar y leer los estados funciona. Aprobar, corregir, cerrar, dar de baja un activo y volver de una cifra a su origen tienen cortes ([sección 5](#5-los-flujos-de-punta-a-punta)) |
| ¿Las acciones? | 20 de las 134 se ofrecen a quien la API va a rechazar, y 12 funciones contables del servidor no tienen pantalla ([c34c](capturas/c34c-funciones-contables-sin-pantalla.png)) |
| ¿Los números? | Cuadran, salvo cuando alguien elige el tipo del asiento (C-01) |

**41 hallazgos: 13 de gravedad ALTA, 20 MEDIA, 7 BAJA y 1 PREVENTIVO.** Los trece altos:

| ID | Qué pasa hoy | Qué riesgo trae |
|---|---|---|
| [C-01](#c-01-quien-llama-elige-el-tipo-del-asiento-y-los-estados-dejan-de-coincidir) | Quien registra un asiento puede marcarlo como «cierre» | Un gasto de 77,000 desapareció del estado de resultados y siguió en el balance |
| [C-02](#c-02-la-política-de-aprobación-solo-mira-dos-puertas-de-siete) | La política de aprobación se evalúa en dos puertas de siete | Asientos de 300,000 contabilizados sin el permiso que la empresa exigió |
| [C-03](#c-03-fusionar-una-cuenta-del-producto-detiene-la-facturación) | Se puede fusionar la cuenta «Clientes» | La empresa no puede volver a emitir una factura |
| [C-05](#c-05-el-control-de-presupuesto-no-ve-lo-etiquetado) | El control de presupuesto no suma lo que lleva centro de costo | Se contabilizaron 27,000 sobre un límite de 10,000 |
| [C-06](#c-06-una-casilla-cambia-el-libro-de-todos-los-informes) | Una casilla cambia el libro de todos los informes, sin aviso | La balanza pasó de 140,000 a 7,000 y siguió diciendo «cuadra» |
| [C-07](#c-07-una-fecha-mal-escrita-crea-un-ejercicio-y-bloquea-el-cierre) | Una fecha mal escrita crea un ejercicio completo | Enero de 2026 no se puede cerrar hasta cerrar 2016 |
| [C-08](#c-08-las-cuentas-de-control-aceptan-asientos-manuales) | Las cuentas de control aceptan asientos manuales | El mayor de clientes dice 63,600 y los documentos, 13,600 |
| [C-09](#c-09-el-rol-contador-no-puede-llevar-la-contabilidad) | El rol «Contador» no puede hacer el trabajo del contador | 35 de 64 pantallas contables le responden que no |
| [C-11](#c-11-dos-puertas-para-cerrar-un-mes-y-una-no-mira-los-pendientes) | Hay dos puertas para cerrar un mes | Una se niega por los pendientes; la otra cierra igual |
| [C-15](#c-15-el-libro-mayor-se-corta-en-100-líneas-sin-decirlo) | El libro mayor se corta en 100 líneas | El último saldo en pantalla y el saldo final difieren en 597,305 |
| [C-17](#c-17-el-flujo-de-efectivo-clasifica-mal-préstamos-y-compras-de-activos) **[PC]** | El flujo de efectivo pone un préstamo en operación | Una lectura equivocada de cuánto genera el negocio |
| [C-23](#c-23-la-baja-de-un-activo-anuncia-otro-resultado-y-no-se-puede-deshacer) | La baja de un activo anuncia una pérdida que en realidad es ganancia | La venta no se puede registrar, y si se registra no se deshace |
| [C-35](#c-35-el-ejercicio-siempre-va-de-enero-a-diciembre) **[PC]** | El ejercicio va siempre de enero a diciembre | Una empresa que cierra en marzo, junio o septiembre no puede llevar aquí su ejercicio |

**Por dónde empezar.** Por la fase A del [plan](#11-plan-por-fases-y-controles): lo que puede dejar cifras
equivocadas sin que nadie lo note (C-01, C-02, C-03, C-04, C-07, C-08, C-15, C-17, C-23 y C-34).

## 2. Cómo se revisó

No se dio por bueno ningún diseño por el hecho de existir. Cada punto pasó por el mismo proceso:

1. **Inventario.** Las rutas se leyeron de los manifiestos del cliente y las acciones se extrajeron
   siguiendo el código desde cada botón hasta la ruta de la API y su permiso.
2. **Prueba en vivo.** 64 de las 65 rutas (la otra es una dirección antigua) se abrieron con tres personas: propietario, contador (rol de
   fábrica) y auxiliar. Los flujos se ejecutaron con la API y el cliente reales.
3. **Contraprueba.** Se consultó la base de datos para confirmar cada cifra. Las hipótesis que no se
   sostuvieron están en [límites](#13-límites).
4. **Comparación.** Con la documentación de Odoo 18 y Business Central, con el código de ERPNext 15 y
   con las normas aplicables.
5. **Propuesta.** Cada hallazgo dice qué pasa, la evidencia, por qué está mal, cómo debería ser y
   cuándo se puede dar por resuelto.

**Gravedad**

| Nivel | Significado |
|---|---|
| **ALTA** | Puede dejar cifras equivocadas, saltarse un control o detener el negocio |
| **MEDIA** | Obliga a dar rodeos, confunde o deja una función a medias |
| **BAJA** | Molestia o deuda técnica sin efecto en las cifras |
| **PREVENTIVO** | Hoy es aceptable; dejará de serlo al crecer |

## 3. Cómo está hoy

### 3.1 En la pantalla

Contabilidad reúne 32 de las 88 entradas de menú de todo el producto (36 %), en una sola barra con cuatro
grupos: Documentos (10), Maestros (1), Análisis (12) y Configuración (9).

![El menú de hoy, con la tarea a la que pertenece cada entrada](capturas/c32a-el-menu-de-hoy.png)

*El menú de hoy, con la tarea a la que pertenece cada entrada.*

Hay además 33 rutas sin entrada de menú: formularios, documentos y herramientas a las que se llega desde otra
vista. Los manifiestos son tres: `contabilidad` (55 rutas), `contabilidad-reportes` (5) y `contabilidad-masters`
(5), todos en `core/modules/manifests/contabilidad.manifest.ts`.

### 3.2 En el servidor

| Carpeta | Archivos | Líneas | Rutas de la API | Escriben |
|---|---|---|---|---|
| `fixed-assets` | 33 | 9,462 | 30 | 14 |
| `journal-entries` | 49 | 7,652 | 32 | 21 |
| `accounting` | 47 | 6,412 | 26 | 14 |
| `chart-of-accounts` | 21 | 3,537 | 16 | 9 |
| `consolidation` | 10 | 1,864 | 5 | 2 |
| `financial-reporting` | 7 | 1,518 | 4 | 0 |
| `intercompany` | 6 | 859 | 4 | 2 |
| `dimensions` | 9 | 830 | 9 | 5 |
| **Total del módulo** | **182** | **32,134** | **126** | **67** |

Contabilidad se apoya también en `budgets`, `treasury` y `reconciliation` (módulo `finanzas`), en `taxes`,
`currencies` y `audit`, y en `compliance` (módulo `ventas`) para las declaraciones.

### 3.3 Cómo viaja un asiento

1. **Entra** por una de dos vías. Una persona lo escribe (`JournalEntriesService.create`) o un
   documento lo contabiliza (`createWithManager`, usado por facturas, compras, cobros, nómina,
   activos fijos, inventario y tesorería).
2. **Se prepara** (`prepare`): cuentas de la empresa, período abierto, dimensiones válidas, cuadre por
   libro, tasa de cambio y presupuesto.
3. **Se contabiliza** (`markPosted`): recibe su número dentro de la misma transacción.
4. **Se lee.** No hay tabla de saldos. Todo saldo es una suma sobre el diario que hace un solo
   servicio, `chart-of-accounts/account-balances.service.ts`. Por eso los estados coinciden entre sí.

La decisión del paso 4 es la mejor del módulo y conviene conservarla. El problema está en el paso 1: las dos
vías no pasan por los mismos controles.

## 4. Vista por vista

Qué hace cada vista, si está bien resuelta, por qué y cómo debería ser. Las acciones exactas, con su permiso y
la ruta de la API a la que llegan, están en [acciones de cada vista](evidencias/acciones-de-contabilidad.md).

**Bien**: hace lo que dice y hay que conservarla. **A medias**: sirve, con una carencia que obliga a rodeos.
**Mal**: engaña, falla o deja pasar algo que no debería.

### 4.1 Registrar

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Asientos** `/accounting/journal-entries` | Lista paginada con fecha, número, descripción, importes y estado; no dice el diario ni el origen. Revertir solo sale con el botón derecho | A medias | No se puede buscar ni filtrar, y es la lista más grande del sistema. Debe ser la única lista de trabajo: buscar por número, cuenta, importe o documento; filtrar por fecha, diario, estado y origen; y enseñar «Ver», «Corregir» y «Revertir» | [C-12](#c-12-asientos-y-libro-diario-son-la-misma-lista-y-ninguna-sirve-del-todo) |
| **Nuevo asiento** y **Editar** `/new`, `/:id/edit` | Un solo formulario para crear, corregir y también para consultar. Corregir un asiento contabilizado no lo reescribe: lo revierte y contabiliza otro que lo cita | A medias | La corrección es ejemplar. Pero «Guardar asiento» contabiliza en el acto, no hay borrador, no admite adjuntos y es la única vista de un asiento. Debe haber una vista de documento de solo lectura, borradores y un permiso aparte para contabilizar | [C-13](#c-13-un-asiento-solo-se-puede-ver-dentro-de-un-formulario) |
| **Importar asientos** `/import` | Vista previa y confirmación en dos pasos, con el motivo por fila | A medias | El proceso es bueno. Falla la entrada: no lee un CSV con punto y coma, calla el motivo, acepta el mismo archivo dos veces y no está en ningún menú | [C-20](#c-20-la-importación-no-lee-el-csv-del-propio-producto-y-calla-por-qué), [V-29](09-auditoria-visual.md#v-29-funciones-sin-puerta-y-puertas-sin-función) |
| **Asientos recurrentes** lista y formulario | Repite un asiento con su frecuencia; recupera fechas perdidas y no puede contabilizar dos veces | A medias | Lo contabiliza sin aprobación y sin autor, y después nadie puede revertirlo. Debe pasar por la política y dejar «Ejecutar ahora» y «Ver los asientos generados» a la vista | [C-02](#c-02-la-política-de-aprobación-solo-mira-dos-puertas-de-siete), [C-14](#c-14-un-asiento-automático-no-dice-de-qué-documento-viene) |
| **Plantillas de asiento** lista y formulario | Reparte un importe por porcentajes, al centavo | A medias | Usar la plantilla está al final del formulario que la modifica: quien solo quiere usarla entra a editarla. «Usar plantilla» debe estar en la lista y en «Nuevo asiento» | [C-27](#c-27) |

### 4.2 Consultar los libros

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Libro: diario** `/accounting/daily-journal` | La misma lista de asientos, con búsqueda y filtro de estado, y lo más nuevo primero | Mal | Un libro diario es un informe: solo lo contabilizado, en orden cronológico, con totales y listo para imprimir. Hoy mezcla pendientes y rechazados, no muestra el estado y exporta todo aunque haya un filtro. El informe correcto ya existe en la API y ninguna pantalla lo usa | [C-12](#c-12-asientos-y-libro-diario-son-la-misma-lista-y-ninguna-sirve-del-todo) |
| **Libro: mayor** `/accounting/general-ledger` | Movimientos de una cuenta en un período, con saldo inicial, corrido y final | Mal | Se corta en 100 líneas sin avisar, no lleva al asiento, no dice quién es el tercero y un mes sin movimientos esconde el saldo. Debe paginar, enlazar cada línea y permitir elegir el libro | [C-15](#c-15-el-libro-mayor-se-corta-en-100-líneas-sin-decirlo) |
| **Mayor de terceros** `/accounting/partner-ledger` | Estado de cuenta de un cliente o proveedor, hecho con sus documentos | A medias | No es un mayor: no lee el diario, así que no ve un asiento manual en la cuenta de clientes. Uno por uno, sin exportar ni imprimir. Debe partir del diario, por tercero, y mostrar la diferencia con los documentos | [C-08](#c-08-las-cuentas-de-control-aceptan-asientos-manuales) |

### 4.3 Cerrar

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Periodos contables** `/accounting/periods` | Lista los meses y los cierra o reabre con motivo | Mal | Es una segunda puerta de cierre que no enseña los pendientes. Tampoco filtra por ejercicio, y la columna «Fecha de cierre» es en realidad el último día del mes. Debe ser el calendario: abrir ejercicios, ver el estado y quién lo cerró; el cierre, en una sola puerta | [C-11](#c-11-dos-puertas-para-cerrar-un-mes-y-una-no-mira-los-pendientes) |
| **Cierre de período** `/accounting/closing/checklist` | Lista de lo que falta para cerrar, con lo que aportan compras, bancos y activos fijos | A medias | La idea es la correcta. Cuenta aprobaciones de otros meses, sus enlaces abren la lista completa y le faltan las facturas de venta sin emitir y el cuadre de clientes y proveedores. Debe ser la única puerta | [C-18](#c-18-la-lista-de-cierre-mezcla-meses-y-sus-enlaces-no-filtran), [C-34](#c-34-un-devengo-que-se-revierte-el-mes-siguiente-no-se-puede-revertir) |
| **Cierre anual** `/accounting/closing/annual-close` | Comprueba lo mismo que exige al cerrar, con un enlace para resolver cada punto, y traslada el resultado | Bien | Es el mejor flujo del módulo. Le afectan dos defectos que vienen de fuera: el tipo del asiento y el ejercicio fijo | [C-01](#c-01-quien-llama-elige-el-tipo-del-asiento-y-los-estados-dejan-de-coincidir), [C-35](#c-35-el-ejercicio-siempre-va-de-enero-a-diciembre) |
| **Ajustes de auditoría** lista, propuesta y ficha | Separa proponer de aprobar y solo admite años cerrados | A medias | La evidencia no se puede abrir después de adjuntarla y, si no hay política, el ajuste se contabiliza antes de poder adjuntar nada. Una propuesta tampoco se corrige ni se retira | [C-30](#c-30-la-evidencia-de-un-ajuste-de-auditoría-no-se-puede-abrir) |
| **Ajuste por inflación** `/accounting/inflation-adjustment` | Reexpresa los saldos con un índice, explica la base legal y se puede deshacer | A medias | El cálculo está muy bien resuelto. Pero todas las empresas ven la entrada, y a la que no aplica le sale un error en rojo. Además se cambia aquí un ajuste de la empresa. Debe aparecer solo donde aplique | [C-25](#c-25) |

### 4.4 Leer los estados

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Balanza de comprobación** | Saldos por cuenta; cada cuenta abre su mayor con el mismo período | Bien | Es la única de los cuatro estados que deja llegar al detalle: es el modelo para las otras tres. Le faltan niveles de la jerarquía y comparar | [C-33](#c-33-los-estados-financieros-no-se-comparan-no-se-abren-y-no-se-imprimen) |
| **Balance general** | Saldos a una fecha; dice si cuadra y en qué libro y moneda | A medias | Con un centro de costo anuncia un descuadre que no existe. Ninguna cifra se abre ni se compara | [C-19](#c-19-el-balance-filtrado-por-centro-de-costo-da-una-falsa-alarma), [C-33](#c-33-los-estados-financieros-no-se-comparan-no-se-abren-y-no-se-imprimen) |
| **Estado de resultados** | Ingresos y gastos de un período; un año ya cerrado no se lee en cero | A medias | Sin comparación con el año anterior ni con el presupuesto, sin PDF y sin llegar al detalle | [C-33](#c-33-los-estados-financieros-no-se-comparan-no-se-abren-y-no-se-imprimen) |
| **Flujo de efectivo** | Método indirecto; enseña abiertamente su diferencia sin explicar | Mal | Clasifica un préstamo bancario como operación y no ve la compra de un activo pagada a través de una factura de proveedor. El dato para hacerlo bien ya se le pide al usuario, y nadie lo lee | [C-17](#c-17-el-flujo-de-efectivo-clasifica-mal-préstamos-y-compras-de-activos) |
| **Consolidación del grupo** | Convierte, elimina y calcula el interés no controlador; guarda cada corrida | A medias | La cuenta es correcta. Avisa de que falta un mapa de cuentas que ninguna pantalla permite escribir, y presenta el balance en una tabla sin subtotales | [C-21](#c-21-la-consolidación-pide-un-mapa-de-cuentas-que-no-tiene-pantalla) |

### 4.5 Activos fijos

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Activos fijos** (lista) | Filtros, fecha de corte, páginas y menú de fila con permisos | Bien | Es la lista mejor construida del módulo: el modelo para «Asientos» | — |
| **Ficha del activo** `/:id` | Documento de solo lectura con acciones, eventos, corridas y enlaces a su factura y asiento | Bien | Es el modelo para la vista del asiento que falta | [C-13](#c-13-un-asiento-solo-se-puede-ver-dentro-de-un-formulario) |
| **Alta, edición y capitalización** | Une el activo con su compra y con el mayor | A medias | Correcto por dentro. La compra se identifica con un código interno («d62e663b») en lugar del número de la factura | [C-24](#c-24) |
| **Eventos** (mejora, deterioro, revaluación, traslado, baja parcial) | Vista previa calculada por el servidor y anulación | Bien | Es el patrón que debería seguir también la baja total | [C-23](#c-23-la-baja-de-un-activo-anuncia-otro-resultado-y-no-se-puede-deshacer) |
| **Baja del activo** `/:id/dispose` | Vende o retira el activo | Mal | La pantalla calcula por su cuenta y anuncia una pérdida donde hay ganancia; no deja indicar la cuenta que el servidor pide, y no se puede deshacer | [C-23](#c-23-la-baja-de-un-activo-anuncia-otro-resultado-y-no-se-puede-deshacer) |
| **Ejecutar depreciación** y **Corridas** | Vista previa, registro y trazabilidad completa | Bien | Es una acción presentada como documento en el menú. Debe vivir dentro de Activos fijos y del cierre | [C-32](#c-32-treinta-y-dos-entradas-ordenadas-por-tipo-de-ventana) |
| **Conciliación registro↔mayor** | Compara el registro con el mayor y señala qué falta enlazar | Bien | Alimenta la lista de cierre. Es lo que falta para clientes y proveedores | [C-08](#c-08-las-cuentas-de-control-aceptan-asientos-manuales) |
| **Categorías** y **Revaluación de la clase** | Cuentas y método por clase de activo | A medias | Columnas tan estrechas que un nombre ocupa diez líneas; la revaluación muestra un error y deja «Guardar» activo. «Eliminar» solo sale con el botón derecho | [C-24](#c-24) |
| **Depreciación fiscal** | Libro fiscal por categoría de la ley | A medias | Cálculo aparte y bien explicado; el selector se sale del panel | [C-24](#c-24) |

### 4.6 Presupuestar

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Presupuestos** lista y formulario | Un presupuesto por mes, que se puede copiar a otros; el control admite avisar o impedir, con tolerancia | Mal | Suma una meta de ventas con un límite de gasto; guardar desde la pantalla borra el centro de costo; y no hay presupuesto anual, versiones ni aprobación | [C-05](#c-05-el-control-de-presupuesto-no-ve-lo-etiquetado) |
| **Análisis de variaciones** | Presupuesto contra real, mes a mes | A medias | No suma lo etiquetado, no lista las cuentas gastadas sin presupuesto y no llega al mayor | [C-05](#c-05-el-control-de-presupuesto-no-ve-lo-etiquetado) |

### 4.7 Declarar impuestos

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Declaraciones fiscales** `/reports/fiscal-returns` | Calendario con vencimientos, huella del archivo y aviso si los datos cambiaron después de presentar | Bien | Es de lo mejor del producto. Está perdida entre otras once entradas de «Análisis»; debe encabezar un área de Impuestos | [C-32](#c-32-treinta-y-dos-entradas-ordenadas-por-tipo-de-ventana) |
| **Impuestos** `/masters/taxes` | Lista y alta de tasas, con vigencia | A medias | No se puede editar, aunque la API lo permite, y al eliminar no se dice dónde se usa. Los comprobantes, las retenciones y las jurisdicciones viven en Ajustes | [C-26](#c-26-tres-catálogos-que-solo-se-pueden-mirar) |

### 4.8 Catálogos

| Vista | Qué hace hoy | ¿Está bien? | Por qué, y cómo debería ser | Ver |
|---|---|---|---|---|
| **Plan de cuentas** | Árbol con búsqueda y filtros | A medias | Abre con 5 cuentas de 63 y dice «Mostrando 5 cuentas»; filtrar por «Inactiva» responde que no hay ninguna; «Eliminar» siempre falla | [C-16](#c-16-el-plan-de-cuentas-esconde-las-cuentas-que-tiene), [V-18](09-auditoria-visual.md#v-18-eliminar-una-cuenta-no-funciona-para-nadie) |
| **Nueva cuenta** y **Editar cuenta** | Tipo, jerarquía, moneda, revaluación, dimensiones obligatorias y motivo de cada cambio | A medias | Muy completa. Permite desactivar una cuenta con movimientos que la API protege, y la pestaña «Mapeos» pide tres datos que no usa nadie | [C-04](#c-04-una-cuenta-inactiva-o-vencida-sigue-recibiendo-asientos), [C-28](#c-28) |
| **Fusionar cuentas** | Vista previa, bloqueos y motivo | Mal | No bloquea las cuentas que el producto usa para contabilizar, y no avisa del resultado | [C-03](#c-03-fusionar-una-cuenta-del-producto-detiene-la-facturación), [C-38](#c-38) |
| **Segmentos** | Define la forma del código de cuenta | A medias | El servidor rechaza el cambio cuando ya hay cuentas, y hace bien; la pantalla deja editarlo todo igual | [C-16](#c-16-el-plan-de-cuentas-esconde-las-cuentas-que-tiene) |
| **Dimensiones analíticas** | Dimensiones, valores y reglas por cuenta | Bien | No deja renombrar ni borrar lo usado. Quitar una regla no pregunta | [V-31](09-auditoria-visual.md#v-31-acciones-con-consecuencias-que-no-preguntan) |
| **Diarios** lista y formulario | Alta, edición y baja de diarios | Mal | Deja eliminar dos diarios que el producto necesita. El formulario se abre con un permiso y se guarda con otro | [C-10](#c-10-se-pueden-eliminar-diarios-que-el-producto-necesita) |
| **Multilibros** lista y formulario | Alta y edición de libros paralelos | Mal | Tiene tres nombres distintos, al guardar abre otro informe, y una casilla cambia el libro de todos los estados | [C-06](#c-06-una-casilla-cambia-el-libro-de-todos-los-informes), [C-22](#c-22-un-mismo-concepto-con-tres-nombres), [C-36](#c-36-los-libros-paralelos-están-a-medias) |
| **Tipos de cambio** | Consulta, registro, importación y borrado de tasas | Bien | Guarda la procedencia de cada tasa | — |
| **Monedas** | Lista de 25, solo lectura | A medias | No deja elegir cuáles usa la empresa. No es contabilidad: es un catálogo de la empresa | [C-26](#c-26-tres-catálogos-que-solo-se-pueden-mirar) |
| **Condiciones de pago** | Tabla calculada a partir de los clientes | Mal | No es un catálogo: no hay tabla ni API. Y se abre con el permiso de tesorería | [C-26](#c-26-tres-catálogos-que-solo-se-pueden-mirar) |

**Resumen.** De 41 filas (algunas agrupan la lista y su formulario), 10 están bien, 21 a medias y 10 mal. Lo que
está bien coincide con lo que se construyó como un documento o un proceso completo (activos fijos, cierre anual,
declaraciones). Lo que está mal coincide con lo que se construyó como una tabla suelta sobre el diario.

## 5. Los flujos, de punta a punta

| Flujo | Paso a paso, hoy | ¿Completo? | Dónde se corta |
|---|---|---|---|
| **Registrar un asiento** | Nuevo → «Guardar asiento» → contabilizado con número | A medias | Sin borrador ni revisión previa; sin adjuntar el soporte ([C-13](#c-13-un-asiento-solo-se-puede-ver-dentro-de-un-formulario)) |
| **Aprobar un asiento** | Guardar → bandeja → aprobar → se contabiliza en la misma transacción | No | Quien aprueba ve un código y un importe, y el enlace al asiento da «Página no encontrada» ([C-02](#c-02-la-política-de-aprobación-solo-mira-dos-puertas-de-siete)) |
| **Corregir un pendiente o un rechazado** | — | No | No se puede editar, retirar ni eliminar: queda para siempre en la lista ([C-13](#c-13-un-asiento-solo-se-puede-ver-dentro-de-un-formulario)) |
| **Corregir un contabilizado** | Editar → se revierte y se contabiliza el reemplazo, enlazados | Sí | Esquiva la aprobación ([C-02](#c-02-la-política-de-aprobación-solo-mira-dos-puertas-de-siete)) |
| **Revertir** | Botón derecho → motivo → asiento espejo | A medias | Escondido, siempre con la fecha de hoy, e imposible para recurrentes y devengos ([C-12](#c-12-asientos-y-libro-diario-son-la-misma-lista-y-ninguna-sirve-del-todo), [C-34](#c-34-un-devengo-que-se-revierte-el-mes-siguiente-no-se-puede-revertir)) |
| **Del documento al asiento y a la inversa** | El documento contabiliza solo; se llega con el «Mapa de relaciones» | A medias | El asiento de una compra o de un pago no nombra ni enlaza su documento ([C-14](#c-14-un-asiento-automático-no-dice-de-qué-documento-viene)) |
| **Del estado a su origen** | Balanza → mayor de la cuenta | No | Del mayor no se pasa al asiento, y de los otros tres estados no se pasa a nada ([C-32](#c-32-treinta-y-dos-entradas-ordenadas-por-tipo-de-ventana)) |
| **Cerrar un mes** | Lista de cierre → resolver → cerrar; el cierre deprecia, revalúa y reexpresa | A medias | Hay otra puerta sin pendientes, y una fecha mal escrita bloquea todo ([C-07](#c-07-una-fecha-mal-escrita-crea-un-ejercicio-y-bloquea-el-cierre), [C-11](#c-11-dos-puertas-para-cerrar-un-mes-y-una-no-mira-los-pendientes)) |
| **Cerrar el año** | Comprobaciones con enlace → traslado por dimensión → reapertura posible | Sí | Solo años naturales ([C-35](#c-35-el-ejercicio-siempre-va-de-enero-a-diciembre)) |
| **Comprar, depreciar y dar de baja un activo** | Factura → alta → capitalización → depreciación → eventos → baja | A medias | La baja falla y no tiene vuelta atrás ([C-23](#c-23-la-baja-de-un-activo-anuncia-otro-resultado-y-no-se-puede-deshacer)) |
| **Presupuestar y controlar** | Presupuesto → control al contabilizar → variaciones | No | No suma lo etiquetado ([C-05](#c-05-el-control-de-presupuesto-no-ve-lo-etiquetado)) |
| **Consolidar un grupo** | Subsidiarias → corrida → estados del grupo | A medias | Sin mapa de cuentas ni pantalla para operaciones entre compañías ([C-21](#c-21-la-consolidación-pide-un-mapa-de-cuentas-que-no-tiene-pantalla)) |
| **Declarar** | Calendario → comprobar → descargar → registrar la presentación | Sí | — |
| **Automatizar** | Flujo con el evento «Asiento contabilizado» → tarea | No | Solo corre con los asientos aprobados, y el enlace no abre el asiento ([C-41](#c-41-el-evento-asiento-contabilizado-solo-corre-con-los-aprobados)) |

## 6. Hallazgos

Cada uno dice qué pasa, la prueba, por qué está mal, cómo debería ser y cuándo se puede dar por resuelto. Las
capturas se tomaron con el producto en marcha; las de código las genera
[`evidencia_contabilidad.py`](herramientas/evidencia_contabilidad.py) leyendo el repositorio.

### 6.1 Gravedad ALTA

#### C-01. Quien llama elige el tipo del asiento, y los estados dejan de coincidir

**Qué pasa.** La API pública de asientos acepta el campo `entryType`. Una persona con el rol «Contador» registró
un alquiler de 77,000 como `CLOSING_ENTRY` y quedó contabilizado (GENERAL-2026-000145). Como los asientos de
cierre se excluyen a propósito del estado de resultados, ese gasto existe en unos informes y no en otros:

| Informe de 2026 | Qué dice |
|---|---|
| Estado de resultados | pérdida de 926,256 (cuenta 5300 = 495,000) |
| Cierre anual | «Pérdida del ejercicio: 926,256.00» |
| Balance general | resultado del ejercicio −1,003,256 |
| Balanza de comprobación | cuenta 5300 = 572,000 |
| Flujo de efectivo | «Diferencia sin explicar: RD$77,000.00» |

El balance y la balanza siguen diciendo que cuadran; solo el flujo de efectivo enseña que falta algo. Y el daño
permanece: en la otra empresa, un alquiler de 30,000 de 2025 con ese tipo sobrevivió al cierre anual. La cuenta
5300 abre 2026 con saldo, cosa imposible en una cuenta de resultado, y los dos estados difieren en 30,000 para
siempre.

![El estado de resultados no incluye el gasto de 77,000](capturas/c01a-resultados-sin-el-gasto-de-77000.png)

*El estado de resultados no incluye el gasto de 77,000.*

![El balance general da otro resultado para el mismo ejercicio](capturas/c01b-el-balance-dice-otra-cifra.png)

*El balance general da otro resultado para el mismo ejercicio.*

También: [c01c](capturas/c01c-el-tipo-del-asiento-lo-elige-quien-llama.png),
[c01d](capturas/c01d-gasto-con-saldo-inicial-tras-el-cierre-anual.png). Código:
`journal-entries/dto/create-journal-entry.dto.ts:181-183`,
`chart-of-accounts/account-balances.service.ts:175-179`.

**Por qué está mal.** El tipo decide qué controles e informes miran el asiento, y es quien lo escribe quien lo
elige. La norma de auditoría ISA 240 obliga a probar los asientos porque, como resume el
[ICAEW](https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing--isas-international/management-override),
son quizá el punto más vulnerable a que la dirección se salte los controles. ERPNext ofrece 16 tipos de
comprobante manual y ninguno es el cierre del período: el cierre es otro documento, `Period Closing Voucher`. La
pantalla no muestra el campo, así que el defecto solo lo alcanza quien use la API; pero la API es pública y la
usarán las integraciones.

**Cómo debería ser.** El DTO público no lleva `entryType`: lo asigna el servidor según el camino. La reapertura
revierte solo los asientos de ese cierre, enlazados a él. Hoy revierte cualquier `CLOSING_ENTRY` del período
(`accounting/period-closing.service.ts`, `accounting/year-end-close.service.ts`).

**Se acepta cuando.** Enviar `entryType` responde 400; una prueba comprueba que los cuatro estados dan el mismo
resultado; y un listado identifica los asientos ya mal tipados.

#### C-02. La política de aprobación solo mira dos puertas de siete

**Qué pasa.** Con la política «desde 100,000 aprueba el Administrador», se probaron siete formas de llevar un
importe mayor al diario:

| Camino | ¿Pide aprobación? | Resultado |
|---|---|---|
| Asiento nuevo de 300,000 | Sí | Pendiente |
| Reclasificación | Sí | Pendiente |
| **Corregir** un asiento de 100 a 300,000 | No | Contabilizado, GENERAL-2026-000159 |
| **Ajuste de fin de período** | No | Contabilizado y sin autor, 000160 |
| **Importar** un archivo | No | Contabilizado, 000161 |
| **Asiento recurrente** | No | Contabilizado y sin autor, 000163 |
| **Revertir** 150,000 | No | Contabilizado, 000008 en Conta33P |

Además, quien sí tiene que aprobar no puede ver qué aprueba. La bandeja muestra «Asientos contables · c35a65d0 ·
Paso 1 · RD$300,000.00», y el enlace al asiento lleva a una dirección que no existe.

![Asientos de 300,000 contabilizados sin aprobación](capturas/c02c-asientos-de-300000-contabilizados.png)

*Asientos de 300,000 contabilizados sin aprobación.*

![La bandeja no dice qué asiento se aprueba](capturas/c02d-aprobar-sin-ver-que-se-aprueba.png)

*La bandeja no dice qué asiento se aprueba.*

![El enlace al asiento no lleva a ninguna parte](capturas/c02e-el-enlace-al-asiento-no-lleva-a-ninguna-parte.png)

*El enlace al asiento no lleva a ninguna parte.*

También: [c02a](capturas/c02a-politica-desde-100000.png),
[c02f](capturas/c02f-caminos-que-no-pasan-por-la-aprobacion.png). Código: la política solo se evalúa en
`journal-entries/journal-entries.service.ts:155`, dentro de `create()` (hay otra llamada en `:1128`, en un
método que nadie usa); el enlace roto se arma en `workflows/workflow-approval.source.ts:18`.

**Por qué está mal.** Un control que se evita eligiendo otro botón no es un control. La misma ISA 240 trata ese
salto de controles como un riesgo significativo en toda auditoría. Y aprobar a ciegas convierte el paso en un
trámite. La base es buena: nadie puede aprobar su propia solicitud (`workflows/workflows.service.ts:335`).

**Cómo debería ser.** La política se evalúa en un solo punto para todo asiento que origine una persona: crear,
corregir, importar, recurrente, ajuste y apertura. Los asientos de un documento ya se aprobaron en su documento
y siguen igual. Revertir exige al menos un permiso propio, no el de crear. La bandeja enseña número, fecha,
diario, descripción, líneas y solicitante. Y las direcciones que envía el servidor salen de un solo registro: el
del mapa de relaciones ya tiene la correcta.

**Se acepta cuando.** Hay una prueba por camino, y un control de CI comprueba que toda dirección que envía el
servidor existe en el cliente.

#### C-03. Fusionar una cuenta del producto detiene la facturación

**Qué pasa.** 35 cuentas del plan tienen una función para el producto (`systemRole`: clientes, proveedores,
ITBIS, bancos…). Las protecciones miran otra marca, `isSystemAccount`, que ninguna cuenta tiene puesta. Por eso
la vista previa de fusionar «1130 Cuentas por Cobrar Comerciales» no avisa de nada (`blockers: []`). Tras
fusionarla, emitir cualquier factura responde 409, y la pantalla de facturar sigue diciendo que todo está listo
(`ready: true`).

![La vista previa de la fusión no avisa de nada](capturas/c03a-la-vista-previa-no-avisa.png)

*La vista previa de la fusión no avisa de nada.*

![Ninguna factura se puede emitir](capturas/c03c-no-se-puede-emitir-ninguna-factura.png)

*Ninguna factura se puede emitir.*

También: [c03b](capturas/c03b-clientes-inactiva-tras-la-fusion.png),
[c03d](capturas/c03d-las-protecciones-miran-otra-marca.png). Código:
`chart-of-accounts/chart-of-accounts.service.ts:818`, `:945` y `:1013`. También se puede vaciar la función de
una cuenta con `PATCH {systemRole: null}`, que responde 200.

**Por qué está mal.** La operación se presenta como limpieza del catálogo y detiene las ventas. La cuenta queda
además bloqueada, y desbloquearla solo se puede por la API: no hay pantalla. ERPNext impide desactivar una
cuenta que la empresa usa por defecto: «Account {0} cannot be disabled as it is already set as {1} for {2}.».
Business Central ofrece «Where-Used», que lista dónde se usa cada cuenta.

**Cómo debería ser.** Una sola marca, `systemRole`, y se elimina la otra. Fusionar, desactivar o bloquear una
cuenta con función se rechaza y explica dónde se usa, o traslada la función a la cuenta de destino en la misma
transacción. La vista previa muestra «Dónde se usa».

**Se acepta cuando.** Una prueba recorre todas las funciones y ninguna se puede fusionar, desactivar ni vaciar
sin moverla antes.

#### C-05. El control de presupuesto no ve lo etiquetado

**Qué pasa.** Límite de diciembre para la cuenta 5400: 10,000. Se contabilizaron dos gastos de 9,000 con centro
de costo y uno de 9,000 sin él. El siguiente se rechazó con «real: 9,000», cuando ya iban 27,000. Las
variaciones tampoco suman lo etiquetado: muestran 18,000 donde el estado de resultados dice 36,000 (el cuarto
gasto entró usando C-01).

![El análisis de variaciones ve la mitad del gasto](capturas/c05a-variaciones-ve-la-mitad-del-gasto.png)

*El análisis de variaciones ve la mitad del gasto.*

![El total suma una meta de ventas con un límite de gasto](capturas/c05b-presupuesto-mezcla-ingreso-y-gasto.png)

*El total suma una meta de ventas con un límite de gasto.*

También: [c05c](capturas/c05c-presupuesto-de-ventas-sin-su-centro-de-costo.png) (**guardar un presupuesto desde
la pantalla borra su centro de costo**), [c05d](capturas/c05d-el-presupuesto-no-ve-lo-etiquetado.png). Código:
`budgets/budget-control.service.ts:170-183`.

**Por qué está mal.** Quien etiqueta bien sus gastos es quien se queda sin control. En Business Central las
dimensiones son un filtro del presupuesto («you can filter the budget information by the budget dimensions»), no
una bolsa aparte. «Total 210,000.00» tampoco significa nada si suma 200,000 que se quieren vender con 10,000 que
no se quieren gastar.

**Cómo debería ser.** El límite de una cuenta suma todo su gasto, etiquetado o no; el límite de una combinación
suma lo de esa combinación. El formulario muestra y conserva las dimensiones. Metas de ingreso y límites de
gasto van en bloques separados, con sus propios totales. Después, presupuesto anual con reparto mensual,
versiones y aprobación, como en Odoo y ERPNext.

**Se acepta cuando.** El real de presupuestos, variaciones y estado de resultados coincide para la misma cuenta
y mes, y guardar sin cambios no altera la línea.

#### C-06. Una casilla cambia el libro de todos los informes

**Qué pasa.** Editar un libro paralelo y marcar «Establecer como libro por defecto» se guarda sin una sola
pregunta. Desde ese momento todos los estados leen el otro libro. La balanza pasó de 7 cuentas y 140,000 a 2
cuentas y 7,000, y siguió anunciando «La balanza cuadra». Ningún informe permite elegir el libro ni volver al
anterior.

![Una casilla del formulario cambia el libro de todos los informes](capturas/c06b-una-casilla-cambia-el-libro-de-todos-los-informes.png)

*Una casilla del formulario cambia el libro de todos los informes.*

![La balanza después del cambio: 7,000 en lugar de 140,000](capturas/c06c-balanza-despues-del-cambio.png)

*La balanza después del cambio: 7,000 en lugar de 140,000.*

También: [c06a](capturas/c06a-balanza-antes-de-cambiar-el-libro.png),
[c06d](capturas/c06d-balance-despues-del-cambio.png). Código: `accounting/ledgers.service.ts:395-419`.

**Por qué está mal.** La contabilidad de la empresa parece desaparecer, y nada lo explica. El producto ya
resolvió bien un caso igual: la moneda base se bloquea cuando hay movimientos y dice por qué. Odoo pide elegir
el libro en el propio informe: «make sure to select the multi-ledger that includes all the consolidation
adjustments».

**Cómo debería ser.** El libro principal queda fijado cuando tiene asientos. Cambiarlo es un proceso guiado que
enseña el antes y el después, exige motivo y queda auditado. Cada informe lleva un selector de libro, que el
servidor ya admite (`financial-reporting/dto/financial-report-query.dto.ts:54`).

**Se acepta cuando.** No se puede cambiar el libro principal con una casilla, y los cuatro estados permiten
elegir el libro.

#### C-07. Una fecha mal escrita crea un ejercicio y bloquea el cierre

**Qué pasa.** Se intentó registrar un asiento con fecha 15/12/**2016**. El asiento se rechazó (422), pero el
ejercicio 2016, con sus doce meses abiertos, ya estaba creado y se quedó. Desde entonces enero de 2026 no se
puede cerrar: «Cierra primero enero de 2016». Salir cuesta doce cierres.

![El ejercicio 2016 que dejó un asiento rechazado](capturas/c07a-anio-2016-creado-por-un-asiento-rechazado.png)

*El ejercicio 2016 que dejó un asiento rechazado.*

![Enero de 2026 espera a 2016](capturas/c07b-enero-2026-espera-al-2016.png)

*Enero de 2026 espera a 2016.*

También: [c07c](capturas/c07c-una-guarda-que-escribe.png). Código:
`accounting/guards/period-lock.guard.ts:66-93`. Hacia el futuro el producto ya corrigió este mismo problema
(solo abre un año); hacia el pasado la ventana sigue siendo de quince (`accounting/period-status.ts:245-251`).

**Por qué está mal.** Una guarda pregunta, no escribe. Esta abre el ejercicio en su propia transacción, que se
confirma aunque la petición se rechace después. Protege 18 rutas: también una factura, un cobro o una
transferencia con la fecha mal puesta crean el año. El comentario del código lo justifica diciendo que el
servicio haría lo mismo un momento después; pero la escritura del servicio se deshace con el asiento, y la de la
guarda no.

**Cómo debería ser.** La guarda consulta con `createIfMissing: false`, como ya hace el ajuste por inflación
(`accounting/inflation-adjustment.service.ts:304`). Abrir un ejercicio es una acción explícita, con permiso, en
«Períodos». Business Central lo hace con «Create Year». Y las fechas lejanas del pasado piden confirmación.

**Se acepta cuando.** Una petición rechazada no deja ningún ejercicio nuevo, y un control de CI impide escribir
desde una guarda.

#### C-08. Las cuentas de control aceptan asientos manuales

**Qué pasa.** Un asiento manual de 50,000 a «1130 Cuentas por Cobrar Comerciales» se contabilizó sin aviso y sin
pedir el cliente. El mayor dice 63,600; las facturas pendientes suman 13,600. El plan de cuentas no tiene la
noción de «cuenta de control».

![Un asiento manual contra la cuenta de clientes](capturas/c08a-asiento-manual-en-la-cuenta-de-clientes.png)

*Un asiento manual contra la cuenta de clientes.*

![La antigüedad de saldos sí detecta la diferencia](capturas/c08c-la-antiguedad-si-detecta-la-diferencia.png)

*La antigüedad de saldos sí detecta la diferencia.*

También: [c08b](capturas/c08b-mayor-de-terceros-13600.png). **Lo que está bien:** «Antigüedad de saldos» avisa
de que «El submayor no cuadra con la cuenta de control». Pero ni «Mayor de terceros» ni la lista de cierre lo
dicen.

**Por qué está mal.** Un saldo de clientes sin cliente no se puede cobrar ni explicar. ERPNext lo impide en la
base: «Customer is required against Receivable account {2}». Odoo distingue las cuentas por su tipo
(«Receivable», «Payable»).

**Cómo debería ser.** Las cuentas con función de clientes, proveedores e inventario se marcan como cuentas de
control: solo las mueve su módulo, o un asiento manual que indique el tercero. Las de bancos sí admiten asientos
(comisiones, intereses), porque las vigila la conciliación. La lista de cierre incluye el cuadre de cada
submayor. El producto ya sabe hacerlo: es lo que aporta hoy el registro de activos fijos
(`fixed-assets/fixed-asset-closing-blockers.provider.ts`).

**Se acepta cuando.** Un asiento manual a 1130 sin cliente responde 422, y un mes con diferencia en clientes o
proveedores aparece en la lista de cierre.

#### C-09. El rol «Contador» no puede llevar la contabilidad

**Qué pasa.** El rol de fábrica se describe como «Lleva la contabilidad: asientos, plan de cuentas y reportes
financieros». Con él se abrieron las 64 pantallas: **35 responden que no**. Entre ellas, editar un asiento,
crear una cuenta, las 16 de activos fijos, presupuestos, variaciones, cierre anual, ajustes de auditoría,
impuestos y tipos de cambio. En el menú ve 17 de las 32 entradas.

![El menú del contador](capturas/c09a-menu-del-contador.png)

*El menú del contador.*

![El contador no puede abrir los activos fijos](capturas/c09b-contador-sin-activos-fijos.png)

*El contador no puede abrir los activos fijos.*

También: [c09c](capturas/c09c-contador-sin-cierre-anual.png),
[v19c](capturas/v19c-contador-mayor-de-terceros.png). Código: `config/roles.config.ts:55-78`.

**Por qué está mal.** El primer día, la empresa solo tiene dos salidas: hacer administrador a su contador, que
es lo contrario de separar funciones, o construir un rol a mano sin guía. No existe un rol para el auxiliar, el
contador general ni el auditor.

**Cómo debería ser.** Cuatro roles de fábrica, por función:

| Rol | Puede | No puede |
|---|---|---|
| Auxiliar contable | Preparar asientos en borrador, consultar libros | Contabilizar, cerrar |
| Contador | Contabilizar, corregir, activos fijos, impuestos, conciliar | Aprobar lo suyo, reabrir períodos |
| Contador general | Aprobar, cerrar y reabrir, libros, diarios, fusionar | Administrar usuarios |
| Auditor | Leer todo y proponer ajustes | Escribir en el diario |

**Se acepta cuando.** Una prueba cruza cada rol con cada pantalla y falla si un rol pierde una que su
descripción promete.

#### C-11. Dos puertas para cerrar un mes, y una no mira los pendientes

**Qué pasa.** «Cierre de período» dice «Todavía no se puede cerrar: 83 % hecho» y no ofrece el botón, porque
queda una factura de proveedor sin aprobar. «Periodos contables» cierra ese mismo mes sin mencionarla. Se probó:
enero quedó «Cerrado» con la factura pendiente dentro.

![La lista de cierre no deja cerrar](capturas/v28a-cierre-con-pendientes-no-ofrece-cerrar.png)

![La otra pantalla cierra el mismo mes sin avisar](capturas/v28b-periodos-contables-cierra-sin-avisar.png)

También: [v28c](capturas/v28c-enero-cerrado-con-la-factura-pendiente.png). Código: el servidor solo exige lo
mínimo (mes terminado, anteriores cerrados, sin asientos por contabilizar).

**Por qué está mal.** Dos pantallas con dos criterios para la misma decisión. Odoo resume en un solo sitio qué
revisar «before closure» y concentra las fechas de bloqueo en una única ventana.

**Cómo debería ser.** Una puerta: la lista de cierre. «Periodos» muestra el calendario y lleva a ella. El
servidor devuelve los pendientes al intentar cerrar y solo continúa con un reconocimiento explícito, con motivo
y auditado.

**Se acepta cuando.** Cerrar con pendientes por cualquier vía, también por la API, responde con la lista de lo
que falta.

#### C-15. El libro mayor se corta en 100 líneas sin decirlo

**Qué pasa.** La cuenta de bancos tiene 169 movimientos en 2026. La pantalla muestra 100: el último saldo
corrido dice 2,084,050.00 y el saldo final, 1,486,745.00. Nada avisa. El CSV exporta esas mismas 100. Y un mes
sin movimientos no enseña el saldo: vehículos en agosto dice «No se encontraron movimientos», aunque la API
devuelve 240,000.

![El mayor termina en 2,084,050 y el saldo final dice 1,486,745](capturas/c15b-mayor-cortado-en-100-lineas.png)

*El mayor termina en 2,084,050 y el saldo final dice 1,486,745.*

![Un mes sin movimientos esconde el saldo de 240,000](capturas/c15c-mayor-sin-movimientos-no-muestra-el-saldo.png)

*Un mes sin movimientos esconde el saldo de 240,000.*

También: [c15a](capturas/c15a-mayor-del-anio-arriba.png),
[c15d](capturas/c15d-el-cliente-ignora-que-hay-mas-lineas.png). Código: la respuesta trae `hasMore` y el cliente
lo ignora; la exportación usa lo que hay en pantalla (`core/export/statement-export.service.ts:397-433`).

**Por qué está mal.** Es el informe que se entrega a un auditor. Un libro incompleto que no lo dice es peor que
un error. Además no se puede pasar de una línea a su asiento, ni ver el tercero, el documento o el centro de
costo; ERPNext los lleva en cada fila (`party`, `voucher_no`, `cost_center`).

**Cómo debería ser.** Páginas de verdad, con el saldo arrastrado; exportación completa hecha en el servidor;
saldo inicial y final siempre visibles; cada línea enlaza al asiento y muestra documento, tercero y dimensiones;
selector de libro y varias cuentas a la vez.

**Se acepta cuando.** El último saldo corrido es igual al saldo final con cualquier número de líneas, en
pantalla y en el archivo.

#### C-17. El flujo de efectivo clasifica mal préstamos y compras de activos

**Qué pasa.** Un préstamo bancario de 500,000 aparece en operación, porque la cuenta es un pasivo a corto plazo.
Y un camión de 240,000 comprado con factura de proveedor y pagado del banco no aparece nunca en inversión: el
pago se registra contra proveedores y cuenta como operación.

![El préstamo bancario aparece en actividades de operación](capturas/c17a-flujo-prestamo-en-operacion.png)

*El préstamo bancario aparece en actividades de operación.*

![Inversión vacía después de pagar un camión de 240,000](capturas/c17b-flujo-inversion-vacia-tras-pagar-el-camion.png)

*Inversión vacía después de pagar un camión de 240,000.*

También: [c17c](capturas/c17c-la-categoria-de-flujo-no-la-lee-nadie.png). **Lo peor:** el formulario de cada
cuenta pide su «Categoría de flujo de efectivo» y nadie la lee. El único código que la consulta la compara con
`'CASH'`, un valor que no existe entre los posibles (`financial-reporting/financial-reporting.service.ts:649`).
La clasificación real sale de la categoría contable de la cuenta (`:824-852`).

**Por qué está mal [PC].** La NIC 7 define las actividades de financiación por lo que cambia el endeudamiento de
la empresa, sin distinguir si vence en más o menos de un año (párrafos 6 y 17), y las de inversión por la
adquisición de activos a largo plazo (párrafo 16). Son citas por número: el texto oficial no se pudo abrir desde
este entorno. Con el criterio actual, una empresa que se endeuda parece generar caja con su negocio, y una que
invierte parece perderla.

**Cómo debería ser.** Manda la categoría declarada en la cuenta, con un valor propuesto al crearla: los
préstamos van a financiación, aunque sean a corto plazo. El pago de una factura se clasifica según lo que se
compró. Intereses, dividendos e impuestos pagados, en líneas propias.

**Se acepta cuando.** Estos dos casos caen en su sección y la diferencia sin explicar sigue en cero. La
clasificación la revisa un contador.

#### C-23. La baja de un activo anuncia otro resultado, y no se puede deshacer

**Qué pasa.** Un equipo de 120,000 se vende por 118,000. La pantalla anuncia «Pérdida 2,000.00» y solo pide la
cuenta de pérdida. El servidor responde «La venta supera el valor en libros: indica la cuenta de ganancia», y no
hay dónde indicarla. La cifra correcta era una ganancia de 150.54, porque el mes de la baja también se deprecia.
Registrada por la API, la baja ya no se puede anular.

![La pantalla anuncia una pérdida y el servidor pide la cuenta de ganancia](capturas/c23a-baja-anuncia-perdida-y-el-servidor-pide-la-cuenta-de-ganancia.png)

*La pantalla anuncia una pérdida y el servidor pide la cuenta de ganancia.*

![Un activo dado de baja, sin forma de deshacerlo](capturas/c23b-activo-dado-de-baja-sin-deshacer.png)

*Un activo dado de baja, sin forma de deshacerlo.*

También: [c23c](capturas/c23c-la-baja-se-calcula-en-dos-sitios.png). Afecta a tres de los cuatro convenios de
depreciación; el que viene por defecto, mes completo, sale bien. Código:
`fixed-assets/fixed-assets.service.ts:601-714` y, en el cliente,
`features/accounting/fixed-assets/fixed-asset-dispose.page.ts`.

**Por qué está mal.** El mismo cálculo vive en dos sitios y dan distinto. Y un error al vender un activo no
tiene remedio dentro del producto. ERPNext recupera un activo retirado (`restore_asset`; una venta se deshace
cancelando su factura), y Business Central cancela movimientos de activos con «Cancel Entries».

**Cómo debería ser.** El servidor da la vista previa y la pantalla solo la muestra, como ya ocurre con los demás
eventos del activo (`events/preview`). La baja es un evento más, con su anulación.

**Se acepta cuando.** La pantalla y el asiento dan la misma cifra con los cuatro convenios, y una baja se puede
anular mientras el período esté abierto.

#### C-35. El ejercicio siempre va de enero a diciembre

**Qué pasa.** El ejercicio se crea de enero a diciembre y no hay dónde cambiarlo. Pero el propio producto, en
las declaraciones anuales de República Dominicana, deja elegir cuatro cierres: marzo, junio, septiembre y
diciembre. Una empresa que cierra en junio puede pedir su IR-2 a junio y no puede llevar su ejercicio.

![La declaración anual admite cuatro cierres; el mayor, solo diciembre](capturas/c35c-la-declaracion-ofrece-cierres-que-el-mayor-no-admite.png)

*La declaración anual admite cuatro cierres; el mayor, solo diciembre.*

También: [c35a](capturas/c35a-ajustes-sin-fecha-de-cierre-del-ejercicio.png),
[c35b](capturas/c35b-el-ejercicio-siempre-empieza-en-enero.png). Código:
`accounting/provisioning/tenant-bookkeeping.provisioner.ts:465`, `accounting/period-status.ts:286`,
`consolidation/consolidation.service.ts:298`; frente a `markets/do/returns/income-tax-ir2.ts:59`
(`closingMonths: [3, 6, 9, 12]`).

**Por qué está mal.** La ley reconoce esos cierres: el [Código
Tributario](../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf),
artículo 300, párrafo I, deja a las personas jurídicas «elegir entre las siguientes fechas de cierre: 31 de
marzo, 30 de junio y 30 de septiembre» (página 82). Para esas empresas el cierre anual no sirve, y cada informe
se abre con un ejercicio que no es el suyo. En la competencia es un dato básico: Odoo («its duration and end
date can vary»), Business Central («the fiscal year ends on June 30 rather than December 31») y ERPNext, que
además admite ejercicios más cortos o más largos de doce meses.

**Lo que ya está hecho.** El núcleo lo admite: crear un ejercicio recibe la fecha de inicio como parámetro, y
hay una prueba que numera un ejercicio de julio a junio (`accounting/ledger-integrity.spec.ts:293`). Solo que
quien lo llama siempre escribe `-01-01`.

**Cómo debería ser.** La empresa elige el mes de cierre al registrarse, entre los que admite su país. Se puede
cambiar mientras no haya asientos; después, con un proceso guiado que crea un ejercicio corto y pide la
autorización de la DGII, que el mismo párrafo exige solicitar al menos un mes antes. **[PC]:** confirmar que ese
texto sigue vigente.

**Se acepta cuando.** Una empresa con cierre en junio completa un ciclo entero: doce meses, cierre anual,
estados del ejercicio y declaración.

### 6.2 Gravedad MEDIA

#### C-04. Una cuenta inactiva o vencida sigue recibiendo asientos

**Qué pasa.** La vigencia de una cuenta solo se mira al crear un asiento, no al corregirlo: un asiento corregido
hacia una cuenta vencida se contabilizó. Y nadie mira si la cuenta está activa. Además, el formulario de la
cuenta permite desactivarla aunque tenga movimientos; la acción específica de la API lo rechaza (400).

![Un asiento contabilizado en una cuenta inactiva](capturas/c04b-asiento-contabilizado-en-la-cuenta-inactiva.png)

*Un asiento contabilizado en una cuenta inactiva.*

También: [c04a](capturas/c04a-cuenta-inactiva.png). Código:
`financial-reporting/guards/temporal-validity.guard.ts` (solo en
`journal-entries/journal-entries.controller.ts:55-57`).

**Por qué está mal.** «Inactiva» no significa nada si se puede seguir usando. ERPNext lo impide en la
contabilización: «Cannot create accounting entries against disabled accounts: {0}».

**Cómo debería ser.** Una función `assertPostable(cuenta, fecha)` dentro de `prepare()`: activa, vigente, no
bloqueada y de detalle. Todos los caminos pasan por ahí, y el formulario usa la misma regla para desactivar.

**Se acepta cuando.** Crear, corregir, importar y contabilizar desde un documento dan la misma respuesta ante
una cuenta inactiva.

#### C-10. Se pueden eliminar diarios que el producto necesita

**Qué pasa.** ACT-FIJOS y AJU-INF, donde el producto registra los activos y la inflación, se eliminan sin
objeción (204). Desde entonces no se puede dar de alta ningún activo (`journal_code_not_found`). Y un asiento
manual se puede contabilizar en Ventas, Cierre o Nómina.

![Diarios del producto que se pueden eliminar](capturas/c10a-diarios-del-producto-que-se-pueden-eliminar.png)

*Diarios del producto que se pueden eliminar.*

![El asiento manual ofrece los trece diarios (la lista se desplegó para la captura)](capturas/c10b-el-asiento-manual-ofrece-todos-los-diarios.png)

*El asiento manual ofrece los trece diarios (la lista se desplegó para la captura).*

También: [c10c](capturas/c10c-dos-listas-de-los-diarios-del-producto.png). El formulario de un diario se abre
con `journal_entries:view` y se guarda con `accounting:manage_ledgers`: quien no lo tiene se entera al final.

**Por qué está mal.** Existe un catálogo único, `contracts/ledger-posting/system-journals.ts`, escrito para que
esto no volviera a pasar; pero la protección usa otra lista, escrita a mano, a la que le faltan dos códigos. Un
asiento manual en Ventas descuadra el libro de ventas sin ninguna factura.

**Cómo debería ser.** La protección lee el catálogo. Cada diario dice si admite asientos manuales, como Odoo
limita las cuentas de cada diario («Allowed accounts»), y el formulario ofrece solo esos.

**Se acepta cuando.** Añadir un diario al catálogo lo protege sin tocar nada más, y un asiento manual en Ventas
responde 422.

#### C-12. «Asientos» y «Libro: diario» son la misma lista, y ninguna sirve del todo

**Qué pasa.** Son dos entradas de menú sobre los mismos registros. «Asientos» no busca ni filtra. «Libro:
diario» busca y filtra, pero no enseña el estado, no permite actuar y al exportar ignora los filtros: 6 filas en
pantalla y 387 líneas en el archivo (el botón solo lo dice al pasar el ratón). «Revertir» solo existe con el
botón derecho; el «···» visible no abre un menú, lleva al formulario.

![Asientos: sin buscar ni filtrar](capturas/c12a-asientos-sin-buscar-ni-filtrar.png)

*Asientos: sin buscar ni filtrar.*

![Libro diario: los mismos asientos, con otras capacidades](capturas/c12b-libro-diario-la-misma-lista.png)

*Libro diario: los mismos asientos, con otras capacidades.*

![Revertir solo aparece con el botón derecho](capturas/c12c-revertir-solo-con-el-boton-derecho.png)

*Revertir solo aparece con el botón derecho.*

**El libro diario de verdad ya está hecho, y ninguna pantalla lo usa.** `POST /reports/generate` con el tipo
`journal` devuelve solo lo contabilizado, en orden cronológico, por libro y diario, con totales. Se probó con
diciembre: 38 asientos, 2,810,622 en cada lado ([salida](evidencias/salidas/libro-diario-api.txt)).

Código: `features/accounting/journal-entries/journal-entries.page.html:52` y `.page.ts:55-79`; en el servidor,
`accounting/ledgers.service.ts:250` y `reports/reports.controller.ts:79`.

**Por qué está mal.** Quien busca un asiento y quiere revertirlo necesita las dos pantallas y saber que existe
un menú escondido. En Business Central se revierte desde todas las páginas de movimientos: «You can reverse
entries from all Ledger Entries pages».

**Cómo debería ser.** «Asientos» es la lista de trabajo, con búsqueda, filtros y acciones visibles, como ya lo
es la de activos fijos. «Libro diario» es un informe y se conecta al que ya existe en la API; falta imprimirlo
con el formato que exija la ley **[PC]**.

**Se acepta cuando.** Encontrar un asiento por número, importe o cuenta y revertirlo se hace en una pantalla,
sin el botón derecho.

#### C-13. Un asiento solo se puede ver dentro de un formulario

**Qué pasa.** No hay vista de lectura. Todo enlace a un asiento abre `/edit`, con campos que parecen editables,
importes sin formato, y sin número, estado, autor ni fecha de contabilización en el encabezado. Quien solo puede
consultar recibe «Acceso denegado». Un asiento pendiente no se corrige, no se retira y no se elimina. «Guardar
asiento» contabiliza en el acto: no hay borrador. Y los adjuntos existen en la API, con sus cuatro rutas, sin
pantalla.

![La única forma de ver un asiento contabilizado](capturas/c13a-el-asiento-solo-se-ve-en-un-formulario.png)

*La única forma de ver un asiento contabilizado.*

![Un asiento pendiente: solo queda cerrar](capturas/c13b-asiento-pendiente-no-se-corrige-ni-se-retira.png)

*Un asiento pendiente: solo queda cerrar.*

**El borrador está a medio construir.** El servidor ya tiene escrito el paso «borrador → enviar a aprobación»
(`submitForApproval`, `journal-entries/journal-entries.service.ts:1107`) y nadie lo llama. La bandeja de inicio,
la lista de cierre y el filtro «Borrador» del diario buscan asientos en ese estado, y ningún camino deja uno: 0
de 1,939 en la base de pruebas.

**Por qué está mal.** El asiento es el documento central del módulo y no tiene ficha. En Business Central el
diario es provisional hasta contabilizar («The information that you enter in a journal is temporary and can be
changed while it's in the journal») y admite enlaces de soporte para el auditor. Y el [Código
Tributario](../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf)
pide «que los registros contables estén respaldados por los comprobantes correspondientes» (artículo 44, literal
h) y conservarlos diez años (artículo 50, literal h): hoy ese soporte no se puede adjuntar desde la pantalla.

**Cómo debería ser.** `/accounting/journal-entries/:id` como documento, con la misma pieza que usa el activo
fijo: encabezado, líneas, origen, adjuntos, historia y acciones. «Guardar borrador» y «Contabilizar» separados,
con permiso propio. Un pendiente se puede retirar o corregir, y al revertir se elige la fecha.

**Se acepta cuando.** Una persona con solo `journal_entries:view` abre cualquier asiento desde cualquier enlace.

#### C-14. Un asiento automático no dice de qué documento viene

**Qué pasa.** El asiento de una factura de proveedor, un pago o un cobro dice «Este asiento lo generó un
documento y se corrige desde él», y no dice cuál. El de una factura de venta sí lo enlaza. El «Mapa de
relaciones» sí los encuentra todos. Y un asiento recurrente no se puede revertir (400), aunque sí corregir.

![Un asiento de compra que no nombra su factura](capturas/c14a-asiento-de-compra-sin-su-documento.png)

*Un asiento de compra que no nombra su factura.*

![El mapa de relaciones sí la encuentra](capturas/c14c-el-mapa-de-relaciones-si-lo-encuentra.png)

*El mapa de relaciones sí la encuentra.*

También: [c14b](capturas/c14b-asiento-de-venta-con-su-documento.png),
[c14d](capturas/c14d-el-origen-se-adivina-por-la-clave.png). Código: `journal-entries/entry-origin.ts` deduce el
origen leyendo la clave de idempotencia, y compras, cobros y tesorería no la envían.

**Por qué está mal.** Se manda al usuario a un documento sin decirle cuál. Y hay dos reglas para decidir si un
asiento es «del sistema», que se contradicen con los recurrentes (`entry-origin.ts:15-19` y
`journal-entries/journal-entries.service.ts:1202`). ERPNext guarda en cada movimiento `voucher_type` y
`voucher_no`.

**Cómo debería ser.** El asiento guarda `source_type` y `source_id`; los escribe el contrato de contabilización
y son obligatorios para todo módulo. La pantalla, el mapa y el mayor leen de ahí.

**Se acepta cuando.** Todo asiento automático enlaza su origen, y una prueba falla si un módulo contabiliza sin
declararlo.

#### C-16. El plan de cuentas esconde las cuentas que tiene

**Qué pasa.** Abre con las cinco raíces y anuncia «Mostrando 5 cuentas» de 63. Al filtrar por «Inactiva»
responde «No se encontraron cuentas · Agrega una nueva cuenta para empezar a gestionar tu catálogo», y hay una
inactiva: el filtro la encuentra, y después la esconde porque su grupo está plegado. «Eliminar» se ofrece en 51
de 60 cuentas y siempre falla, porque la API no tiene esa ruta
([v18a](capturas/v18a-propietario-eliminar-cuenta.png),
[v18b](capturas/v18b-propietario-eliminar-cuenta-404.png)).

![El filtro «Inactiva» no encuentra la cuenta inactiva](capturas/c16c-filtro-inactivas-no-encuentra-la-cuenta-inactiva.png)

*El filtro «Inactiva» no encuentra la cuenta inactiva.*

También: [c16a](capturas/c16a-plan-de-cuentas-abre-con-cinco.png),
[c16b](capturas/c16b-segmentos-editables-con-cuentas-creadas.png) (la configuración de segmentos se deja editar
entera aunque el servidor la vaya a rechazar). Código:
`features/accounting/state/chart-of-accounts.state.ts:54`.

**Por qué está mal.** Un filtro que dice «no hay» cuando sí hay lleva a crear la cuenta otra vez.

**Cómo debería ser.** Un filtro o una búsqueda despliegan los grupos con resultados. El contador dice cuántas
hay. «Eliminar» se sustituye por «Desactivar» y «Bloquear», que la API ya tiene, con «Dónde se usa».

**Se acepta cuando.** Todo filtro muestra cada cuenta que cumple la condición, plegada o no.

#### C-18. La lista de cierre mezcla meses y sus enlaces no filtran

**Qué pasa.** Enero sale al 83 % por tres aprobaciones de **diciembre**: ese control no mira la fecha. Sus
enlaces llevan filtros en la dirección (`?periodId=…&status=…`) que la página «Asientos» no lee, así que abren
la lista completa. Faltan controles que sí importan: ni las facturas de venta sin emitir, ni el cuadre de
clientes y proveedores, ni la nómina o el inventario aportan nada.

![Enero, detenido por aprobaciones de diciembre](capturas/c18a-lista-de-cierre-de-enero.png)

*Enero, detenido por aprobaciones de diciembre.*

Código: `accounting/closing-checklist.service.ts:63-101`. Los únicos proveedores de pendientes son compras,
conciliación bancaria y activos fijos.

**Por qué está mal.** Una lista de cierre que acusa al mes equivocado se deja de mirar. Odoo pide comprobar
antes de cerrar «that all customer invoices have been created and confirmed and that there are no draft
invoices».

**Cómo debería ser.** Cada punto cuenta solo lo de su mes y abre la lista ya filtrada. Ventas, cobros, nómina e
inventario registran sus pendientes en el mismo registro, que ya está pensado para eso.

**Se acepta cuando.** Cada enlace abre exactamente los registros que el punto cuenta.

#### C-19. El balance filtrado por centro de costo da una falsa alarma

**Qué pasa.** Al filtrar el balance por un centro de costo aparece en rojo «El balance no cuadra: activos y
pasivos más patrimonio difieren en RD$348,000.00», y debajo «No hay movimientos contabilizados en este rango».

![Una alarma de descuadre que no existe](capturas/c19a-balance-por-centro-de-costo-no-cuadra.png)

*Una alarma de descuadre que no existe.*

**Por qué está mal.** Solo las líneas de gasto llevan centro de costo; bancos y proveedores no. Un balance por
dimensión no puede cuadrar, y anunciarlo como error asusta por algo normal.

**Cómo debería ser.** El balance no ofrece filtro de dimensión salvo que la empresa equilibre sus asientos por
dimensión. Ese filtro pertenece al estado de resultados.

**Se acepta cuando.** Ningún filtro disponible produce un aviso de descuadre con los libros cuadrados.

#### C-20. La importación no lee el CSV del propio producto y calla por qué

**Qué pasa.** Excel en español guarda los CSV con punto y coma, y así los exporta también VIRTEX. El importador
de asientos solo entiende la coma y responde «No se pudo procesar el archivo. Revisa el formato e inténtalo de
nuevo». El servidor sí explica el motivo; la pantalla lo descarta. Y el mismo archivo se puede importar dos
veces: dos asientos de 300,000, sin aviso.

![Un CSV con punto y coma no se lee, y no se dice por qué](capturas/c20a-csv-con-punto-y-coma-no-se-lee.png)

*Un CSV con punto y coma no se lee, y no se dice por qué.*

![El mismo archivo, importado dos veces](capturas/c20b-el-mismo-archivo-importado-dos-veces.png)

*El mismo archivo, importado dos veces.*

También: [c20c](capturas/c20c-la-importacion-calla-el-motivo.png). Código:
`features/accounting/journal-entries/import/import.page.ts:112,175,192`.

**Por qué está mal.** Quien exporta de VIRTEX y vuelve a importar fracasa sin saber qué cambiar. Y un doble clic
en el archivo duplica la contabilidad.

**Cómo debería ser.** Detectar el separador (o elegirlo, como ya se elige el decimal), mostrar el motivo que da
el servidor, ofrecer un archivo de ejemplo y avisar si la huella del archivo ya se importó.

**Se acepta cuando.** Un archivo exportado por el producto se importa sin tocarlo, y repetirlo pide
confirmación.

#### C-21. La consolidación pide un mapa de cuentas que no tiene pantalla

**Qué pasa.** La corrida advierte «Sin mapa de consolidación para QA- Filial Santiago». La API permite
guardarlo; ninguna pantalla lo ofrece. El balance consolidado mezcla activo, pasivo y patrimonio en una tabla
sin títulos ni subtotales, y no se exporta. Tampoco tienen pantalla las operaciones entre compañías, aunque la
consolidación las elimina leyendo esos registros.

![La consolidación pide un mapa que no se puede escribir](capturas/c21a-consolidacion-pide-un-mapeo-que-no-tiene-pantalla.png)

*La consolidación pide un mapa que no se puede escribir.*

**Por qué está mal.** Es una función que se contrata con el plan y no se puede completar. En Odoo el mapa se
escribe en la propia cuenta: «In the Mapping tab, enter a code in the corresponding company Code column to map
the account».

**Cómo debería ser.** Una pestaña «Consolidación» en la cuenta, con la cuenta del grupo; una pantalla de
operaciones entre compañías; y el estado consolidado con el mismo diseño que los demás.

**Se acepta cuando.** Una corrida sin advertencias se consigue sin usar la API. Conviene que la eliminación use
la cuenta con la que se contabilizó cada operación, no la configurada hoy
(`consolidation/consolidation.service.ts`, consulta de `eliminateIntercompanyFunding`; leído en el código, sin
probar).

#### C-22. Un mismo concepto con tres nombres

**Qué pasa.** El libro paralelo se llama «Multilibros» en el menú, «Libros contables» en la lista y «Libro
mayor» en su formulario, que es también el nombre del informe de movimientos. Al guardarlo se abre ese informe,
no la lista.

![«Multilibros» en el menú, «Libros contables» en la pantalla](capturas/c22a-multilibros-o-libros-contables.png)

*«Multilibros» en el menú, «Libros contables» en la pantalla.*

![«Nuevo libro mayor»: el tercer nombre](capturas/c22b-nuevo-libro-mayor.png)

*«Nuevo libro mayor»: el tercer nombre.*

Código: `features/accounting/ledger-form/app-ledger-form-page.ts:66,72,104`. Hay más casos en la [sección
8.2](#82-cómo-se-llaman-las-cosas).

**Por qué está mal.** «Elige el libro mayor» puede significar dos cosas distintas en el mismo módulo.

**Cómo debería ser.** Un glosario único. La vista se llama «Libros paralelos» en el menú, en la lista y en el
formulario; el campo del asiento dice «Libro»; y «Libro mayor» queda para el informe. Al guardar se vuelve a la
lista.

**Se acepta cuando.** Una comprobación automática compara el menú, la pestaña y el título de cada vista.

#### C-26. Tres catálogos que solo se pueden mirar

**Qué pasa.** «Condiciones de pago» no es un catálogo: calcula una tabla con lo escrito en cada cliente («Sin
nombre · 0 · 1»). «Monedas» es una lista de 25 que no deja elegir las que usa la empresa. «Impuestos» no se
puede editar, aunque la API sí; y por la API se puede cambiar el porcentaje de una tasa sin fecha de vigencia.

![Condiciones de pago: ni tabla ni API detrás](capturas/c26a-condiciones-de-pago-no-es-un-maestro.png)

*Condiciones de pago: ni tabla ni API detrás.*

También: [c26b](capturas/c26b-monedas-solo-lectura.png), [c26c](capturas/c26c-impuestos-sin-editar.png).

**Por qué está mal.** Una condición escrita a mano en cada cliente se escribe de cinco maneras y no permite
plazos ni descuentos. En Odoo y en Business Central es un maestro («Specify payment terms to manage due dates
and calculate possible payment discounts»). El comentario del propio código reconoce que se quitó un catálogo
inventado: fue lo correcto, y falta el real.

**Cómo debería ser.** Un catálogo de condiciones con plazos y descuentos, que clientes, proveedores y facturas
elijan. Monedas activas por empresa. Impuestos con edición, donde cambiar la tasa crea una vigencia nueva y no
reescribe la anterior. Los tres, en Ajustes o en Impuestos, no en Contabilidad.

**Se acepta cuando.** Cambiar una condición de pago en un sitio cambia la de todos los clientes que la usan.

#### C-29. El buscador general no encuentra cuentas ni asientos

**Qué pasa.** Buscar un número de asiento o el nombre de una cuenta en la barra superior no devuelve nada. Solo
busca facturas, clientes y productos.

![Buscar un asiento por su número no devuelve nada](capturas/c29a-buscar-un-asiento-por-su-numero.png)

*Buscar un asiento por su número no devuelve nada.*

También: [c29b](capturas/c29b-buscar-una-cuenta-por-su-nombre.png). Código: solo hay tres fuentes de búsqueda
(`invoices`, `customers`, `inventory`).

**Por qué está mal.** El número de asiento es lo que se dicta por teléfono o se escribe en un papel de trabajo.
Como la lista de asientos tampoco busca (C-12), solo queda pasar páginas.

**Cómo debería ser.** Dos fuentes más en el registro que ya existe: cuentas (código y nombre) y asientos
(número, descripción e importe), respetando los permisos.

**Se acepta cuando.** Pegar un número de asiento lo abre.

#### C-30. La evidencia de un ajuste de auditoría no se puede abrir

**Qué pasa.** La lista promete que cada ajuste «queda registrado con su evidencia». Sin política de aprobación,
el ajuste se contabiliza al enviarlo y adjuntar la carta responde 403. Con política, la evidencia se adjunta y
ya no se puede abrir: se ve su nombre, sin enlace ni descarga.

![La evidencia adjunta no se puede abrir](capturas/c30b-evidencia-adjunta-que-no-se-puede-abrir.png)

*La evidencia adjunta no se puede abrir.*

También: [c30a](capturas/c30a-ajuste-de-auditoria-contabilizado-sin-evidencia.png). Código:
`features/accounting/audit-adjustments/audit-adjustment-detail/audit-adjustment-detail.page.html:102-115`.

**Por qué está mal.** La evidencia existe para leerla. Guardarla y no poder verla es igual que no tenerla.

**Cómo debería ser.** La evidencia se adjunta en el formulario, antes de enviar, y es obligatoria si la empresa
lo decide. Se descarga con la misma tubería segura de los demás archivos y su lectura queda auditada. La
respuesta de la API no expone la clave interna del archivo.

**Se acepta cuando.** Un auditor abre desde la ficha la misma carta que se adjuntó.

#### C-31. El mayor no tiene una puerta pública

**Qué pasa.** Las ocho carpetas del mayor se necesitan entre sí y, además, 17 carpetas ajenas importan su
interior: 110 imports de entidades, servicios y DTO.

![Quién entra al interior del mayor](capturas/c31c-el-puerto-del-mayor-y-quien-entra-por-dentro.png)

*Quién entra al interior del mayor.*

También: [c31a](capturas/c31a-imports-entre-las-carpetas-del-mayor.png),
[c31b](capturas/c31b-un-solo-ciclo-real-de-forwardref.png). El análisis completo, con el veredicto sobre las
secciones 2.2 y 3.1 que se pidió verificar, está en la [sección 9](#9-cómo-está-construido-por-dentro).

**Por qué está mal.** Sin una superficie pública, cualquier módulo puede contabilizar o leer saldos a su manera,
y cada uno repite o se salta un control. Es la causa de fondo de C-02, C-04, C-10 y C-14.

**Cómo debería ser.** Un solo contexto con dos contratos: contabilizar y consultar.

**Se acepta cuando.** La puerta de CI mide los ciclos dentro del módulo y ninguna carpeta ajena importa el
interior.

#### C-32. Treinta y dos entradas ordenadas por tipo de ventana

**Qué pasa.** El menú agrupa por «Documentos», «Análisis» y «Configuración». Una misma tarea queda repartida: el
cierre tiene seis entradas en dos grupos, y los activos fijos, cuatro en tres. Entre las vistas hay seis tramos
cortados y dos a medias; el principal, del mayor al asiento.

![Los enlaces que hay y los que faltan entre las vistas](capturas/c32c-enlaces-entre-las-vistas.png)

*Los enlaces que hay y los que faltan entre las vistas.*

También: [c32a](capturas/c32a-el-menu-de-hoy.png),
[c32d](capturas/c32d-la-depreciacion-bajo-ventas-compras-caja-y-bancos.png),
[v08a](capturas/v08a-contabilidad-32-entradas-en-una-barra.png). El detalle y la propuesta, en la [sección
8](#8-arquitectura-de-la-información).

**Por qué está mal.** Nadie piensa «necesito un documento»; piensa «tengo que cerrar el mes».

**Cómo debería ser.** Seis grupos por tarea, y dos áreas propias: Activos fijos e Impuestos.

**Se acepta cuando.** Las tareas de la [sección 8.6](#86-cómo-se-comprueba) se completan sin volver al menú.

#### C-33. Los estados financieros no se comparan, no se abren y no se imprimen

**Qué pasa.** Los cuatro estados ofrecen dimensión, fechas, «Exportar» (CSV) y «Actualizar». No hay columna del
año anterior ni del presupuesto, no hay PDF y, salvo en la balanza, ninguna cifra lleva a su detalle. Además, el
«Resultado del ejercicio» del balance suma años anteriores sin cerrar: 140,000 frente a los 40,000 del
ejercicio.

![El estado de resultados: sin comparación y sin enlaces](capturas/c33a-estado-de-resultados-sin-comparar-ni-abrir.png)

*El estado de resultados: sin comparación y sin enlaces.*

**Por qué está mal.** Un estado sin el período anterior cuesta interpretarlo, y no cumple la NIC 1, que pide
presentar «comparative information in respect of the preceding period for all amounts» ([párrafo
38](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2024/issued/ias1.html)). La [NIIF
18](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/),
que la sustituye para ejercicios desde el 1 de enero de 2027, cambia además las categorías del estado de
resultados **[PC: fecha de adopción en República Dominicana]**. Odoo compara períodos y despliega cada línea;
Business Central trae balance, resultados, flujo y utilidades retenidas, y los puede comparar con el
presupuesto.

**Cómo debería ser.** Período anterior y presupuesto como columnas, niveles que se pliegan, cada cifra abre su
mayor, y PDF con el encabezado de la empresa. El balance separa «Resultados de ejercicios anteriores sin
cerrar».

**Se acepta cuando.** Desde cualquier cifra se llega al asiento en dos pasos, y el PDF se puede firmar.

#### C-34. Un devengo que «se revierte el mes siguiente» no se puede revertir

**Qué pasa.** La API permite registrar un gasto devengado que se revierte solo el mes siguiente. La tarea que
debía hacerlo, `AutoReversalService`, no está registrada en ningún módulo desde que se escribió: nunca se ha
ejecutado. Y tampoco se puede a mano. Se probaron las tres vías: la función de la tarea (400), revertir (400) y
corregir (409). Mientras tanto, el cierre de diciembre queda en 75 % pidiendo «Devengos pendientes de revertir»,
con un enlace que abre la lista sin filtrar.

![El cierre pide algo que el producto no permite hacer](capturas/c34b-el-cierre-pide-revertir-lo-que-no-se-puede.png)

*El cierre pide algo que el producto no permite hacer.*

También: [c34a](capturas/c34a-la-tarea-que-revierte-los-devengos-no-esta-registrada.png). Código:
`journal-entries/auto-reversal.service.ts:28,39`; los proveedores de
`journal-entries/journal-entries.module.ts:81-108` no la incluyen.

**Por qué está mal.** El gasto queda contado dos veces: en el devengo y en la factura real. La gravedad es media
porque hoy ninguna pantalla crea devengos; solo la API. La auditoría de septiembre ([líneas 322 y
543](../2026-09-AUDITORIA-FINANZAS-CONTABILIDAD.md)) dio esta tarea por funcionando, y no lo estaba.

**Cómo debería ser.** Registrar la tarea y permitir que el libro revierta lo que él mismo marcó como reversible.
Business Central trata esto como un diario recurrente que revierte al día siguiente («RF Reversing Fixed»).

**Se acepta cuando.** Una prueba crea un devengo, avanza un mes y lo encuentra revertido; y un control de CI
falla si una clase con `@Cron`, `@Processor` u `@OnEvent` no es proveedor de ningún módulo.

#### C-36. Los libros paralelos están a medias

**Qué pasa.** Se pueden crear libros (NIIF, fiscal) y registrar valuaciones en cada uno. Pero ningún informe
deja elegir el libro, el servicio que los compara no está registrado en ningún módulo, los mapeos entre libros
no tienen pantalla y el cierre anual solo traslada el resultado del libro principal.

![Qué partes de los libros paralelos están conectadas](capturas/c36a-los-libros-paralelos-a-medias.png)

*Qué partes de los libros paralelos están conectadas.*

Código: `financial-reporting/comparative-reporting.service.ts:28`,
`accounting/result-transfer.service.ts:104,168`.

**Por qué está mal.** Se ofrece llevar dos contabilidades y no se puede leer la segunda sin cambiar la primera
(C-06).

**Cómo debería ser.** Selector de libro en cada informe, cierre anual por libro y pantalla de mapeos. Mientras
no esté completo, la entrada debería estar oculta: es mejor no ofrecerlo que ofrecerlo a medias.

**Se acepta cuando.** Se cierra un año en dos libros y cada uno queda en cero en sus cuentas de resultado.

#### C-41. El evento «Asiento contabilizado» solo corre con los aprobados

**Qué pasa.** El diseñador de flujos ofrece el evento «Asiento contabilizado» y promete que «cada evento inicia
una ejecución». Se publicó un flujo con ese evento y se contabilizaron cuatro asientos: corrió solo con el que
había pasado por aprobación. La ejecución lo llama «600bb7b1», un trozo de su identificador, y su enlace da
«Página no encontrada». A la inversa, la actividad de Inicio dice «contabilizado» de un asiento que solo estaba
pendiente.

![El diseñador ofrece el evento y promete una ejecución por cada uno](capturas/c41a-el-disenador-promete-una-ejecucion-por-asiento.png)

*El diseñador ofrece el evento y promete una ejecución por cada uno.*

![Cuatro asientos contabilizados, una sola ejecución](capturas/c41b-solo-corre-con-el-asiento-aprobado.png)

*Cuatro asientos contabilizados, una sola ejecución.*

También: [c41c](capturas/c41c-el-enlace-del-flujo-no-lleva-al-asiento.png),
[c41d](capturas/c41d-un-asiento-pendiente-figura-como-contabilizado.png). Código: el evento se emite en
`journal-entries/journal-entries.service.ts:1176`, el camino de la aprobación, y no en `markPosted` (:704), por
donde pasan todos. Además se emite antes de confirmar la transacción. El enlace está en
`workflow-engine/events/workflow-event.catalogue.ts:246`.

**Por qué está mal.** Un control automático que no corre es peor que no tenerlo: la empresa cree que revisa cada
asiento. Y las direcciones se escriben a mano en cada sitio; la de la bandeja de aprobaciones está rota por lo
mismo (C-02).

**Cómo debería ser.** El evento sale de `markPosted` una vez confirmada la transacción, como ya hace compras
(`accounts-payable/accounts-payable.service.ts:1195`). Lleva número, fecha, importe, diario y origen, para que
el flujo pueda filtrar. Las direcciones salen de un catálogo compartido con el cliente.

**Se acepta cuando.** Registrar, importar y depreciar disparan el flujo, una vez por asiento, y su enlace lo
abre.

### 6.3 Gravedad BAJA y preventivo

| ID | Qué pasa | Cómo debería ser | Capturas |
|---|---|---|---|
| <a id="c-24"></a>**C-24. Cuatro pantallas de activos fijos se ven mal** | El selector de depreciación fiscal se sale del panel; en categorías un nombre ocupa diez líneas; la compra se identifica como «d62e663b»; la revaluación de la clase muestra un error y deja «Guardar» activo | Anchos mínimos por columna, número de factura del proveedor y «Guardar» desactivado hasta tener una vista previa válida | [c24a](capturas/c24a-depreciacion-fiscal-se-sale-del-panel.png), [c24b](capturas/c24b-categorias-columnas-ilegibles.png), [c24c](capturas/c24c-la-compra-se-identifica-con-un-codigo-interno.png), [c24d](capturas/c24d-revaluacion-de-la-clase-error-y-guardar.png) |
| <a id="c-25"></a>**C-25. El ajuste por inflación se enseña como error a quien no le aplica** | Con la política «No se aplica», la pantalla muestra una caja roja: «No hay una serie de índices elegida». La entrada sale en todas las empresas | Ocultar la entrada donde no aplique; el ajuste de la empresa, en Ajustes | [c25a](capturas/c25a-ajuste-por-inflacion-no-se-aplica-y-error.png) |
| <a id="c-27"></a>**C-27. Para usar una plantilla hay que entrar a editarla** | «Registrar asiento» está al final del formulario que modifica la plantilla | «Usar plantilla» en la lista y en «Nuevo asiento» | [c27a](capturas/c27a-usar-la-plantilla-dentro-de-su-edicion.png) |
| <a id="c-28"></a>**C-28. La pestaña «Mapeos» pide datos que nadie lee** | Tres campos (categoría de balance, de resultados y de flujo) que ningún informe consulta | Usar la categoría de flujo (C-17) y quitar las otras dos hasta que exista un diseñador de estados | [c28a](capturas/c28a-mapeos-datos-que-nadie-lee.png) |
| <a id="c-38"></a>**C-38. La fusión promete avisar y no avisa** | «Te avisaremos al terminar»: el servidor emite `job-status` y nadie lo escucha en el cliente. Además dice que los movimientos pasan a la cuenta de destino y, a la vez, que se quedan en la de origen | Un aviso en el centro de notificaciones y un solo texto, el que es verdad | [c38a](capturas/c38a-el-resultado-de-la-fusion-no-llega.png) |
| <a id="c-39"></a>**C-39. Siete pantallas usan la fecha del navegador** | Períodos, presupuesto, depreciación, tesorería, antigüedad, declaraciones y depreciación fiscal toman el día del equipo, no el de la empresa | `tenantToday()`, como el resto del producto | [c39a](capturas/c39a-fechas-del-navegador.png) |
| <a id="c-40"></a>**C-40. Deudas pequeñas** | Textos en español fijos en el servidor («Reapertura de período: …», meses); las líneas de un asiento se ordenan por un identificador aleatorio; el estado «Fallido» de un ajuste nunca se guarda; dos servicios sin registrar; Multilibros y dos informes comparten controlador | Claves de traducción, número de línea, borrar lo muerto y separar configuración de informes | — |
| <a id="c-37"></a>**C-37. PREVENTIVO. Todo saldo se suma desde el primer asiento** | Con 300,000 asientos: balance 267 ms, balanza 300 ms, mayor de un mes 455 ms, flujo de efectivo 1.8 s. Es aceptable hoy | Una foto de saldos por ejercicio cerrado, que no cambia. ERPNext la llama `account_closing_balance` | [c37a](capturas/c37a-tiempos-con-volumen.png) |

## 7. ¿Cuadran los números?

**Sí, con una excepción que tiene nombre: C-01.** Cada estado se comparó con una suma independiente, hecha en
SQL sobre las líneas de los asientos, en dos empresas y tres ejercicios.

![Cada estado contra una suma independiente en la base de datos](capturas/c40a-cuadre-de-los-estados.png)

*Cada estado contra una suma independiente en la base de datos.*

- **El libro es íntegro.** Ningún asiento descuadrado, y ninguna de las 38 cuentas de las tres balanzas
  es distinta de la base.
- **Los estados leen bien.** Activo, pasivo, resultado y mayor de caja, bancos, clientes y proveedores
  dan la misma cifra que la base.
- **Lo que no coincide entre estados es exactamente lo mal tipado:** 77,000 en una empresa y 30,000 en
  la otra ([C-01](#c-01-quien-llama-elige-el-tipo-del-asiento-y-los-estados-dejan-de-coincidir)).

La comprobación se repite con [`cuadre-de-estados.mjs`](herramientas/cuadre-de-estados.mjs). Salidas: [Conta33
2026](evidencias/salidas/cuadre-conta33-2026.txt), [Conta33P 2026](evidencias/salidas/cuadre-conta33p-2026.txt)
y [Conta33P 2025](evidencias/salidas/cuadre-conta33p-2025.txt).

**No se compararon así** la consolidación, las declaraciones ni la depreciación fiscal: se revisaron en pantalla
y en el código, y tienen sus propias pruebas en el proyecto.

**Por qué las pruebas del proyecto no lo vieron.** Ya existe una que pasa los mismos asientos por los cuatro
estados, y es buena (`accounting/ledger-integrity.spec.ts:607`). Pero usa seis asientos sencillos: ninguno viene
marcado como cierre, el préstamo es a largo plazo y el equipo se paga al contado. **Cómo debería quedar:** esa
prueba con los casos de C-01 y C-17, y esta comparación contra la base en cada cambio.

## 8. Arquitectura de la información

La arquitectura de la información es cómo se agrupan, se nombran y se conectan las vistas, y cómo se encuentran.
Se revisó aparte del código porque un módulo puede calcular bien y aun así esconder lo que sabe.

**Veredicto: no es correcta.** Está ordenada según cómo se construyó (documento, maestro, análisis,
configuración) y no según lo que la persona viene a hacer.

### 8.1 Cómo se agrupa

| Tarea | Entradas | Dónde están hoy |
|---|---|---|
| Registrar | 3 | Documentos |
| Consultar los libros | 3 | Análisis |
| **Cerrar** | **6** | **Documentos (5) y Configuración (1)** |
| Leer los estados | 5 | Análisis |
| **Activos fijos** | **4** | **Documentos, Análisis y Configuración** |
| Presupuestar | 2 | Documentos y Análisis |
| Impuestos | 2 | Análisis y Configuración |
| Catálogos del mayor | 4 | Maestros y Configuración |
| Lo que comparten otros módulos | 3 | Configuración |

El criterio de los cuatro grupos es el mismo en todo el producto, y en un módulo de seis entradas funciona. Con
32 deja de funcionar: «Análisis» tiene doce, y mezcla el libro mayor con las declaraciones de impuestos.

**Cómo debería ser.** Cinco reglas, y el menú que resulta de aplicarlas:

1. **Se agrupa por tarea**, en el orden en que ocurren en el mes: registrar, consultar, cerrar, informar.
2. **Una acción no es una entrada de menú.** «Ejecutar depreciación» vive dentro de Activos fijos y del
   cierre.
3. **Lo que lleva otra persona, con otro ciclo, tiene su propia área:** Activos fijos e Impuestos.
4. **Lo que comparten varios módulos va a Ajustes:** monedas, tipos de cambio y condiciones de pago.
5. **Lo que no aplica a la empresa no se enseña:** inflación, consolidación o libros paralelos.

![El menú propuesto: por tarea, con 18 entradas en Contabilidad](capturas/c32b-el-menu-propuesto.png)

*El menú propuesto: por tarea, con 18 entradas en Contabilidad.*

El destino de cada una de las 32 entradas está en el [mapa del
menú](evidencias/mapa-del-menu-de-contabilidad.md). Las direcciones de hoy se conservan como alias, porque los
favoritos y las pestañas guardadas las usan.

**Por qué así.** La competencia ordena por tarea y saca los activos fijos: Business Central tiene un área propia
para activos fijos y otra para «Period-end reporting and related tasks»; ERPNext separa el módulo `Assets` y
reparte su contabilidad en `Financial Reports`, `Payables` y `Receivables`; Odoo separa `Accounting`,
`Reporting` y `Configuration`, y concentra las fechas de bloqueo en una ventana. Y la guía de diseño archivada
en el propio repositorio pide que la navegación sea «short and easy to scan»
([`nav/usage.md:167`](../../fluent2/components/web/react/core/nav/usage.md)).

### 8.2 Cómo se llaman las cosas

El mismo objeto cambia de nombre entre el menú, la pestaña y la pantalla:

| Objeto | Menú | Pestaña | Pantalla | Propuesta |
|---|---|---|---|---|
| Libro paralelo | Multilibros | Libros contables | Libro mayor (formulario y campo del asiento) | **Libros paralelos**; en un asiento, «Libro» |
| Movimientos de una cuenta | Libro: mayor | Libro mayor | Libro mayor | **Libro mayor** |
| Informe cronológico | Libro: diario | Libro diario | Libro diario | **Libro diario** |
| Catálogo de cuentas | Plan de cuentas | Catálogo de cuentas | Catálogo de cuentas | **Plan de cuentas** |
| Lista de cierre | Cierre de período | Listas de cierre | Cierre de período | **Cierre del período** |
| Cierre del ejercicio | Cierre — anual | Cierre anual | Cierre anual | **Cierre anual** |
| Tasas | Impuestos | Impuestos | Tasas de impuesto | **Impuestos y tasas** |
| Plazos de cobro | Condiciones de pago | Términos de pago | Condiciones de pago | **Condiciones de pago** |
| Registro contra mayor | Conciliación registro↔mayor | igual | igual | **Conciliación con el mayor** |
| Último día del mes | — | — | «Fecha de cierre» | **Último día** |

Tres entradas ni siquiera se leen completas en la barra: «Consolidación del gru…», «Balanza de comproba…» y
«Categorías de activos…», sin aviso al pasar el ratón.

**Por qué importa.** Quien ayuda por teléfono dice «abre Multilibros» y la otra persona ve «Libros contables».
Las WCAG piden que el título diga dónde se está (criterio 2.4.2) y que las etiquetas describan su contenido
(2.4.6).

**Cómo debería ser.** Un glosario del módulo, con un término por concepto, del que salgan el menú, la pestaña y
el título. Hoy cada uno tiene su propia clave de traducción: por eso se separan.

### 8.3 Cómo se conecta

Seguir una cifra hasta su factura es la tarea más repetida de un contador. Hoy, desde el estado de resultados:

| Paso | Hoy | Propuesta |
|---|---|---|
| 1 | La cifra es texto: se anota la cuenta | Un clic en la cifra abre el mayor de esa cuenta, con el mismo período y libro |
| 2 | Menú → «Libro: mayor» → elegir la cuenta y las fechas | Un clic en la línea abre el asiento |
| 3 | La línea es texto: se anota el número | Un clic en el origen abre la factura |
| 4 | Menú → «Libro: diario» → buscar el número → abrir el asiento | |
| 5 | El asiento de compra no nombra su factura: «Mapa de relaciones» → abrir | |

Son dos vueltas al menú y dos datos anotados a mano, frente a tres clics. La [figura de los
enlaces](capturas/c32c-enlaces-entre-las-vistas.png) enseña los ocho tramos que faltan o van a medias.

**Lo que está bien:** la balanza abre el mayor conservando el período; el libro diario abre el asiento; un
activo enlaza su compra, sus corridas y sus asientos; el cierre anual enlaza cada tarea; y el «Mapa de
relaciones» encuentra casi todo.

### 8.4 Cómo se busca y se filtra

| Lista | Buscar | Filtrar | Páginas |
|---|---|---|---|
| Activos fijos | Sí | Estado, categoría y fecha de corte | Sí |
| Libro diario | Sí | Estado y fechas | Sí |
| Tipos de cambio | No | Moneda, tipo, ámbito y fechas | Sí |
| Ajustes de auditoría | No | Ejercicio | No |
| **Asientos** | **No** | **No** | Sí |
| Plan de cuentas | Sí | Tipo y estado, pero esconde los resultados ([C-16](#c-16-el-plan-de-cuentas-esconde-las-cuentas-que-tiene)) | No: trae todo |
| Libro mayor | No | Cuenta y fechas | **No: se corta en 100** |
| Recurrentes, plantillas, dimensiones, diarios, libros, presupuestos, impuestos, condiciones de pago, monedas y períodos | No | No | No |

La lista que más crece, «Asientos», es la única grande sin búsqueda. El buscador general tampoco la cubre
([C-29](#c-29-el-buscador-general-no-encuentra-cuentas-ni-asientos)). Las WCAG lo plantean así: «Provide at
least two options for reaching the same content» (criterio 2.4.5). Un asiento, hoy, solo se puede buscar en el
libro diario.

**Cómo debería ser.** Toda lista que pueda pasar de cincuenta filas lleva buscar, filtrar y paginar; la pieza
compartida ya lo sabe hacer (`searchable` y `vx-pager`). Los filtros van en la dirección, para que otra vista
pueda enlazar una lista ya filtrada. Eso arregla de paso los enlaces de la lista de cierre
([C-18](#c-18-la-lista-de-cierre-mezcla-meses-y-sus-enlaces-no-filtran)).

### 8.5 Qué objetos hay y cuáles tienen ficha

| Objeto | Cómo lo reconoce la persona | ¿Tiene ficha de lectura? | Qué debería mostrar |
|---|---|---|---|
| **Asiento** | GENERAL-2026-000145 | **No**, solo un formulario | Estado, autor, líneas, origen, adjuntos e historia |
| **Cuenta** | 1120 Bancos | **No**, un formulario y su mayor | Saldo, dónde se usa, bloqueos por período e historia de cambios |
| **Período** | Enero 2026 | **No** | Pendientes, quién lo cerró o reabrió, cuándo y por qué |
| Activo fijo | AF-2026-000001 | Sí | Ya lo hace |
| Corrida de depreciación | Mes | Sí | Ya lo hace |
| Ajuste de auditoría | Descripción y ejercicio | Sí | Falta abrir la evidencia ([C-30](#c-30-la-evidencia-de-un-ajuste-de-auditoría-no-se-puede-abrir)) |
| Presupuesto | Mes | No, un formulario | Real, disponible y versiones |

Los tres objetos centrales del mayor son justo los que no tienen ficha. La historia de cambios de una cuenta
existe en la API y no tiene pantalla.

### 8.6 Cómo se comprueba

La propuesta se valida con seis tareas, hechas por alguien que no conozca el menú, antes de construir nada
(prueba de árbol) y otra vez al terminar:

| Tarea | Hoy | Se acepta cuando |
|---|---|---|
| Encontrar la factura que hay detrás de un gasto del estado de resultados | Dos vueltas al menú y dos datos a mano | Tres clics, sin menú |
| Abrir y revertir el asiento GENERAL-2026-000145 | Hay que buscarlo en «Libro: diario» y revertirlo en «Asientos», con el botón derecho | Una pantalla, con el botón a la vista |
| Cerrar enero sabiendo qué falta | Dos puertas con respuestas distintas | Una puerta |
| Aprobar un asiento sabiendo qué es | No es posible desde la bandeja | Se ven número, líneas y solicitante |
| Saber el saldo de una cuenta en un mes sin movimientos | La pantalla no lo dice | Saldo inicial y final siempre visibles |
| Guardar el soporte de un asiento | No es posible desde la pantalla | Se adjunta y se abre desde la ficha |

Si ocho de cada diez personas aciertan a la primera en cada tarea, el menú se da por bueno. Ese umbral es una
propuesta de esta auditoría, no una norma.

## 9. Cómo está construido por dentro

### 9.1 El cliente

| Medida | Valor |
|---|---|
| Rutas y pantallas distintas | 65 rutas, 54 pantallas |
| Usan el armazón compartido | 46: 27 de lista, 16 de formulario y 3 de documento |
| Con armazón propio | 8: los cuatro estados, los dos cierres, importar y fusionar |
| Formularios que saben abrirse en solo lectura | 1 de 16 (`readOnly`) |
| Pantallas que llaman a la API por su cuenta | Ninguna: todo pasa por los servicios de `data/` |
| Pantalla más grande | 617 líneas (`fixed-asset-form.page.ts`) |

**Está bien construido en lo básico:** pantallas pequeñas, datos separados de la vista y un armazón común. No
hay nada que rehacer. Lo que falla:

- **Los cuatro estados repiten su armazón.** Comparten las piezas pequeñas (importes, fechas, dimensión), pero
  cada uno trae su cabecera, sus botones y sus mensajes. Comparar, imprimir o elegir el libro habría que
  hacerlo cuatro veces. **Debería existir un armazón de informe**, como existe el de lista.
- **El cliente calcula lo que ya calcula el servidor:** la baja de un activo
  ([C-23](#c-23-la-baja-de-un-activo-anuncia-otro-resultado-y-no-se-puede-deshacer)) y la exportación del mayor
  ([C-15](#c-15-el-libro-mayor-se-corta-en-100-líneas-sin-decirlo)). Un cálculo contable vive en un solo sitio,
  y es el servidor.
- **El menú, la dirección y la carpeta no coinciden.** Cuesta encontrar dónde se arregla algo:

| Vista | Menú | Dirección | Carpeta |
|---|---|---|---|
| Balance general y los otros tres estados | Contabilidad | `/reports/financial-statements/…` | `features/reports` |
| Declaraciones fiscales | Contabilidad | `/reports/fiscal-returns` | `features/accounting` |
| Impuestos | Contabilidad | `/masters/taxes` | `features/masters` |
| Tesorería y conciliación bancaria | Tesorería | `/accounting/treasury`, `/accounting/reconciliation` | `features/accounting` |

### 9.2 El servidor

Tamaño por carpeta en la [sección 3.2](#32-en-el-servidor). Dónde vive cada responsabilidad y dónde debería:

| Responsabilidad | Hoy | Debería | Por qué |
|---|---|---|---|
| Sumar saldos | `chart-of-accounts/account-balances.service.ts` | «Saldos», con contrato público | Es la mejor pieza del módulo y está escondida en el catálogo de cuentas |
| Leer movimientos (diario y mayor) | `accounting/ledgers.service.ts`, junto a la configuración de libros | «Saldos» | Configurar un libro y leerlo son dos responsabilidades |
| Vigencia de una cuenta | Una guarda en `financial-reporting` que usa el diario | `prepare()`, en «Asientos» | Un informe no debería decidir qué se puede contabilizar ([C-04](#c-04-una-cuenta-inactiva-o-vencida-sigue-recibiendo-asientos)) |
| Período abierto | Una guarda que además crea ejercicios | «Calendario y cierre», con una acción explícita | [C-07](#c-07-una-fecha-mal-escrita-crea-un-ejercicio-y-bloquea-el-cierre) |
| Aprobación | Solo dentro de `create()` | En el punto por el que pasan todos | [C-02](#c-02-la-política-de-aprobación-solo-mira-dos-puertas-de-siete) |
| Libros paralelos | `accounting`, `financial-reporting` y un servicio sin registrar | «Libros paralelos» | [C-36](#c-36-los-libros-paralelos-están-a-medias) |
| Pendientes del cierre | Un registro al que cada módulo se apunta | Igual | Está bien resuelto: solo faltan módulos que se apunten |
| Control de presupuesto | Un registro en `contracts` | Igual | Está bien resuelto |

`journal-entries.service.ts` tiene 1,691 líneas y hace siete cosas: crear, validar, aprobar, contabilizar,
revertir, corregir y guardar adjuntos. No es urgente partirlo. Sí lo es que todos los caminos pasen por los
mismos cuatro pasos: **preparar, aprobar, contabilizar, auditar**.

### 9.3 Las secciones 2.2 y 3.1 del documento, verificadas

Se pidió comprobar estas dos secciones. Se contaron los imports con el analizador de TypeScript, solo en código
de producción, y se arrancó la aplicación quitando los `forwardRef` para ver cuáles hacen falta.

| Lo que dice | Veredicto | Lo que se midió |
|---|---|---|
| Imports 28/16, 9/11, 20/2 y 2/8 | **Exacto** | Las ocho cifras coinciden. Con las pruebas incluidas suben a 59/25, 14/24, 32/2 y 7/23 |
| `forwardRef` entre los cuatro módulos | **Cierto a medias** | Solo hay un ciclo real: Asientos ↔ Plan de cuentas. El de `AccountingModule` no va hacia el mayor. De los nueve que hay en esas carpetas, cinco sobran: sin ellos la aplicación arranca igual. De los otros cuatro, dos son ese ciclo y dos van a `AuthModule` por otro ciclo, que pasa por `organizations` |
| «No son módulos independientes, sino un único contexto» | **Cierto** | Lo que más se importa son entidades: cada carpeta lee las tablas de las otras. El documento de arquitectura ya las declara un solo módulo |
| «Dividido por sustantivos técnicos» | **Matiz** | Asiento, cuenta y dimensión son palabras del contador, no técnicas. El defecto no es el nombre de las carpetas; es que no hay una puerta pública |
| «Ciclos entre las tres principales» | **Incompleto** | Son cuatro parejas: falta `accounting` ↔ `fixed-assets`, que el propio documento cita en 2.2. También hay ciclos con `audit` y `organizations` |
| «Un contexto Ledger con submódulos internos y una sola superficie pública» | **Correcto** | Es lo que recomiendan la documentación de microservicios de .NET y Spring Modulith |
| «Activos fijos, consolidación e intercompañía pueden ser vecinos, siempre que consuman el puerto» | **Correcto, y hoy no se cumple** | Entran por dentro: 27, 4 y 9 imports del interior, frente a 12, 0 y 3 de un contrato |

![Los imports entre las ocho carpetas, medidos de nuevo](capturas/c31a-imports-entre-las-carpetas-del-mayor.png)

*Los imports entre las ocho carpetas, medidos de nuevo.*

![El único ciclo real y los cinco forwardRef que sobran](capturas/c31b-un-solo-ciclo-real-de-forwardref.png)

*El único ciclo real y los cinco `forwardRef` que sobran.*

**Lo que el documento no dice y también importa:**

- **Diecisiete carpetas ajenas entran al interior del mayor**, con 110 imports: `Account` 15 veces, `Ledger` 10,
  `Journal` 6. Las que más, compras (15), tesorería (12) y facturas (11).
- **La puerta de CI no lo ve.** `verify:boundaries` ignora los imports dentro del mismo módulo
  (`tools/verify/module-boundaries.mjs:120`), así que un ciclo entre las ocho carpetas nunca falla.
- **Hay dos contratos para contabilizar.** `AccountingPostingPort` vive dentro de `journal-entries` y expone su
  DTO y su entidad; lo usan ocho módulos. `contracts/ledger-posting` es más nuevo y tiene tipos propios; lo usan
  la caja y compras. El segundo es el bueno: hay que terminar la mudanza y retirar el primero.
- **La configuración nombra una carpeta que ya no existe**, `batch-processes`.

### 9.4 La arquitectura de hoy y la propuesta

![Hoy: cuatro carpetas que se necesitan entre sí, y todos entran por dentro](capturas/c31d-la-arquitectura-de-hoy.png)

*Hoy: cuatro carpetas que se necesitan entre sí, y todos entran por dentro.*

![Propuesta: un contexto con dos contratos](capturas/c31e-la-arquitectura-propuesta.png)

*Propuesta: un contexto con dos contratos.*

**Qué cambia**

| | Hoy | Propuesta |
|---|---|---|
| Escribir en el mayor | Dos contratos, y además entidades y servicios por dentro | Un contrato: contabilizar, anular y corregir |
| Leer del mayor | Cada módulo con su consulta o su servicio | Un contrato: saldos, movimientos y «¿se puede contabilizar aquí?» |
| Quién decide tipo, origen y aprobación | Quien llama | El contrato, siempre igual |
| Ciclos | Cuatro parejas, invisibles para la CI | Ninguno, y la CI lo mide |
| Activos fijos, consolidación, intercompañía | Dentro del módulo, por dentro | Contextos vecinos que usan los contratos |

**Por qué es lo correcto.** Cuatro razones, con su fuente:

1. **Lo que cambia junto va junto.** Contabilizar comprueba a la vez cuenta, período, diario y dimensión en una
   sola transacción. La guía de .NET sobre contextos delimitados lo dice así: «If two microservices need to
   collaborate a lot with each other, they should probably be the same microservice».
2. **Una sola puerta.** Spring Modulith distingue la interfaz publicada de los «Internal implementation components
   that are not supposed to be accessed by other modules», y prohíbe los ciclos entre módulos.
3. **Es donde se arreglan los hallazgos.** C-01, C-02, C-04, C-08, C-10 y C-14 son el mismo defecto: un camino que
   no pasa por el control. Con un solo contrato el control se escribe una vez.
4. **Ya está empezado.** `contracts/ledger-posting` y `account-balances.service.ts` existen y funcionan.

**Qué no se recomienda.** Ni microservicios ni una base de datos aparte: contabilizar una factura y su asiento
en la misma transacción es una virtud que se perdería. Tampoco mover las carpetas de golpe: primero los
contratos, después los consumidores uno a uno, y al final las carpetas.

**Orden de trabajo**

1. Quitar los cinco `forwardRef` que sobran y hacer que la puerta mida los ciclos internos, con la cifra de hoy
   como techo.
2. Completar `contracts/ledger-posting` (tipo, origen, tercero, dimensiones) y mudar los ocho consumidores del
   puerto antiguo.
3. Publicar el contrato de lectura sobre `account-balances.service.ts` y mudar las 17 carpetas, empezando por
   compras, tesorería y facturas.
4. Llevar la guarda de vigencia al mayor, y los informes de `ledgers.service.ts` a «Saldos».
5. Bajar el techo a cero y retirar el puerto antiguo.

### 9.5 Qué pasa cuando crece

![Tiempos con 0, 100,000 y 300,000 asientos](capturas/c37a-tiempos-con-volumen.png)

*Tiempos con 0, 100,000 y 300,000 asientos.*

Hoy responde bien. El tiempo crece con toda la historia, no con el período que se consulta, porque cada saldo se
suma desde el primer asiento. El primero en notarlo será el flujo de efectivo. **La solución no es una tabla de
saldos editable**, que es la causa clásica de los descuadres: es una foto por ejercicio cerrado, que ya no puede
cambiar, y sumar desde ella. ERPNext lo hace con `account_closing_balance` ([C-37](#c-37)).

## 10. Cómo lo hace la competencia

Se leyó la documentación oficial de Odoo 18 y de Business Central, y el código de ERPNext 15. No se usaron los
productos. Una raya significa «no comprobado», no «no lo tiene».

| Tema | Odoo 18 | Business Central | ERPNext 15 | VIRTEX hoy |
|---|---|---|---|---|
| **Cierre y tipo de asiento** (C-01) | — | Un proceso por lotes con una fecha de cierre propia [b1] | Documento aparte, `Period Closing Voucher` [e1] | El tipo lo envía quien llama |
| **Aprobar** (C-02) | Reglas por acción, con una actividad para quien aprueba [o1] | Flujo y página «Requests to Approve» [b2] | — | Dos caminos de siete, y a ciegas |
| **Proteger una cuenta** (C-03, C-04) | Con movimientos no se borra: se marca «Deprecated» [o2] | Para borrarla, saldo cero y fuera de la configuración; «Where-Used» enseña sus usos [b3] | No se desactiva si la empresa la usa; desactivada, no admite asientos [e2] | La marca que se mira no la tiene ninguna cuenta |
| **Cuenta de clientes** (C-08) | Tipo propio, «Receivable» [o2] | — | Exige el cliente en cada movimiento [e3] | Admite un asiento sin cliente |
| **Revertir** (C-12) | — | Desde todas las páginas de movimientos, una sola vez [b4] | Guarda qué asiento revierte (`reversal_of`) [e4] | Solo con el botón derecho |
| **Origen del asiento** (C-14) | — | — | Tipo, número y tercero en cada movimiento [e5] | Se deduce de una clave técnica |
| **Ejercicio** (C-35) | Último día configurable [o3] | «Create Year», con cualquier inicio [b5] | Fechas propias; más corto o más largo de doce meses [e6] | Siempre de enero a diciembre |
| **Cerrar** (C-11, C-18) | Una ventana de fechas de bloqueo y una lista previa al cierre [o3] | Área «Period-end reporting and related tasks» [b6] | Período contable por tipo de documento | Dos puertas distintas |
| **Leer los estados** (C-33) | Compara períodos, despliega líneas, PDF y XLSX [o4] | Balance, resultados, flujo y utilidades retenidas, frente al presupuesto [b7] | — | Sin comparar, sin abrir y sin PDF |
| **Libro mayor** (C-15) | Todas las cuentas, con su total [o4] | Filtro por dimensiones [b8] | Libro, tercero, documento, centro de costo y varias cuentas [e7] | Una cuenta y cien líneas |
| **Libros paralelos** (C-06, C-36) | Se elige en el informe [o5] | — | `finance_book` en cada movimiento y como filtro [e5] [e7] | Se cambia para toda la empresa |
| **Consolidar** (C-21) | El mapa, en una pestaña de la cuenta [o5] | — | — | El mapa solo existe en la API |
| **Presupuesto** (C-05) | Anual, trimestral o mensual, con revisiones [o6] | Varios por período, filtros por dimensión y Excel [b9] | Por centro de costo o proyecto, con reparto mensual: impedir, avisar o ignorar [e8] | Uno por mes, y no ve lo etiquetado |
| **Dar de baja un activo** (C-23) | — | Cancelar movimientos y registrar de nuevo [b10] | Recuperar un activo retirado [e9] | Sin vuelta atrás |
| **Condiciones de pago** (C-26) | Catálogo con plazos y descuentos [o7] | Maestro con vencimientos y descuentos [b11] | — | Una tabla calculada |
| **Devengos** (C-34) | — | Diario recurrente que revierte al día siguiente [b12] | — | Una tarea que nunca se ejecuta |
| **Saldos con volumen** (C-37) | — | — | Foto por período cerrado, `Account Closing Balance` [e10] | Suma toda la historia |

**Dónde VIRTEX está a la altura o por delante.** La comparación no va en una sola dirección:

- **El período controla de verdad.** En Business Central «Accounting periods don't control posting dates»; aquí un
  mes cerrado rechaza los asientos dentro de la misma transacción, salvo los ajustes de auditoría, que tienen su
  propio control.
- **La inmutabilidad la impone la base de datos**, con disparadores que impiden cambiar o borrar un asiento
  contabilizado. Odoo ofrece una huella SHA-256 para detectar el cambio; aquí la base lo rechaza.
- **Un año se puede reabrir** con motivo y auditoría, si el siguiente sigue abierto. En Business Central no se
  puede.
- **Los estados confiesan sus problemas:** el balance dice si cuadra y el flujo enseña su diferencia.
- **Las declaraciones dominicanas** vienen de serie, con vencimientos y aviso si los datos cambiaron después de
  presentar. No se comprobó si los otros tres productos las traen.

## 11. Plan por fases y controles

El orden responde a una pregunta: ¿qué puede dejar cifras equivocadas sin que nadie lo note? Eso va primero. El
tamaño es relativo entre los propios hallazgos (P, pequeño; M, mediano; G, grande), no una estimación de tiempo.

### Fase A. Que nada deje cifras equivocadas

| ID | Cambio | Tamaño |
|---|---|---|
| C-01 | Quitar `entryType` de la API; el servidor lo asigna. Listar los asientos ya mal tipados | M |
| C-02 | Una sola evaluación de la política para todo asiento de una persona; la bandeja enseña qué se aprueba | M |
| C-03 | Proteger por `systemRole`, con «Dónde se usa» | M |
| C-04 | `assertPostable` en `prepare()` | P |
| C-07 | La guarda consulta y no crea; abrir un ejercicio es una acción | P |
| C-08 | Cuentas de control, con tercero obligatorio | M |
| C-15 | Páginas, exportación completa y saldo siempre visible | M |
| C-17 | Clasificar con la categoría de la cuenta y lo que se compró **[PC]** | M |
| C-23 | Vista previa y anulación de la baja, en el servidor | M |
| C-34 | Registrar la tarea de reversión y permitir que el libro revierta lo suyo | P |

### Fase B. Control y acceso

| ID | Cambio | Tamaño |
|---|---|---|
| C-05 | El límite de la cuenta suma todo; ingresos y gastos aparte | M |
| C-06 | El libro principal se fija; cada informe elige el suyo | M |
| C-09 | Cuatro roles de fábrica, con su prueba de pantallas | M |
| C-10 | La protección de los diarios lee el catálogo | P |
| C-11 | Una puerta para cerrar | M |
| C-18 | La lista de cierre, por mes, con ventas, cobros, nómina e inventario | M |
| C-30 | Abrir y exigir la evidencia | M |
| C-41 | Emitir el evento donde se contabiliza todo asiento | P |

### Fase C. Una sola experiencia

| ID | Cambio | Tamaño |
|---|---|---|
| C-13 | Ficha del asiento, borradores y adjuntos | G |
| C-12 | «Asientos» como lista de trabajo; «Libro diario» conectado a su informe | M |
| C-14 | `source_type` y `source_id` en el asiento | M |
| C-32 | El menú por tareas, con las direcciones de hoy como alias | M |
| C-33 | Armazón de informe: comparar, abrir, elegir libro e imprimir | G |
| C-26 | Catálogos de condiciones de pago, monedas activas e impuestos con vigencias | G |
| C-16, C-19, C-20, C-22, C-29 | Filtros que enseñan lo que encuentran, importación, nombres y buscador | P |
| C-24, C-25, C-27, C-28, C-38, C-39, C-40 | Arreglos pequeños, agrupados | P |

### Fase D. Capacidades que faltan

| ID | Cambio | Tamaño |
|---|---|---|
| C-35 | Elegir el mes de cierre del ejercicio **[PC]** | M |
| C-36 | Libros paralelos completos, con cierre propio | G |
| C-21 | Mapa de consolidación y operaciones entre compañías | G |
| — | Pantallas para lo que la API ya hace: devengos y diferidos, bloqueo de una cuenta en un período, cierre por módulo ([c34c](capturas/c34c-funciones-contables-sin-pantalla.png)) | M |
| — | Presupuesto anual, con versiones y aprobación | G |
| — | Presentación según la NIIF 18 **[PC]** | G |

### Fase E. Arquitectura

Va en paralelo desde el principio: su primer paso no cambia nada visible y evita que el problema crezca.

| ID | Cambio | Tamaño |
|---|---|---|
| C-31 | Los cinco pasos de la [sección 9.4](#94-la-arquitectura-de-hoy-y-la-propuesta) | G |
| C-37 | Foto de saldos por ejercicio cerrado | M |

### Controles de CI

Cada defecto de esta lista se puede detectar solo. Son diez controles, y nueve empiezan con una cifra de partida
que solo puede bajar:

| Control | Qué impide | Partida |
|---|---|---|
| Los campos que decide el servidor no están en un DTO público | C-01 | 1 (`entryType`) |
| Ninguna guarda escribe | C-07 | 1 |
| La protección de cuentas y diarios lee el catálogo único | C-03, C-10 | 2 listas aparte |
| Los cuatro estados coinciden entre sí y con la base | C-01, C-17 | — |
| Toda dirección que envía el servidor existe en el cliente | C-02, C-41 | 101 direcciones: 3 rotas en cuatro sitios, 2 de ellos de contabilidad ([V-34](09-auditoria-visual.md#v-34-avisos-con-un-botón-que-no-lleva-a-ninguna-parte)) |
| Cada evento de negocio se emite en el único punto donde ocurre el hecho | C-41 | 1 |
| Toda clase con `@Cron`, `@Processor` u `@OnEvent` es proveedor de un módulo | C-34 | 1 |
| Una acción visible exige el mismo permiso que la API | C-09, C-10 | 20 en contabilidad |
| El interior del mayor no se importa desde fuera, y no hay ciclos dentro | C-31 | 110 imports y 4 parejas |
| Menú, pestaña y título usan la misma clave | C-22 | 11 de las 32 entradas usan dos nombres o tres |

## 12. Lo que está bien y hay que conservar

Un cambio de arquitectura mal hecho se lleva por delante lo que funciona. Esto no se toca, o se toca con sus
pruebas delante:

**El libro**

- Cuadre al centavo por asiento y por libro, comprobado en el servicio y otra vez por la base de datos al
  confirmar.
- Lo contabilizado no se edita: se revierte y se reemplaza, con los dos asientos enlazados. Lo impiden también los
  disparadores de la base.
- Numeración sin huecos, dentro de la transacción, por ejercicio y no por año natural.
- El período se comprueba dentro de la transacción, con bloqueo compartido frente al exclusivo del cierre: un
  asiento no se cuela mientras se cierra.
- Una clave impide contabilizar dos veces el mismo hecho. La auditoría se escribe en la misma transacción.
- **Sin tabla de saldos.** Una sola fuente de sumas.

**El cierre**

- Los meses se cierran en orden, y reabrir exige un motivo.
- El cierre deprecia, revalúa la moneda y reexpresa; si falta una tasa se detiene y dice cuál.
- El cierre anual traslada el resultado por centro de costo, y comprueba lo mismo que enseña.
- Otros módulos aportan sus pendientes a través de un registro, sin que contabilidad los conozca.

**Los informes**

- El balance dice si cuadra. El flujo cuadra por construcción y enseña lo que no explica.
- El resultado de un año cerrado no se lee en cero.
- Leer un estado queda auditado, y un rango de fechas al revés se rechaza en vez de devolver ceros.

**La experiencia**

- El activo fijo: lista con filtros, ficha, vista previa, eventos con anulación y conciliación con el mayor. Es el
  modelo para el resto.
- Corregir un asiento lo explica: «Modificar un asiento contabilizado no lo reescribe».
- La antigüedad de saldos avisa de la diferencia con el mayor.
- «Solicitar permiso» en la pantalla de acceso denegado, y la marca de cambios sin guardar en cada pestaña.
- Nadie puede aprobar su propia solicitud.

**El cálculo**

- Consolidación con tasa media y de cierre, interés no controlador y eliminaciones a la vista.
- Inflación por capas, con la base legal en pantalla.
- Declaraciones con calendario, huella y permiso por declaración.
- Cada tasa de cambio guarda su procedencia.

## 13. Límites

**De la prueba**

- Datos sintéticos, un servidor de desarrollo y una persona a la vez. Los tiempos sirven para ver la tendencia.
- Se probó en República Dominicana y en español. El ajuste por inflación y otros mercados se revisaron en el código
  y en pantalla, sin ejecutar un caso completo.
- Las seis tareas de la [sección 8.6](#86-cómo-se-comprueba) no se han hecho con personas.
- En dos capturas ([c10b](capturas/c10b-el-asiento-manual-ofrece-todos-los-diarios.png) y
  [c35c](capturas/c35c-la-declaracion-ofrece-cierres-que-el-mayor-no-admite.png)) se desplegó la lista con un guion
  para que se vieran sus opciones. No se cambió ningún dato.
- Los selectores de mes salen en inglés porque el navegador de prueba está en inglés. No es un defecto.

**De la lectura.** Se leyó por encima, no línea a línea: la parte final de la consolidación (comercio dentro del
grupo), la mayor parte de los eventos de activos fijos y de la capitalización, el conjunto de datos de las
declaraciones y el proveedor de importación de asientos. Sus pantallas sí se abrieron.

**De las normas.** Los textos de la NIC 1, la NIC 7 y la NIIF 18 no se pueden abrir desde este entorno. Se citan
por número de párrafo y todo lo que depende de ellos lleva **[PC]**. El [Código
Tributario](../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf) sí
se leyó, en la copia del repositorio. Las direcciones están en la [lista de fuentes por
descargar](../../plataforma/fuentes-por-descargar.md).

**Hipótesis que resultaron falsas**, y por eso no están en la lista de hallazgos:

| Se sospechó que… | Se comprobó que… |
|---|---|
| Un asiento aprobado no se podía revertir | Sí se puede (201). Solo fallan los recurrentes y los devengos |
| Borrar «ITBIS 18%» detenía la facturación | No: la tasa llega también del catálogo del país |
| Los impuestos por defecto de la empresa apuntaban a nada | Guardan cuentas contables, no impuestos, y funcionan |
| El mayor de proveedores difería de la base | Solo cambia el signo con el que se presenta |

**[PC]: qué debe confirmar un contador público autorizado**

1. La clasificación del flujo de efectivo (C-17).
2. Que el artículo 300 del Código Tributario, que admite los cuatro cierres, siga vigente con ese texto (C-35).
3. El formato legal del libro diario y del mayor (C-12).
4. La fecha en que República Dominicana adopta la NIIF 18 (C-33).
5. Si al plan de cuentas de fábrica le faltan cuentas: hoy no trae una para préstamos a corto plazo ni una para el
   gasto por impuesto sobre la renta. Y la 3200 se llama «Reserva Legal» en español y «Additional Paid-in Capital» en
   inglés, que no son lo mismo.

## 14. Fuentes

Las de licencia abierta están guardadas en [`evidencias/fuentes/`](evidencias/fuentes/). De ERPNext (GPL-3.0) se
cita el archivo y la línea, sin copiarlo.

**Odoo 18** ([documentación oficial](https://github.com/odoo/documentation/tree/18.0), CC BY-SA 4.0)

- [o1] [`studio/approval_rules`](evidencias/fuentes/odoo-18/content_applications_studio_approval_rules.rst)
- [o2] [`get_started/chart_of_accounts`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_get_started_chart_of_accounts.rst): líneas 60 y 177-181
- [o3] [`reporting/year_end`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_reporting_year_end.rst): líneas 20 y 143
- [o4] [`reporting`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_reporting.rst): líneas 28 y 32
- [o5] [`get_started/consolidation`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_get_started_consolidation.rst): línea 30
- [o6] [`reporting/budget`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_reporting_budget.rst): línea 49
- [o7] [`customer_invoices/payment_terms`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_customer_invoices_payment_terms.rst)
- También [`get_started/journals`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_get_started_journals.rst) («Allowed accounts», línea 37) y
  [`reporting/data_inalterability`](evidencias/fuentes/odoo-18/content_applications_finance_accounting_reporting_data_inalterability.rst)

**Business Central** ([documentación oficial](https://github.com/MicrosoftDocs/dynamics365smb-docs), CC BY 4.0)

- [b1] [`year-close-income-statement`](evidencias/fuentes/business-central/year-close-income-statement.md): línea 38
- [b2] [`across-how-use-approval-workflows`](evidencias/fuentes/business-central/across-how-use-approval-workflows.md)
- [b3] [`finance-setup-chart-accounts`](evidencias/fuentes/business-central/finance-setup-chart-accounts.md) y
  [`finance-chart-of-accounts`](evidencias/fuentes/business-central/finance-chart-of-accounts.md): línea 95
- [b4] [`finance-how-reverse-journal-posting`](evidencias/fuentes/business-central/finance-how-reverse-journal-posting.md): línea 36
- [b5] [`finance-accounting-periods-and-fiscal-years`](evidencias/fuentes/business-central/finance-accounting-periods-and-fiscal-years.md): línea 58
- [b6] [`finance`](evidencias/fuentes/business-central/finance.md): línea 102, y [`fa-manage`](evidencias/fuentes/business-central/fa-manage.md)
- [b7] [`bi-how-work-account-schedule`](evidencias/fuentes/business-central/bi-how-work-account-schedule.md): línea 36
- [b8] [`finance-dimensions`](evidencias/fuentes/business-central/finance-dimensions.md): línea 33
- [b9] [`finance-how-create-budgets`](evidencias/fuentes/business-central/finance-how-create-budgets.md): líneas 18, 35 y 37
- [b10] [`fa-how-acquire`](evidencias/fuentes/business-central/fa-how-acquire.md): líneas 141-152
- [b11] [`finance-setup-finance`](evidencias/fuentes/business-central/finance-setup-finance.md): línea 29
- [b12] [`ui-work-general-journals`](evidencias/fuentes/business-central/ui-work-general-journals.md): línea 84

**ERPNext 15** ([código, rama `version-15`](https://github.com/frappe/erpnext/tree/version-15/erpnext), GPL-3.0)

- [e1] `accounts/doctype/period_closing_voucher/`, y los 16 tipos en `accounts/doctype/journal_entry/journal_entry.json:93`
- [e2] `accounts/doctype/account/account.py:358` y `accounts/general_ledger.py:145`
- [e3] `accounts/doctype/gl_entry/gl_entry.py:133` y `:139`
- [e4] `accounts/doctype/journal_entry/journal_entry.json`
- [e5] `accounts/doctype/gl_entry/gl_entry.json:85-248`
- [e6] `accounts/doctype/fiscal_year/fiscal_year.json:76`
- [e7] `accounts/report/general_ledger/general_ledger.js`
- [e8] `accounts/doctype/budget/budget.json:114-119`
- [e9] `assets/doctype/asset/depreciation.py:520`
- [e10] `accounts/doctype/account_closing_balance/`

**Arquitectura**

- [Contextos delimitados, guía de .NET](evidencias/fuentes/arquitectura/ddd-oriented-microservice.md) (CC BY 4.0): línea 20
- [Spring Modulith: módulos](evidencias/fuentes/arquitectura/modulith-fundamentals.adoc), línea 17, y
  [verificación](evidencias/fuentes/arquitectura/modulith-verification.adoc), líneas 24-25 (Apache 2.0)
- [NestJS: dependencias circulares](evidencias/fuentes/arquitectura/nestjs-circular-dependency.md) (MIT)
- En el repositorio: [03 · Dominios y contextos](../../arquitectura/03-dominios-y-contextos.md),
  [ADR-0003](../../arquitectura/adr/0003-monolito-modular.md) y
  [ADR-0008](../../arquitectura/adr/0008-ddd-hexagonal-y-propiedad-de-datos.md)

**Experiencia**

- W3C, WCAG: [2.4.2](evidencias/fuentes/w3c-wcag/understanding_20_page-titled.html),
  [2.4.5](evidencias/fuentes/w3c-wcag/understanding_20_multiple-ways.html) y
  [2.4.6](evidencias/fuentes/w3c-wcag/understanding_20_headings-and-labels.html)
- [Guía de navegación archivada en el repositorio](../../fluent2/components/web/react/core/nav/usage.md)

**Ley.** [Código Tributario, Ley
11-92](../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf):
artículos 44 (página 13), 50 (páginas 17 y 18) y 300 (página 82).

**Normas.** Localizadas con el buscador; el texto no se pudo abrir desde aquí: [NIC
7](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7.html), [NIC
1](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2024/issued/ias1.html) y [NIIF
18](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/),
e ISA 240 a través del
[ICAEW](https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing--isas-international/management-override).
El registro de las búsquedas está en [`busquedas-web.md`](evidencias/busquedas-web.md).