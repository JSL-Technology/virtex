# Auditoría independiente de preparación técnica para la facturación en República Dominicana

| | |
|---|---|
| Fecha de la auditoría | 14 de diciembre de 2026 |
| Fecha de corte normativa | 9 de diciembre de 2026 (con verificación de noticias oficiales hasta el 2 de diciembre de 2026) |
| Commit auditado | `c99e9b32` (rama `main`, fusión del PR #207) |
| Rama de este informe | `claude/affectionate-ride-yhektw` |
| Alcance pedido | Qué tan listo está **el software** para facturar en RD, aunque no se haya probado con la DGII. Se excluyen los trámites administrativos (certificación, autorizaciones, delegaciones en la Oficina Virtual, protección de ramas, publicación de versiones). |
| Evidencias propias | `evidencias/` de esta carpeta (XML firmados, scripts reproducibles, semilla real de TesteCF) |

---

## 0. Cómo leer este informe

**Qué es evidencia propia y qué no.** Este informe no repite las conclusiones de las auditorías anteriores que hay en `docs/auditorias/`. Donde dice «verificado», lo verifiqué yo en esta sesión: leyendo el código, ejecutando las pruebas o generando documentos y comprobándolos con herramientas **distintas** de las que usa el producto. Donde me apoyo en un documento interno sin comprobarlo, lo digo.

**Etiquetas de estado** (las siete que pide el encargo):

| Etiqueta | Significado |
|---|---|
| **COMPLETA** | Implementada y verificada por mí (código + prueba ejecutada o comprobación independiente) |
| **PARCIAL** | Implementada en parte |
| **SOLO DOC** | Documentada, sin evidencia de implementación |
| **SIN PRUEBAS** | Implementada, pero sin pruebas suficientes |
| **CON LIMITACIONES** | Existe, pero con errores o limitaciones |
| **INEXISTENTE** | No existe |
| **NV** | No verificable con los materiales disponibles |

**Lo que este informe NO afirma.** Ningún comprobante de este software ha sido aceptado por la DGII. Todo lo que aquí se califica como «listo» significa **listo para someterse a la certificación**, no «certificado» ni «autorizado». Capacidad técnica no es autorización legal.

---

## 1. Resumen ejecutivo

| # | Pregunta | Respuesta corta |
|---|---|---|
| 1 | ¿Qué tan desarrollado está realmente? | Mucho. ~247 000 líneas de TypeScript en la API, ~104 000 en el cliente web, 272 migraciones, 469 archivos de prueba en la API. El núcleo de facturación electrónica dominicana es código real, no maqueta: construye, valida, firma, transmite, concilia y archiva. |
| 2 | ¿Qué tan completo está? | En **facturación**: los 10 tipos de e-CF, el resumen RFCE, la aprobación comercial (ACECF), el acuse de recibo (ARECF), la anulación de secuencias (ANECF), la recepción de e-CF de terceros, los NCF serie B y las notas de crédito/débito existen. En **formularios**: 606, 607, 608, 609 y 623 se generan; IT-1, IR-17, IR-3, IR-2, IR-1 y anticipos como borradores; **faltan IR-18 y el RST**. |
| 3 | ¿Qué tan robusto y maduro es? | Robusto en diseño (estado UNKNOWN, registro de intentos, conciliación antes de reenviar, sellado inmutable en BD, idempotencia). **Inmaduro en operación**: cero versiones publicadas, cero clientes, cero documentos aceptados por la DGII. |
| 4 | ¿Qué tan seguro es? | Buenas bases verificables (certificados cifrados AES-256-GCM con KMS o scrypt, RLS por inquilino, verificación reforzada, 0 vulnerabilidades altas/críticas en dependencias de producción, 49 moderadas). **Sin prueba de intrusión**: no puedo declararlo seguro. |
| 5 | ¿Puede escalar como SaaS? | La arquitectura lo permite (multi-inquilino con RLS, colas BullMQ, API sin estado). Medido solo con **una réplica, en proceso, sin red**: ~9–10 ventas POS electrónicas/s. Escalado horizontal **NV**. |
| 6 | ¿Está adaptado fiscalmente a RD? | Sí, en profundidad: tasas con vigencia por fecha (ITBIS 18/16/0/exento), ISC, propina legal, retenciones (incluida la Ley 30-26 desde el 1-jul-2026), catálogos territoriales de la DGII, RNC/cédula con dígito verificador. |
| 7 | ¿Cumple las exigencias actuales de la DGII? | **Técnicamente, en todo lo que pude comprobar sin credenciales.** Las 24 muestras que generé validan contra los XSD oficiales y sus firmas verifican con una biblioteca independiente. El cumplimiento solo lo certifica la DGII. |
| 8 | ¿Está preparado para los formularios fiscales? | **Parcialmente.** Genera los TXT 606/607/608/609 y el 623 con el diseño de registro oficial, pero **ninguno se ha pasado por la herramienta de pre-validación de la DGII**. Las declaraciones juradas son borradores para digitar en la Oficina Virtual (no hay envío). |
| 9 | ¿Está preparado para facturación electrónica? | **Sí, técnicamente listo para entrar en certificación.** Es la parte más madura del producto. Nota técnica: **8/10**. |
| 10 | ¿Puede operar como emisor electrónico? | Técnicamente sí, en cuanto el contribuyente obtenga certificado, delegación y supere la certificación DGII (trámites excluidos de este análisis). Una limitación de diseño: **no puede firmar e-CF sin conexión** (ver H-01). |
| 11 | ¿Puede operar como proveedor de servicios de FE? | **No todavía.** Cubre en software los servicios mínimos del art. 5 de la NG 10-21, pero le faltan las obligaciones operativas del art. 14 (SLA, mesa de ayuda, infraestructura de producción definida, procedimientos de conservación auditables) y la autorización. |
| 12 | ¿Está listo para venderse en RD? | **No como producto general.** Sí para un **piloto acompañado** con pocos clientes, preferentemente en NCF serie B + contabilidad mientras la certificación e-CF avanza. |
| 13 | ¿Qué impide su comercialización? | (a) ningún e-CF aceptado por la DGII; (b) ninguna versión publicada ni entorno de producción definido como código; (c) contingencia sin conexión limitada a serie B; (d) cobro con tarjeta no integrado a pasarelas locales; (e) formatos 606/607 no pre-validados. |
| 14 | ¿Qué corregir primero? | Hacer pasar el ciclo completo en TesteCF/CerteCF (trámite, pero también la primera prueba real del código), pre-validar 606/607 con la herramienta DGII, y definir la infraestructura de producción y la primera versión. |
| 15 | Calificación global | **6,9 / 10** (media de 20 áreas). **Preparación técnica para facturar: 8 / 10.** |

**Clasificación comercial: MVP EN DESARROLLO (avanzado)**, técnicamente **listo para iniciar la certificación e-CF**. Pasaría a **COMERCIALIZABLE CON LIMITACIONES** al tener el primer e-CF aceptado en CerteCF y una primera versión desplegada. Justificación en §16.

---

## 2. Alcance y limitaciones

### 2.1 Dentro del alcance

- Código fuente completo del monorepo (`apps/backend/api`, `apps/core/client-web`, `apps/pos`, `libs/`).
- Documentación oficial archivada en `docs/fiscal/do-republica-dominicana/` (XSD, formatos XML, descripciones técnicas, normas generales, avisos, formatos de envío).
- Las auditorías previas en `docs/auditorias/`, solo como fuente de hipótesis a comprobar.
- Investigación en internet de la normativa vigente al 9-dic-2026.

### 2.2 Fuera del alcance (por decisión del solicitante)

Trámites administrativos: certificación DGII, obtención de certificados digitales, delegación de roles en la Oficina Virtual, solicitud como proveedor de servicios, protección de la rama `main`, publicación de versiones. Se mencionan solo cuando su ausencia **impide verificar** algo técnico.

### 2.3 Limitaciones reales de esta auditoría

| Limitación | Consecuencia |
|---|---|
| `dgii.gov.do` responde **403** a este entorno | Las normas se leyeron de las copias archivadas en el repositorio (con SHA-256) y de prensa y firmas de asesoría. Las fechas de noticias se contrastaron entre varias fuentes. |
| Sin certificado digital real | No se pudo pasar de la obtención de la semilla en TesteCF. La semilla real **sí** se obtuvo, se firmó con el producto y valida contra el XSD (evidencia propia). |
| La herramienta de pre-validación de formatos de la DGII es una macro de Excel para Windows | Los TXT 606/607/608/609 **no** se validaron contra ella. |
| Sin entorno de producción | Disponibilidad, copias de seguridad reales, monitoreo y recuperación ante desastres: **NV**. |
| Sin prueba de intrusión | No se declara el sistema «seguro». |
| Tiempo | No revisé línea a línea los ~55 módulos ERP. Profundicé en facturación, e-CF, impuestos, formatos fiscales y su integración contable, que es lo que pidió el solicitante. Los demás módulos se inventarian por presencia (§4). |

---

## 3. Metodología

1. **Inventario** del repositorio: aplicaciones, módulos, migraciones, pruebas, documentación.
2. **Lectura del código** del núcleo de facturación: `einvoicing/regimes/do/*` (constructor XML, validador, firmador, autenticación, transporte, adaptador, receptor, eventos), `einvoicing/services/*` (bóveda de certificados, envíos, conciliación, contingencia), `invoices/*`, `markets/do/*` (documentos, impuestos, formatos), `apps/pos` (modo sin conexión).
3. **Ejecución de pruebas** en esta sesión:
   - pruebas unitarias de facturación DO, mercados DO, QR, motor de impuestos, renderizado y retenciones;
   - migraciones completas sobre un PostgreSQL 16 nuevo;
   - pruebas de integración de facturación electrónica, facturas, POS y mercado DO contra esa base.
4. **Verificación independiente** de los documentos (la parte más importante de este informe):
   - generé los 21 e-CF y 3 RFCE con el constructor del producto;
   - los firmé con el firmador del producto y un certificado de prueba autofirmado;
   - los validé con el **`xmllint` nativo del sistema** contra los **XSD oficiales** (el producto usa `xmllint-wasm`; son dos binarios distintos);
   - verifiqué las firmas con **`signxml`** (Python), una biblioteca que el producto no usa;
   - recalculé los totales e ITBIS de cada documento con un script propio.
5. **Prueba en vivo y de solo lectura** contra TesteCF: obtuve una semilla real, la firmé con el producto y la validé contra el XSD de semilla. No envié nada que se autentique.
6. **Contraste normativo**: textos archivados de la DGII + búsqueda web (§11).

---

## 4. Inventario de módulos

Verificado por presencia de código en `apps/backend/api/src/app/` y `apps/core/client-web/src/app/features/`. «Profundidad» indica cuánto lo revisé.

| Módulo | Backend | Frontend | Profundidad de revisión | Estado observado |
|---|---|---|---|---|
| Facturación (facturas, notas, cotizaciones) | `invoices`, `sales` | `invoices`, `sales` | **Alta** | COMPLETA (ver §6) |
| Facturación electrónica | `einvoicing` (DO + 7 países) | `settings/fiscal`, detalle de factura | **Alta** | COMPLETA técnicamente; sin aceptación DGII |
| Punto de venta | `pos` | `apps/pos` (app aparte) | **Media-alta** | COMPLETA con limitación sin conexión (H-01) |
| Impuestos y formatos fiscales | `taxes`, `compliance`, `markets/do` | `reports`, `settings` | **Alta** | PARCIAL (faltan IR-18 y RST) |
| Clientes / proveedores | `customers`, `suppliers` | `contacts` | Media | Presente; validación RNC/cédula verificada |
| Compras / CxP | `procurement`, `accounts-payable` | `purchasing`, `accounts-payable` | Media | Presente; emite E41/E43/E47 |
| Contabilidad | `accounting`, `journal-entries`, `chart-of-accounts`, `financial-reporting` | `accounting` | Media | Presente; la emisión de facturas contabiliza (verificado en código y en pruebas de integración) |
| Bancos / tesorería / conciliación | `treasury`, `reconciliation`, `collections` | `customer-receipts` | Baja | Presente, no auditado a fondo |
| Inventario / almacenes | `inventory`, `supply-chain` | `inventory`, `wms` | Baja | Presente, no auditado a fondo |
| Activos fijos | `fixed-assets` | `accounting` | Baja | Presente, no auditado a fondo |
| Nómina / TSS | `payroll`, `hcm`, `markets/do/payroll` | `payroll`, `hcm` | Baja | Presente (AFP/SFS/SRL/INFOTEP/ISR, archivo SUIR) |
| Usuarios, roles, multiempresa | `users`, `roles`, `organizations`, `auth` | `settings` | Media | Presente; RLS y verificación reforzada |
| Suscripciones SaaS | `saas`, `payment` (Stripe), `control-plane` | registro | Baja | Presente; **solo Stripe** |
| Otros (CRM, proyectos, manufactura, IA, BI, documentos, flujos) | presentes | presentes | Ninguna | NV para este informe |

---

## 5. Normativa aplicable verificada

### 5.1 Facturación electrónica

| Documento | Emisor | Fecha / vigencia | Requisito para el software | ¿Cumple el software? |
|---|---|---|---|---|
| **Ley 32-23** de Facturación Electrónica | Congreso Nacional | Promulgada mayo 2023; calendario escalonado (art. 23) | Emitir e-CF, conservarlos, transmitirlos | Técnicamente sí (sin aceptación DGII) |
| **Decreto 587-24**, Reglamento de la Ley 32-23 | Poder Ejecutivo | Vigente | Contingencia (art. 40), sustitución de serie B, conservación | Sí, con la limitación H-01 |
| **Norma General 01-20** sobre emisión y uso de e-CF | DGII | Vigente | Formatos, almacenamiento (art. 16), notas, anulación | Sí |
| **Norma General 10-21** sobre proveedores de servicios de FE | DGII | Vigente | Servicios mínimos (art. 5), condiciones del software (art. 7), deberes (art. 14) | Art. 5 y 7: sí en software. Art. 14: **no** (operativo) |
| **Ley 126-02** de comercio electrónico y firma digital | Congreso | Vigente | Certificados de entidades acreditadas por INDOTEL | Valida cadena de confianza; el almacén de CA dominicanas no se distribuye (H-07) |
| **Formato e-CF v1.0**, XSD 31–47, RFCE, ACECF, ANECF, ARECF, Semilla | DGII (técnica) | Versión 1.0 archivada | Estructura | **Sí, verificado de forma independiente** (§7) |
| **Informe Técnico e-CF v1.0** | DGII (técnica) | Vigente | Redondeo, tolerancias, QR, representación impresa | Sí |
| **Descripción Técnica Servicios DGII** (actualización mayo 2026) | DGII (técnica) | Vigente | URLs y protocolo de cada servicio | Sí: las 12 rutas del producto coinciden con el documento (§7.4) |
| **Firmado de e-CF** | DGII (técnica) | Vigente | RSA-SHA256, SHA-256, C14N inclusiva, URI="" | Sí (§7.2) |
| **Instructivo de Contingencia de FE** | DGII | Vigente | Falta de conectividad: generar e-CF offline y transmitir en ≤72 h con leyenda; imposibilidad de emitir: serie B ≤15 días con declaración en OFV | Leyenda: sí. **Offline: solo serie B** (H-01) |
| **Aviso 06-26** (prórroga de 6 meses a pequeños, micro y no clasificados) | DGII | 15-may-2026 → 15-nov-2026 | — | — |
| Anuncio DGII de nuevos plazos (nov-2026) | DGII (comunicado, recogido en prensa) | Nuevas fechas en el **primer trimestre de 2027**; mientras tanto, el último grupo puede seguir emitiendo **serie B** sin sanción | El producto debe soportar NCF serie B y e-CF a la vez | **Sí**: `markets/do/documents.ts` define B01–B17 y E31–E47 y permite ambas modalidades |

**Consecuencia comercial directa.** Al 9-dic-2026, grandes y medianos contribuyentes ya están obligados a e-CF; micro y pequeños pueden seguir con serie B hasta que la DGII publique nuevas fechas en 2027. Un software que hace **ambas cosas** —y este lo hace— tiene mercado inmediato en el segmento pequeño (serie B + contabilidad) y en el segmento obligado (e-CF), este último condicionado a la certificación.

### 5.2 Impuestos

| Norma | Vigencia | Qué exige | Estado en el producto |
|---|---|---|---|
| Ley 11-92 (Código Tributario), Título III (ITBIS) y Decreto 293-11 | Vigente | ITBIS 18 %, 16 % (bienes específicos), exentos | Tasas con fecha de vigencia (`statutory_tax_rates`); el adaptador valida contra las tasas del día del documento |
| Ley 11-92, Título IV (ISC) | Vigente; montos específicos trimestrales | ISC específico y *ad valorem*; forman parte de la base del ITBIS (códigos 006–039) | Implementado; comprobado: el ITBIS se calcula sobre base + ISC, como exige el Formato e-CF (casilla 101) |
| Código de Trabajo, art. 228 | Vigente | Propina legal 10 % | Implementada como impuesto adicional 001 |
| NG 02-05, 07-09, 08-04, 07-07, 01-11, 02-26 | Vigentes | Retenciones de ITBIS (30 %, 100 %) e ISR (10 %, 2 %, 5 % Estado, etc.) | Tabla de retenciones con vigencia por fecha (`markets/do/taxes.ts`) |
| **Ley 30-26** de medidas pro crecimiento económico y simplificación fiscal | Promulgada **18-jun-2026**; tasas de retención desde **1-jul-2026** | Retención 15 % a regalías, software, publicidad en línea y almacenamiento pagados al exterior (arts. 305-1 y 305-2); no cambia la tasa del ITBIS; percepción de ITBIS en aduana a importadores **no** inscritos; RST se extiende al ITBIS pendiente de reglamento | Implementado el 15 % desde 2026-07-01 y el 27 % general. La regla del 30 % para pagos > RD$1 000 millones está marcada «verificar con contabilidad» (las fuentes secundarias no la confirman con claridad: **pendiente de confirmación**). RST: **INEXISTENTE** (falta el reglamento, correctamente no inventado). |

### 5.3 Formatos y declaraciones

| Formato | Base | Estado | Validado por DGII |
|---|---|---|---|
| 606 Compras | NG 07-18, 05-19 | Genera TXT con 23 columnas | **No** |
| 607 Ventas | NG 07-18, 05-19 | Genera TXT; facturas de consumo < RD$250 000 al resumen | **No** |
| 608 Anulados | NG 07-18 | Genera TXT | **No** |
| 609 Pagos al exterior | NG 07-18 | Genera TXT con tabla de países | **No** |
| 623 Retenciones del Estado | Guía técnica 2026 | Genera archivo posicional | **No** |
| Dispensa de 607/608 para emisores 100 % e-CF | Comunicado DGII (confirmado en prensa, nov-2026) | Implementada | — |
| IT-1, IR-17, IR-3, IR-2, IR-1, anticipos | Ley 11-92 y formularios vigentes | **Borradores casilla a casilla**; no se envían | No aplica (se digitan) |
| IR-18 | — | **INEXISTENTE** | — |
| RST (como emisor) | Ley 30-26 art. 35 + reglamento pendiente | **INEXISTENTE** | — |

---

## 6. Auditoría funcional de la facturación

### 6.1 Ciclo de vida de una factura (verificado en código)

```
Borrador ──issue()──► numeración (rango autorizado, vencimiento) ──► asiento contable (VENTAS + costo)
   │                                                     │
   │                                                     ▼
   │                         e-CF: construir → reglas de negocio → XSD oficial → firmar → sellar (código + QR)
   │                                                     │
   │                                                     ▼
   │                         transmitir (cola) → TrackId → consultar estado → Aceptado / Condicional / Rechazado
   │                                                     │                         │
   │                                                     │                         └─► rechazo archivado, re-emisión con nuevo e-NCF
   │                                                     ▼
   │                         entregar al comprador electrónico (directorio DGII) → ARECF / ACECF
   ▼
cancelación → nota de crédito (E34/B04) o anulación de rango (ANECF) + 608
```

Puntos verificados:

- `invoices.service.ts:362` `issue()` y `issueWithin()`: numeración y emisión en una transacción.
- `invoice-posting.service.ts`: asiento de ventas (CxC, ITBIS por pagar, ingresos, retenciones, propina) y asiento de costo. El comentario del propio archivo documenta que **antes** la emisión no contabilizaba nada; hoy sí y lo cubren pruebas de integración.
- `dgii.adapter.ts:138` `build()`: reglas del validador **y** XSD oficial **antes** de gastar una firma.
- `dgii.adapter.ts:202` `seal()`: el QR se arma leyendo el XML **ya firmado**, no recalculando.
- `dgii.adapter.ts:252` `transmit()`: token → conciliación previa si un envío anterior pudo llegar → envío → manejo de duplicados.
- E32 < RD$250 000: `transmitConsumoSummary()` construye el RFCE, verifica que su `MontoTotal` coincide con el del E32 sellado, lo valida contra su XSD, lo **firma** y lo envía al host `fc.dgii.gov.do`.

### 6.2 Tipos de comprobante

| Tipo | Uso | Construye | XSD oficial (mi verificación) | Firma (mi verificación) | Flujo de envío |
|---|---|---|---|---|---|
| E31 Crédito fiscal | Ventas a contribuyentes | ✔ | ✔ 9 variantes | ✔ | recepción |
| E32 Consumo | Ventas a consumidor final | ✔ | ✔ 4 variantes | ✔ | RFCE si < 250 000; recepción si ≥ |
| RFCE (resumen E32) | — | ✔ | ✔ 3 variantes | ✔ | recepcionfc |
| E33 Nota de débito | — | ✔ | ✔ | ✔ | recepción |
| E34 Nota de crédito | — | ✔ (indicador de 30 días) | ✔ | ✔ | recepción |
| E41 Compras | Proveedor informal | ✔ (desde CxP) | ✔ | ✔ | recepción |
| E43 Gastos menores | — | ✔ | ✔ | ✔ | recepción |
| E44 Regímenes especiales | Zonas francas, etc. | ✔ | ✔ | ✔ | recepción |
| E45 Gubernamental | Ventas al Estado | ✔ | ✔ | ✔ | recepción |
| E46 Exportaciones | — | ✔ (moneda extranjera) | ✔ | ✔ | recepción |
| E47 Pagos al exterior | — | ✔ (retención ISR) | ✔ | ✔ | recepción |
| ACECF aprobación comercial | — | ✔ `dgii-event-xml.builder.ts:83` | NV por mí (cubierto por pruebas del repo) | — | aprobacioncomercial |
| ANECF anulación de rango | — | ✔ `:116` | NV por mí (cubierto por pruebas del repo) | — | anulacionrangos |
| ARECF acuse de recibo | — | ✔ `:153` | NV por mí (cubierto por pruebas del repo) | — | al emisor |
| B01–B17 (serie B) | Emisión tradicional | ✔ `markets/do/documents.ts` | No aplica | No aplica | No se transmite |

### 6.3 Reglas de negocio previas al envío

`ecf-validator.service.ts` aplica, entre otras: RNC/cédula del comprador obligatorio por tipo, E32 ≥ RD$250 000 exige comprador, notas que deben citar el comprobante modificado, coincidencia tipo/e-NCF, tasa de ITBIS vigente en la fecha, pagos que suman el total, códigos de provincia y municipio del catálogo DGII, vencimiento del rango, ISO 4217 y tasa de cambio. Son 38 reglas con mensaje propio; un documento que la DGII rechazaría se detiene antes de firmarse.

### 6.4 Representación impresa

`invoice-renderer.service.ts` incluye e-NCF, código de seguridad (6 caracteres), fecha y hora de firma literal del XML firmado, QR como *data URI* (no depende de red) y la leyenda de contingencia del Instructivo cuando aplica. El URL del QR codifica con `encodeURIComponent`, como exige la *Descripción Técnica Emisores Electrónicos* para caracteres reservados: lo comprobé porque uno de mis documentos tiene código de seguridad `C/i794`, con barra.

**Observación de interpretación (BAJA).** El Informe Técnico dice «primeros seis dígitos del **hash** del SignatureValue»; el producto toma los primeros seis caracteres del SignatureValue. Es la interpretación que usa la propia DGII en su Facturador Gratuito y la industria, pero la redacción oficial es ambigua. Se confirmará en la certificación.

---

## 7. Auditoría de facturación electrónica: verificación independiente

### 7.1 Conformidad con los XSD oficiales

Generé con el constructor del producto los 24 documentos que cubre su suite de conformidad (21 e-CF de los 10 tipos y 3 RFCE), los firmé, y los validé con el `xmllint` **nativo** (libxml2 del sistema, no la versión WebAssembly del producto) contra los XSD de `docs/fiscal/do-republica-dominicana/05-xsd/`.

```
XSD nativo: pass=24 fail=0
```

Para que los XSD oficiales compilen hay que corregir dos defectos **de los propios archivos de la DGII** (un nombre de tipo con espacio inicial en el e-CF 31 y grupos `(?:` que el estándar XSD no admite en RFCE y ACECF). El producto los corrige solo en memoria y comprueba que el defecto exista antes de corregirlo; mi script aplica la misma corrección mínima.

### 7.2 Firma digital

| Requisito (*Firmado de e-CF*) | Producto | Verificado |
|---|---|---|
| RSA-SHA256 | `http://www.w3.org/2001/04/xmldsig-more#rsa-sha256` | ✔ |
| Digest SHA-256 | `http://www.w3.org/2001/04/xmlenc#sha256` | ✔ |
| C14N inclusiva | `REC-xml-c14n-20010315` | ✔ |
| Transform enveloped | sí | ✔ |
| Reference URI="" | sí, una sola | ✔ |
| X509Certificate en KeyInfo | sí | ✔ |
| Sin espacios entre elementos | `compactXml` antes de firmar | ✔ |

Verificación criptográfica con **`signxml`** (Python), sin código del producto:

```
signxml: ok=24 fail=0
```

### 7.3 Aritmética

Recalculé, para cada e-CF, suma de líneas, gravado, exento, ITBIS por tasa, impuestos adicionales y total. Los 21 cuadran. El único caso que mi primer cálculo marcó (ISC específico) resultó correcto: el Formato e-CF, casilla 101, ordena sumar los selectivos 006–039 a la base antes de aplicar la tasa, y el producto lo hace (182,02 = 18 % × 1 011,23).

### 7.4 Integración con los servicios de la DGII

| Servicio | Ruta del producto | Ruta oficial (*Descripción Técnica Servicios DGII*) | Coincide |
|---|---|---|---|
| Semilla | `/autenticacion/api/autenticacion/semilla` | ídem | ✔ |
| Validar semilla | `/autenticacion/api/autenticacion/validarsemilla` | ídem | ✔ |
| Recepción | `/recepcion/api/facturaselectronicas` | ídem | ✔ |
| Recepción RFCE | `fc.dgii.gov.do/{amb}/recepcionfc/api/recepcion/ecf` | ídem | ✔ |
| Consulta RFCE | `/consultarfce/api/Consultas/Consulta` | ídem | ✔ |
| Consulta resultado | `/consultaresultado/api/consultas/estado` | ídem | ✔ |
| Consulta TrackIds | `/consultatrackids/api/trackids/consulta` | ídem (no publicado en CerteCF; el producto lo trata como nulo) | ✔ |
| Consulta estado e-CF | `/consultaestado/api/consultas/estado` | ídem | ✔ |
| Aprobación comercial | `/aprobacioncomercial/api/aprobacioncomercial` | ídem | ✔ |
| Anulación de rangos | `/anulacionrangos/api/operaciones/anularrango` | ídem | ✔ |
| Directorio | `/consultadirectorio/api/consultas/obtenerdirectorioporrnc` | ídem | ✔ |
| Timbre (QR) | `/consultatimbre`, `fc…/consultatimbrefc` | ídem | ✔ |

**Prueba en vivo (solo lectura).** `GET https://ecf.dgii.gov.do/testecf/autenticacion/api/autenticacion/semilla` → HTTP 200. El firmador del producto firmó la semilla real; el resultado verifica y valida contra `Semilla v.1.0.xsd` (`evidencias/semilla-testecf-*.xml`). No envié `validarsemilla`: con un certificado autofirmado la DGII responde «Tipo de certificado no admitido», como ya consta en `docs/auditorias/2026-12-13-prueba-testecf/`.

### 7.5 Servicios de receptor

Para que un contribuyente reciba e-CF de otros (obligatorio para ser emisor-receptor), el producto expone por empresa (`dgii-receptor.controller.ts`):

- `POST einvoicing/do/receptor/:rnc/fe/recepcion/api/ecf`
- `POST …/fe/aprobacioncomercial/api/ecf`
- `GET …/fe/autenticacion/api/semilla`
- `POST …/fe/autenticacion/api/validacioncertificado`

La recepción verifica la firma del documento recibido y responde ARECF con el motivo correspondiente. Hay pruebas de integración y HTTP del receptor.

### 7.6 Resiliencia del envío

Diseño verificado en código y por pruebas de integración del repositorio:

- Estado **UNKNOWN** distinto de rechazo: un fallo de red tras enviar no se trata como «no enviado».
- **Registro de intentos** (`fiscal_submission_attempts`) con entrega NOT_DELIVERED / DELIVERED / UNKNOWN.
- **Conciliación antes de reenviar**: consulta TrackIds (o `consultarfce` para el resumen); si la DGII no contesta, no se reenvía a ciegas.
- **Sellado inmutable**: un *trigger* calcula el SHA-256 del XML firmado y rechaza reescribirlo; un reintento transmite el mismo documento que se imprimió.
- **Historial de transiciones** escrito por *trigger*, solo inserción.
- **Fencing** entre trabajadores y **idempotencia** reanudable en las ventas POS y asientos.

Es un diseño de nivel empresarial. Su punto débil es el obvio: no se ha ejercitado contra respuestas reales de la DGII más allá de la autenticación.

### 7.7 Contingencia

| Situación (Instructivo de Contingencia) | Lo que exige | Producto |
|---|---|---|
| DGII no responde, el emisor sí puede firmar | Emitir, entregar con leyenda «e-CF emitido en modalidad de Contingencia…», transmitir en ≤72 h | ✔ El servidor sella y difiere la transmisión; leyenda en `invoice.pdf.contingency_legend_do` |
| **El emisor pierde conectividad** | «Deberá generar los e-CF de manera offline» y remitirlos en ≤72 h | **✘ No es posible**: el certificado está en la bóveda del servidor. El POS sin conexión solo imprime **serie B** si hay contingencia declarada (`apps/pos/src/app/domain/offline-sale.ts`, `paperAllowed`) → **H-01** |
| Imposibilidad técnica de emitir | Declarar en OFV; serie B; máximo 15 días | ✔ Registro de contingencia, rangos B reservados al terminal, atestación del cajero |

---

## 8. Auditoría técnica

### 8.1 Arquitectura

- **Monolito modular NestJS** + Angular + POS Angular + Electron. Fronteras entre módulos vigiladas por `verify:boundaries`.
- **Patrón de mercado** (`markets/<país>/`): cada país aporta documentos, impuestos, formatos y regímenes con el mismo contrato. Facilita mantener RD sin contaminar el núcleo.
- **Adaptador por régimen fiscal** (`regime-adapter.base.ts`) con *build → seal → transmit*.
- **Colas BullMQ** sobre Redis para transmisión, correo y trabajos.
- **Multi-inquilino** por `organization_id` con **RLS de PostgreSQL** ejecutado como rol de aplicación (`verify:rls-runtime`).

Valoración: buena separación de responsabilidades, cohesión alta en facturación. El tamaño (≈350 000 líneas en un solo repositorio y ~55 módulos) es un riesgo de mantenimiento para un equipo pequeño.

### 8.2 Calidad del código

- TypeScript tipado, errores localizados por clave (`InternalServerError('einvoicing.do.…')`), sin cadenas sueltas.
- Comentarios extensos que explican el **porqué** y citan la norma o el hallazgo que originó la regla. Es documentación valiosa; también hace los archivos largos (`ecf-xml-builder.service.ts`, 1 054 líneas; `invoices.service.ts`, 2 937 líneas).
- ~40 verificadores propios en CI (`verify:*`) que convierten reglas en puertas: montos con redondeo único, columnas de fecha, prosa sin traducir, RLS, cobertura de verificación reforzada, etc.
- Deuda visible: `invoices.service.ts` concentra demasiado; ~58 rutas `@Idempotent` no reanudables (seguras, pero exigen intervención tras una caída).

### 8.3 Base de datos

- 272 migraciones; las apliqué desde cero sobre PostgreSQL 16 + pgvector **sin errores**.
- Restricciones e invariantes en la base (no solo en código): sellado inmutable, historial solo de inserción, índices únicos parciales para idempotencia.
- `check:schema-drift` en CI (no lo ejecuté).
- Copias de seguridad: hay prueba de *dump*/restauración en CI; **no hay** política de copias ni RPO/RTO de un entorno real (NV).

### 8.4 Pruebas ejecutadas por mí

| Suite | Resultado |
|---|---|
| Unitarias: facturación DO, mercado DO, QR, motor de impuestos, renderizado, retenciones, ventana de notas de crédito | **506 aprobadas, 17 omitidas** (las omitidas requieren BD), 36 suites |
| Conformidad XSD (`ecf-xsd-conformance.spec.ts`) | **39/39** |
| Migraciones desde cero | **OK** |
| Integración (PostgreSQL 16 real, migrado desde cero): todo `einvoicing` (DO y demás países), `invoices`, `pos`, `markets/do` | **88 suites, 1 101 pruebas aprobadas, 0 omitidas** (158 s) |
| Verificación independiente XSD (xmllint nativo) | **24/24** |
| Verificación independiente de firmas (signxml) | **24/24** |
| Aritmética independiente | **21/21** e-CF |
| Semilla real TesteCF firmada y válida contra XSD | **OK** |

---

## 9. Auditoría de seguridad (alcance limitado)

| Control | Evidencia | Valoración |
|---|---|---|
| Custodia de certificados | `certificate-vault.service.ts`: AES-256-GCM; clave de datos por registro envuelta con KMS o derivada con scrypt; rotación de llaves con prueba de integración | Bueno |
| Cadena de confianza del certificado | `certificate-trust.ts`; en producción exige `SIGNING_TRUSTED_CA_BUNDLE_DO` | Bueno, pero el **almacén de CA dominicanas no se distribuye**: el operador debe construirlo (H-07) |
| Titular del certificado | `certificate-inspector.ts` acepta RNC de la empresa **o cédula de persona física** representante | Correcto según Aviso 07-23 e Informe Técnico (certificado «para procesos tributarios» de quien representa al contribuyente) |
| Aislamiento de inquilinos | RLS en PostgreSQL + `verify:rls`, `verify:tenant-scope` | Bueno (no lo reejecuté) |
| Sesión | Cookies `httpOnly`, CSRF `__Host-`, rotación de *refresh*, verificación reforzada (step-up) en acciones fiscales sensibles | Bueno según `verify:auth-contract` (no lo reejecuté) |
| Dependencias de producción | `npm audit --omit=dev`: **0 críticas, 0 altas, 49 moderadas** (ejecutado por mí) | Aceptable; moderadas sin triage |
| Cabeceras HTTP | CSP, HSTS, X-Frame-Options en `serve.json` | Bueno si se replican tras el proxy |
| Prueba de intrusión | — | **NV** |
| MFA | Existe verificación reforzada; no verifiqué un segundo factor obligatorio | NV |

**No declaro el software seguro.** Declaro que sus controles de diseño son sólidos y que falta una prueba de intrusión.

---

## 10. Rendimiento, escalabilidad y operaciones

| Aspecto | Estado | Evidencia |
|---|---|---|
| Rendimiento POS con e-CF firmado | ~9–10 ventas/s, p50 ≈ 2 s con concurrencia 20 en una réplica | `docs/auditorias/2026-12-14-mision-robustecimiento/evidencias/carga/` (no reejecutado por mí) |
| Varias réplicas | NV | No medido |
| Transmisión masiva a la DGII | NV | No medido |
| CI | Existe (`ci.yml`): lint, pruebas, migraciones, verificadores, CodeQL. Último CI de `main` terminado: verde (`d191d34d`); el de `c99e9b32` seguía en curso al auditar | `gh api` |
| Gobernanza | El workflow `Governance` falla en `main` a propósito porque la rama **no tiene reglas** (`rulesets: []`) | `gh api` |
| Versiones | **0 etiquetas** | `git tag` |
| Imágenes | `release.yml` publica imágenes firmadas (cosign) en GHCR al etiquetar | Nunca ejecutado |
| Infraestructura como código | **Inexistente** (ni Terraform, ni Helm, ni manifiestos) | Búsqueda en el repositorio |
| Monitoreo | Reglas de alertas Prometheus en `deploy/monitoring/` | No validadas en un Prometheus real |
| Recuperación ante desastres | NV | Sin entorno |

---

## 11. Fuentes consultadas en internet (14-dic-2026)

Diferenciadas por tipo. La DGII bloquea este entorno (403), así que las disposiciones de 2026 se confirmaron con varias fuentes secundarias concordantes y, cuando existía, con el texto archivado en el repositorio.

| Fuente | Tipo | Qué confirma |
|---|---|---|
| [DGII: prórroga de seis meses a pequeños, micro y no clasificados](https://dgii.gov.do/noticias/Paginas/DGII-otorga-prorroga-seis-meses-Peque%C3%B1os-Micros-y-no-clasificados.aspx) | Oficial (no accesible desde aquí; título y URL vía buscador) | Aviso 06-26: plazo hasta el 15-nov-2026 |
| [Diario Libre, 30-nov-2026](https://www.diariolibre.com/economia/finanzas/2026/11/30/facturacion-electronica-en-republica-dominicana-nuevos-plazos-anuncia/3735693) | Prensa | Nuevos plazos en el primer trimestre de 2027; sin sanciones mientras tanto |
| [Acento](https://acento.com.do/economia/dgii-anunciara-en-2027-nuevos-plazos-para-la-facturacion-electronica-de-colmados-y-mipymes-9799429.html), [El Día](https://eldia.com.do/dgii-anunciara-en-2027-nuevos-plazos-de-facturacion-electronica-para-colmados-y-pymes/), [El Nacional](https://elnacional.com.do/economia/impuesto-internos-vuelve-prolonga-plazo-factura-electronica-negocios-pequenos_587562.html) | Prensa | Serie B permitida al último grupo mientras se formaliza; ~175 000 contribuyentes en FE; dispensa de 607/608 a quien factura 100 % electrónico |
| [Diario Libre, 10-sep-2026](https://www.diariolibre.com/economia/negocios/2026/09/10/dgii-advierte-no-habra-prorroga-para-la-factura-electronica/3655048) | Prensa | Postura anterior («no habrá prórroga»), ya superada |
| [Ley 30-26, texto publicado (abogadom.net)](https://abogadom.net/uploads/legislaciones/leyes/20260703110942-8f9f265448b9.pdf) | Texto legal (copia no oficial; el repositorio archiva también la versión oficial) | Promulgación 18-jun-2026 |
| [Deloitte, 3-jul-2026](https://www.deloitte.com/latam/es/services/tax/perspectives/do-3jul26-ley-tributaria-cambios-isr-itbis-fiscalidad.html), [PwC](https://www.pwc.com/ia/es/publicaciones/Noticias-Tax-Legal/Tax-and-legal-2026/modificaciones-Ley-30-26.pdf), [Guzmán Ariza](https://drlawyer.com/espanol/informe-y-recomendaciones-sobre-las-principales-modificaciones-introducidas-por-la-ley-num-30-26-de-medidas-pro-crecimiento-economico-simplificacion-fiscal-y-mitigacion-de-la-crisis-internacional/) | Asesoría | ITBIS 18 % sin cambios; percepción en aduana a no inscritos; reglamentos pendientes |
| [Acento: retención pasa de 10 a 15 % el 1-jul](https://acento.com.do/economia/aumento-de-retencion-del-isr-entra-en-vigor-este-miercoles-1-de-julio-pasara-de-10-a-15-9709675.html), [Siempre al Día: 15 % a servicios digitales del exterior](https://siemprealdia.co/republica-dominicana/impuestos/retencion-pagos-a-pagos-al-exterior-ley-30-26-servicios-digitales/), [Presidencia: Hacienda aclara alcance](https://presidencia.gob.do/noticias/ministerio-de-hacienda-y-economia-aclara-que-ley-30-26-no-dispone-impuestos-por) | Prensa / oficial | 15 % desde 1-jul-2026 sobre regalías, software, publicidad y almacenamiento pagados al exterior |
| [Revista Mercado: recargos de mora](https://revistamercado.do/money-invest/daily-news/ley-30-26-recargos-mora-itbis/) | Prensa | Plazos de 606/607 (día 15) e IT-1 (día 20) sin cambios |

**Pendiente de confirmación oficial:** la retención transitoria del 30 % sobre pagos al exterior superiores a RD$1 000 millones (2026–2028) que el producto implementa con la etiqueta «verificar con contabilidad»; las fuentes secundarias consultadas no la confirman con claridad.

---

## 12. Matriz de evidencias

| ID | Área | Requisito | Estado | Evidencia encontrada | Fuente oficial o técnica | Deficiencia | Riesgo |
|---|---|---|---|---|---|---|---|
| E-01 | e-CF | 10 tipos de e-CF con su XSD | COMPLETA (técnica) | `ecf-xml-builder.service.ts`; 21 XML válidos con xmllint nativo | XSD e-CF 31–47 v1.0 | Sin aceptación DGII | Medio |
| E-02 | e-CF | Firma XMLDSig | COMPLETA | `ecf-signer.service.ts`; 24/24 con signxml | *Firmado de e-CF* | — | Bajo |
| E-03 | e-CF | RFCE para E32 < 250 000 | COMPLETA (técnica) | `dgii.adapter.ts:313`; 3 RFCE válidos y firmados | XSD RFCE 32; *Descripción Técnica Servicios* | — | Bajo |
| E-04 | e-CF | Autenticación por semilla | COMPLETA hasta donde es verificable | `dgii-auth.service.ts`; semilla real firmada válida | XSD Semilla; *Descripción Técnica Servicios* | Falta certificado real | Medio |
| E-05 | e-CF | Recepción, TrackId, consulta de estado | SIN PRUEBAS reales | `dgii-transport.service.ts`; pruebas con dobles | *Descripción Técnica Servicios* | No ejercitado contra DGII | Medio |
| E-06 | e-CF | Aprobación comercial (ACECF) | COMPLETA en código | `dgii-event-xml.builder.ts:83` | XSD ACECF; NG 01-20 | No verificado contra DGII | Medio |
| E-07 | e-CF | Acuse de recibo (ARECF) | COMPLETA en código | `:153`, `dgii-receptor.service.ts` | XSD ARECF | Ídem | Medio |
| E-08 | e-CF | Anulación de rangos (ANECF) | COMPLETA en código | `:116`; integración `void-range` | XSD ANECF | Ídem | Medio |
| E-09 | e-CF | Recepción de e-CF de terceros | COMPLETA en código | `dgii-receptor.controller.ts` (4 rutas) | NG 10-21 art. 5 a) iii | URL pública por empresa debe registrarse en la DGII | Medio |
| E-10 | e-CF | Código de seguridad y QR | COMPLETA | `ecf-signer.service.ts:securityCode`, `dgii.adapter.ts:724`, `fiscal-qr.ts` | Informe Técnico §18 | Interpretación «hash» ambigua | Bajo |
| E-11 | e-CF | Representación impresa | COMPLETA | `invoice-renderer.service.ts` | *Representación Impresa (modelos)* | No contrastada visualmente por mí | Bajo |
| E-12 | e-CF | Contingencia por DGII caída | COMPLETA | sellado antes de suspender; leyenda | Instructivo de Contingencia; Decreto 587-24 art. 40 | — | Bajo |
| E-13 | e-CF | Contingencia por falta de conectividad del emisor | CON LIMITACIONES | `offline-sale.ts`: solo serie B | Instructivo de Contingencia | No firma offline | **Alto** |
| E-14 | e-CF | No duplicar ni perder e-CF | COMPLETA | estado UNKNOWN, registro de intentos, fencing | Ley 32-23 (unicidad) | Sin prueba real | Medio |
| E-15 | e-CF | Conservación íntegra | COMPLETA en BD | *trigger* de SHA-256 e inmutabilidad | NG 01-20 art. 16; Ley 11-92 art. 50 | Política de retención/archivo de largo plazo no definida en infraestructura | Medio |
| E-16 | e-CF | Endpoints DGII correctos | COMPLETA | `dgii-endpoints.ts` vs. documento oficial | *Descripción Técnica Servicios* (may-2026) | — | Bajo |
| E-17 | NCF | Serie B (B01–B17) | COMPLETA | `markets/do/documents.ts` | NG 06-18; Decreto 254-06 | — | Bajo |
| E-18 | Impuestos | ITBIS por fecha | COMPLETA | `statutory_tax_rates`, validación por fecha | Ley 11-92; Dec. 293-11 | — | Bajo |
| E-19 | Impuestos | ISC en base del ITBIS | COMPLETA | cálculo verificado (182,02) | Formato e-CF casilla 101 | Montos trimestrales se cargan a mano | Medio |
| E-20 | Impuestos | Retenciones (incl. Ley 30-26) | COMPLETA / pendiente de confirmación (30 %) | `markets/do/taxes.ts` | NG 02-05…02-26; Ley 30-26 | Revisión contable pendiente | Medio |
| E-21 | Formatos | 606/607/608/609/623 | PARCIAL | `markets/do/returns/*`; pruebas del repo | NG 07-18, 05-19 | **No pre-validados** | **Alto** |
| E-22 | Declaraciones | IT-1, IR-17, IR-3, IR-2, IR-1 | PARCIAL (borradores) | `markets/do/returns/*` | Formularios DGII | Se digitan a mano | Medio |
| E-23 | Declaraciones | IR-18 | INEXISTENTE | — | — | — | Medio |
| E-24 | Regímenes | RST | INEXISTENTE | — | Ley 30-26 art. 35 | Falta reglamento | Medio |
| E-25 | Contabilidad | La emisión contabiliza | COMPLETA | `invoice-posting.service.ts`; integración | — | — | Bajo |
| E-26 | Certificados | Custodia cifrada | COMPLETA | `certificate-vault.service.ts` | Ley 126-02; NG 10-21 art. 14 d) | — | Bajo |
| E-27 | Certificados | Almacén de CA acreditadas por INDOTEL | CON LIMITACIONES | `SIGNING_TRUSTED_CA_BUNDLE_DO` sin archivo distribuido | Ley 126-02 | Sin él, producción no arranca la firma | Medio |
| E-28 | Pagos | Cobro con tarjeta local | INEXISTENTE | solo `stripe.provider.ts` | — | POS registra, no procesa | Medio |
| E-29 | Operación | Versiones publicadas | INEXISTENTE | 0 etiquetas | — | — | Alto (comercial) |
| E-30 | Operación | Infraestructura definida | INEXISTENTE | sin IaC | NG 10-21 art. 14 e) (para proveedor) | — | Alto |

---

## 13. Matriz de puntuaciones

Escala del encargo (1–10; 10 solo con cumplimiento plenamente demostrado). **Ningún área llega a 10**: a todas les falta evidencia de operación real o de aceptación de la DGII. Los trámites administrativos excluidos **no restan** puntos; restan solo en lo que su ausencia impide verificar.

| # | Área | Nota | Justificación | Evidencia | Deficiencias | Recomendación |
|---|---|---|---|---|---|---|
| 1 | Completitud funcional (facturación) | **8** | Todos los tipos, eventos, serie B, recepción, notas, contingencia | §6, §7 | Offline e-CF, IR-18, RST, pasarelas | Ver roadmap |
| 2 | Robustez | **8** | UNKNOWN, conciliación, inmutabilidad, idempotencia, carga con defectos reales encontrados y corregidos | §7.6 | Sin respuestas reales de la DGII | Certificación como prueba de robustez |
| 3 | Madurez del producto | **5** | Diseño maduro; cero versiones, cero clientes, cero e-CF aceptados | §10 | — | Primera versión y piloto |
| 4 | Arquitectura | **8** | Monolito modular, patrón de mercado, adaptadores, RLS | §8.1 | Tamaño frente al equipo | Mantener puertas de CI |
| 5 | Calidad del código | **8** | Tipado, errores localizados, verificadores propios | §8.2 | Servicios muy grandes | Partir `invoices.service.ts` |
| 6 | Seguridad | **7** | Controles sólidos verificables | §9 | Sin pentest, 49 moderadas | Pentest antes de vender |
| 7 | Escalabilidad | **6** | Diseño apto | §10 | Varias réplicas NV | Prueba de carga multi-réplica |
| 8 | Rendimiento | **6** | Cifras de una réplica razonables | §10 | Sin red/TLS ni volumen | Medir en entorno real |
| 9 | Mantenibilidad | **7** | Documentación y puertas excelentes | §8.2 | ≈350 000 líneas, ~55 módulos | Reducir alcance comercial inicial |
| 10 | Base de datos | **8** | Invariantes en BD, migraciones limpias | §8.3 | Backups reales NV | Política de copias |
| 11 | APIs e integraciones | **7** | 12 servicios DGII correctos | §7.4 | Sin pasarelas locales; DGII sin ejercitar | Integrar Azul/CardNet |
| 12 | Automatización y DevOps | **5** | CI amplio, imágenes firmadas | §10 | Sin IaC, sin versiones | IaC + primera versión |
| 13 | Calidad contable | **7** | La emisión contabiliza; verificadores de libro mayor | §6.1 | No auditado a fondo por mí | Revisión de un contador |
| 14 | Cumplimiento tributario RD | **8** | Tasas por fecha, ISC, propina, retenciones, Ley 30-26 | §5.2 | 30 % por confirmar | Revisión contable |
| 15 | Formularios fiscales | **6** | 5 formatos + 6 borradores | §5.3 | Nada pre-validado; IR-18 y RST | Pre-validar |
| 16 | Facturación electrónica (técnica) | **8** | Verificado de forma independiente | §7 | Sin aceptación DGII | Certificación |
| 17 | Preparación como emisor electrónico | **8** | Emisión + recepción + eventos | §7 | Offline (H-01) | Firma local opcional |
| 18 | Preparación como proveedor de servicios FE | **5** | Software cubre art. 5 y 7 de la NG 10-21 | §14 | Art. 14 operativo ausente | Ver §14 |
| 19 | Adaptación al mercado dominicano | **8** | DOP, español, RNC/cédula, catálogos DGII, TSS | §4, §5 | Pasarelas locales | — |
| 20 | Preparación comercial | **5** | Producto capaz | §15 | Sin versión, sin infraestructura, sin soporte | Fase 5 |

**Media: 6,9 / 10.** **Preparación técnica para facturar (áreas 1, 2, 14, 16, 17): 8 / 10.**

---

## 14. Emisor electrónico frente a proveedor de servicios

| Dimensión | Como **sistema emisor** de un contribuyente | Como **proveedor de servicios de FE** (NG 10-21) |
|---|---|---|
| Quién se certifica | El contribuyente, con su certificado | El proveedor **y además** cada cliente como emisor (art. 13) |
| Software: emisión, envío, RI | ✔ | ✔ (art. 5 a) |
| Software: recepción de e-CF | ✔ | ✔ (art. 5 a iii) |
| Software: ARECF, ACECF, RFCE | ✔ | ✔ (art. 5 b, c, d) |
| Almacenamiento y exhibición | ✔ en BD inmutable | ✔ en software; **política de conservación de 10 años y exhibición a la DGII no definida operativamente** |
| REST, XML, HTTPS (art. 7) | ✔ | ✔ |
| Firma con el certificado de cada cliente (art. 14 h) | ✔ un certificado por empresa en la bóveda | ✔ |
| SLA de disponibilidad (art. 14 e) | No exigido | **✘ inexistente** |
| Mesa de ayuda (art. 14 f) | No exigida | **✘ inexistente** (es operativo) |
| Infraestructura segura demostrable (art. 14 d) | Recomendable | **✘ sin entorno definido** |
| Confidencialidad (art. 14 a) | RLS y cifrado | Diseño sí; falta pentest y políticas |

**Conclusión:** el **software** está muy cerca de lo que la NG 10-21 pide a un proveedor; la **empresa** que lo opere todavía no tiene lo que el art. 14 exige. No debe anunciarse como «proveedor de servicios de facturación electrónica» hasta tener la autorización (trámite) y la operación (SLA, soporte, infraestructura).

---

## 15. Preparación comercial por categoría

| Categoría | ¿Vendible hoy? | Afirmación legítima | Afirmación que **no** debe usarse aún |
|---|---|---|---|
| Software de facturación (NCF serie B) | **Sí, en piloto** | «Facturación con NCF, cálculo de ITBIS, retenciones y propina legal» | — |
| Sistema administrativo / contable | **Sí, en piloto** | «Contabilidad integrada: cada factura genera su asiento» | «Contabilidad certificada» (no existe tal certificación) |
| ERP | Con reservas | «Módulos de ventas, compras, inventario, nómina y contabilidad» | «ERP completo» sin auditar los módulos no revisados |
| Software de facturación electrónica | **No todavía** | «Preparado para la certificación e-CF de la DGII» | «Certificado por la DGII», «Emisor electrónico autorizado», «Factura electrónica lista» |
| Plataforma SaaS empresarial | Con reservas | «Multiempresa con aislamiento por inquilino» | «Alta disponibilidad», «SLA» (sin entorno ni medición) |
| Proveedor de servicios de FE | **No** | — | «Proveedor autorizado de facturación electrónica» |
| Generación de formatos 606/607 | Con reservas | «Genera los archivos 606/607/608/609 para su revisión» | «Validados por la DGII» |

---

## 16. Clasificación comercial final

**MVP EN DESARROLLO (avanzado).**

Por qué no **PROTOTIPO**: el núcleo funciona; lo comprobé generando, validando y verificando documentos con herramientas independientes, y la suite pasa.

Por qué no **COMERCIALIZABLE CON LIMITACIONES** todavía, aun excluyendo los trámites:

1. La prueba técnica decisiva de un software de e-CF es que la DGII acepte sus documentos. Esa prueba es un trámite, pero su resultado es **técnico** y no existe.
2. No hay una versión publicada ni un entorno de producción definido: no hay «producto» que entregar, solo código.
3. H-01 (offline) y E-21 (formatos sin pre-validar) afectan a la operación diaria de un comercio.

Lectura en positivo, que es lo que pidió el solicitante: **como software de facturación electrónica, está técnicamente listo para iniciar la certificación**. No encontré ningún defecto técnico que haga esperar un rechazo de la DGII por estructura, firma o aritmética.

---

## 17. Análisis de riesgos

| ID | Severidad | Descripción | Evidencia | Consecuencia | Prob. | Impacto | Prioridad | Solución |
|---|---|---|---|---|---|---|---|---|
| H-01 | **ALTO** | Sin conexión, no se pueden emitir e-CF; solo serie B con contingencia declarada en la OFV | `apps/pos/src/app/domain/offline-sale.ts` (`paperAllowed`); certificado solo en el servidor | Un comercio obligado a e-CF que pierde internet debe declarar contingencia y usar serie B pre-autorizada, en vez de la vía prevista de e-CF offline + 72 h | Alta (cortes frecuentes) | Medio-alto | P1 | Firma en el terminal (Electron/POS) con certificado local opcional, cola de e-CF firmados y transmisión diferida; o documentar la vía serie B como política de contingencia del cliente |
| H-02 | **ALTO** | Formatos 606/607/608/609 sin pre-validación DGII | Matriz interna §3; no hay evidencia de la herramienta | Rechazo del envío, multas por formato | Media | Alto | P1 | Pasar archivos reales por la herramienta DGII y fijarlos como casos de prueba |
| H-03 | **ALTO** (madurez) | Ningún intercambio real con la DGII más allá de la semilla | §7.4 | Defectos de integración aún desconocidos | Media | Alto | P0 | Certificación (protocolo ya escrito en `docs/operacion/protocolo-certificacion-ecf.md`) |
| H-04 | **ALTO** (operación) | Sin infraestructura como código ni versión publicada | §10 | No hay qué desplegar de forma repetible | Cierta | Alto | P1 | IaC + `v0.1.0` |
| H-05 | **MEDIO** | Sin pasarelas de pago locales | solo Stripe | El POS registra tarjeta pero no cobra | Cierta | Medio | P2 | Integrar Azul y/o CardNet |
| H-06 | **MEDIO** | IR-18 y RST inexistentes | §5.3 | Clientes RST no atendidos | Cierta | Medio | P2 | Implementar al publicarse el reglamento |
| H-07 | **MEDIO** | Almacén de CA dominicanas no distribuido | `.env.example:469` | Sin él no se firma en producción; riesgo de configurarlo mal | Media | Medio | P2 | Versionar el *bundle* de CA acreditadas por INDOTEL con su procedencia |
| H-08 | **MEDIO** | Sin prueba de intrusión | §9 | Vulnerabilidades desconocidas en datos fiscales | Media | Alto | P1 | Pentest externo |
| H-09 | **MEDIO** | Escalado multi-réplica no medido | §10 | Sorpresas bajo carga real | Media | Medio | P2 | Carga con 2+ réplicas y red real |
| H-10 | **BAJO** | Documentación interna dice «certificado de persona jurídica»; la norma y el código usan el certificado del representante (persona física) | `MATRIZ-CUMPLIMIENTO-RD.md` C-01, informe de robustecimiento §11 vs. Aviso 07-23 y `certificate-inspector.ts` | Confusión al pedir el certificado | Media | Bajo | P3 | Corregir la redacción |
| H-11 | **BAJO** | «Hash del SignatureValue» ambiguo | Informe Técnico | Código de seguridad distinto del esperado | Baja | Medio | P3 | Confirmar en certificación |
| H-12 | **BAJO** | 49 vulnerabilidades moderadas | `npm audit` | — | Baja | Bajo | P3 | Triage |
| H-13 | **BAJO** | ISC específico se actualiza a mano cada trimestre | `DGII-CA101-…-2026-T4.txt` | Cálculo con monto vencido | Media | Medio | P2 | Alerta al cambiar el trimestre |

No identifiqué riesgos **CRÍTICOS** de naturaleza técnica en la facturación. El único que sería crítico —no tener ningún e-CF aceptado— es, por definición del encargo, administrativo; lo dejo como ALTO por lo que implica técnicamente.

---

## 18. Roadmap

Estimaciones preliminares, con el supuesto de un equipo de 2–3 desarrolladores que ya conoce el código.

### Fase 1 — Correcciones críticas para facturar

| Prioridad | Tarea | Problema que resuelve | Dependencias | Complejidad | Criterio de aceptación | Evidencia de cierre |
|---|---|---|---|---|---|---|
| P0 | Ejecutar el protocolo de certificación en TesteCF/CerteCF | H-03 | Certificado real (trámite) | Baja en código | 10 tipos + RFCE + ACECF/ARECF/ANECF aceptados | Respuestas DGII archivadas con SHA-256 |
| P1 | Pre-validar 606/607/608/609 | H-02 | Contador con Excel/Windows | Baja | Herramienta DGII sin errores | Capturas + archivos como *fixtures* |
| P1 | Definir infraestructura y publicar `v0.1.0` | H-04 | Decisión de proveedor de nube | Media (2–3 semanas) | Despliegue reproducible desde cero | IaC en el repo + etiqueta |
| P1 | Decidir y resolver la contingencia offline | H-01 | Decisión de producto | Alta si se firma en el terminal (4–6 semanas); baja si se documenta la vía serie B | Venta e-CF sin red transmitida en ≤72 h, o política serie B documentada y probada | Prueba E2E con red cortada |

### Fase 2 — Cumplimiento fiscal y normativo

| Prioridad | Tarea | Complejidad | Criterio |
|---|---|---|---|
| P1 | Revisión de un contador de retenciones (30 %), anticipos e IR-2 | Baja | Informe firmado |
| P2 | IR-18 con fuente oficial | Media | Borrador probado contra el formulario |
| P2 | RST cuando se publique el reglamento | Media | Ídem |
| P2 | Alerta trimestral de montos de ISC | Baja | Aviso al vencer el trimestre |
| P3 | Corregir «persona jurídica» en la documentación (H-10) | Trivial | Texto alineado con Aviso 07-23 |

### Fase 3 — Robustecimiento tecnológico

| Prioridad | Tarea | Complejidad |
|---|---|---|
| P1 | Prueba de intrusión externa | Media (contratación) |
| P2 | Carga con varias réplicas, red y TLS | Media |
| P2 | Distribuir el almacén de CA (H-07) | Baja |
| P3 | Triage de las 49 moderadas | Baja |
| P3 | Partir `invoices.service.ts` | Media |

### Fase 4 — Maduración del producto

Pasarelas locales (Azul/CardNet), reanudación del resto de rutas idempotentes, consulta en línea del estado de NCF recibidos, tableros de estado fiscal por empresa.

### Fase 5 — Preparación comercial

Onboarding guiado (certificado, rangos, delegación), mesa de ayuda, SLA publicado, política de conservación de 10 años, contratos y, si se quiere ser proveedor, la solicitud según la NG 10-21.

---

## 19. Conclusión y dictamen

**¿Qué tan listo está el software para facturar en República Dominicana, sin contar los trámites?**

**Técnicamente listo para iniciar la certificación e-CF: 8/10.** Es la parte más sólida del producto y la que verifiqué con más profundidad. Lo que comprobé con mis propias herramientas —no con las del proyecto— es que:

- los 10 tipos de e-CF y el resumen RFCE validan contra los XSD oficiales de la DGII;
- las firmas son XMLDSig correctas según *Firmado de e-CF* y verifican con una biblioteca independiente;
- la aritmética cuadra, incluido el caso delicado del ISC dentro de la base del ITBIS;
- las 12 rutas de servicio coinciden con la Descripción Técnica de mayo de 2026;
- una semilla real de TesteCF se firma y valida correctamente.

Además soporta **NCF serie B**, lo que hoy importa: micro y pequeños contribuyentes pueden seguir con serie B hasta que la DGII fije nuevas fechas en el primer trimestre de 2027.

**Lo que falta no es, en su mayoría, código.** Lo técnico pendiente es la contingencia sin conexión (H-01), los formatos sin pre-validar (H-02), IR-18 y RST, y las pasarelas locales. Lo operativo es tener una versión, una infraestructura y soporte.

**Calificación global: 6,9 / 10. Clasificación: MVP EN DESARROLLO (avanzado), técnicamente listo para certificación.**

Este dictamen no sustituye la certificación de la DGII ni la revisión de un contador colegiado.
