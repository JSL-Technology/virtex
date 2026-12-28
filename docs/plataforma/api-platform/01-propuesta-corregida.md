# VIRTEX API Platform — propuesta corregida

**Estado:** `planned` · Propuesta · 2026-12-20 · Decisión registrada en [ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md) (propuesta).

Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir nada, con 14 cambios y 11 adiciones aplicados en su sitio. Cada cambio queda marcado:

- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.
- **➕ Adición An**: texto o sección que la propuesta no tenía.

La justificación completa de cada cambio está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md), con la lista de las 99 líneas del original que cambiaron. La propuesta ya venía en Markdown y se conserva su formato. Las secciones sin recuadro se mantienen palabra por palabra, salvo los restos de la conversación que quita el cambio 14 (11 imágenes de referencia de otros productos).

Todo lo regulatorio queda **a verificar con contador o abogado local**.

---

### Propuesta integral: API pública de VIRTEX

Arquitectura empresarial · API Platform · SaaS · Seguridad · Integraciones · Developer Experience

> ✎ **Corrección C14 — restos de la conversación.** Se quitaron los restos de la conversación en la que se generó la propuesta, que no son parte de ella: la línea «Procesó durante 1m 8s» del principio; las 11 imágenes de referencia, enlaces a `images.openai.com` con capturas de productos de terceros que no muestran VIRTEX; las citas «+1» que dejó el buscador, cambiadas por el enlace a la fuente oficial en 8.2, 13 y 14.4; y la etiqueta del botón «Enviar diagnóstico técnico» del formulario de la sección 23, donde ahora están las respuestas. Las líneas exactas están en la tabla del final de 02. Ver [cambio 14](02-cambios-y-justificacion.md).

Mi recomendación es que VIRTEX no desarrolle simplemente una API para que los clientes puedan consultar productos, registrar ventas o revisar inventarios. Mi propuesta es construir una plataforma de integración empresarial (VIRTEX API Platform) que se convierta en una parte estratégica del producto y del ecosistema comercial de VIRTEX.

La diferencia es importante:

* Una API convencional permite conectar algunos sistemas.

* Una API empresarial permite integrar procesos completos.

* Una API Platform permite que desarrolladores, empresas, proveedores tecnológicos y socios comerciales construyan soluciones sobre VIRTEX de manera segura, controlada y escalable.

El objetivo debe ser que un cliente pueda conectar su tienda online, aplicación móvil, marketplace, sistema contable, CRM, plataforma logística o software propio con VIRTEX sin depender de integraciones desarrolladas individualmente por el equipo de VIRTEX.

Mi recomendación es diseñarla desde el principio con estándares de una plataforma SaaS empresarial internacional, aunque inicialmente el mercado principal sea República Dominicana.

La propuesta toma como base la descripción institucional que compartiste: VIRTEX es una plataforma ERP + POS, multiempresa, multiusuario, modular y SaaS, con ventas, compras, inventario, contabilidad, finanzas, recursos humanos, facturación fiscal e integraciones. También considera su futura expansión a Latinoamérica.

Hay una distinción importante: el documento describe algunas capacidades como líneas contempladas o futuras. La API deberá exponer únicamente funcionalidades realmente implementadas y habilitadas, no funcionalidades que todavía estén en desarrollo.

### 1\. Visión general de VIRTEX API Platform

### VIRTEX API

Plataforma de integración empresarial

Una puerta de entrada segura a todo el ecosistema VIRTEX

Developer Portal

Documentación · Credenciales · Sandbox · Webhooks · Analytics

API Gateway

Autenticación · Autorización · Rate limiting · WAF · Routing

Identity & Access

OAuth · Scopes · Policies

API Management

Versiones · Cuotas · Keys

> ✎ **Corrección C1 — API Gateway y API Management.** En VIRTEX estas dos cajas no son un producto aparte. Lo que se hace sin saber quién llama (TLS, WAF, DDoS, límites de tamaño, límites de frecuencia gruesos y el enrutamiento a la celda de la empresa) lo hace el borde de AWS: CloudFront y AWS WAF (ADR-0020). Lo que exige saberlo (credenciales, alcances, políticas, cuotas por instalación y plan, versiones y claves) lo hace el módulo de la API pública dentro del monolito, con la función única de autorización (ADR-0007). Se mantienen todas las funciones; cambia dónde viven. Detalle en 3.1 y 3.3. Ver [cambio 1](02-cambios-y-justificacion.md).

Event Platform

Eventos · Webhooks · Colas

> ✎ **Corrección C2 — plataforma de eventos.** La plataforma de eventos de VIRTEX es la bandeja de salida (outbox) y la de entrada (inbox) con RabbitMQ (Amazon MQ) detrás del puerto `MessageBus` (ADR-0009 y ADR-0022), con entrega al menos una vez; Kafka solo entra con un ADR nuevo. Hoy los 19 eventos de negocio declarados en `contracts/business-events/` se emiten dentro del proceso después del commit, sin bandeja de salida, y el propio código advierte que si el proceso cae entre el commit y el envío el efecto se pierde (`shared/after-commit/after-commit.service.ts`). Por eso la bandeja de salida (entregable 1.6 de la hoja de ruta) va antes que los webhooks públicos (17). Ver [cambio 2](02-cambios-y-justificacion.md).

Observability

Logs · Métricas · Tracing

VIRTEX Core Services

ERP

POS

Inventario

Ventas

Compras

Finanzas

Contabilidad

Clientes

Proveedores

Fiscal

RR. HH.

Reportes

Integraciones externas

E-commerce · Marketplaces · Aplicaciones · Contabilidad · Logística · Partners

La API no debe acceder directamente a tablas de la base de datos. Debe comunicarse con los servicios de negocio de VIRTEX, respetando sus reglas, permisos, validaciones y transacciones.

### 2\. Qué debe permitir hacer la API

Propongo organizarla en dominios funcionales, siguiendo la estructura del ERP.

### 2.1. API de empresas y organizaciones

Debe permitir administrar el contexto empresarial.

Operaciones:

* Consultar la empresa del cliente.

* Consultar sucursales.

* Consultar almacenes.

* Consultar cajas y terminales POS autorizadas.

* Consultar configuraciones empresariales permitidas.

* Consultar monedas, impuestos y listas de precios.

* Consultar módulos habilitados.

* Consultar información de licenciamiento y capacidades contratadas.

Ejemplos:

```http
GET /v1/organization
GET /v1/companies
GET /v1/branches
GET /v1/warehouses
GET /v1/settings/currencies
GET /v1/settings/taxes
```

> ✎ **Corrección C4 — una dirección pública y los nombres de VIRTEX.** Decía `GET /api/v1/organizations` y el resto bajo `/api/v1`. La API pública tiene su propia dirección, `https://api.virtex.com/v1/...`, la misma que esta propuesta usa desde 6.1. La sirve un proceso aparte de la misma imagen, sin cookies, con CORS sin credenciales y con sus propias reglas de WAF y sus límites. El subdominio `api.` se añade a la tabla de subdominios del capítulo 08 cuando se acepte ADR-0033, y lo confirma el responsable del producto, que es quien decide los subdominios (ADR-0014). `/api/v1` sigue siendo la API interna de las aplicaciones de VIRTEX, cuyas rutas tienen nombres pensados para sus pantallas: los productos están en `/api/v1/inventory` y los almacenes en `/api/v1/wms/warehouses`. Por eso la API pública es un contrato propio, con controladores propios que llaman a los mismos servicios de negocio, como pide la sección 3. Y en VIRTEX la organización es el suscriptor y la empresa es la entidad legal (ADR-0005): `GET /v1/organization` devuelve el suscriptor dueño de la instalación y `GET /v1/companies`, las empresas que la instalación tiene concedidas. Ver [cambio 4](02-cambios-y-justificacion.md).

No permitiría modificar configuraciones críticas de la empresa mediante una integración ordinaria. Esas operaciones necesitarían permisos y políticas especiales.

### 2.2. API de productos y catálogo

Fundamental para conectar tiendas online, marketplaces y aplicaciones.

Debe incluir:

* Crear productos.

* Consultar productos.

* Actualizar productos.

* Desactivar productos.

* Categorías y subcategorías.

* Marcas.

* Variantes.

* SKU.

* Códigos de barras.

* Imágenes.

* Unidades de medida.

* Costos.

* Precios de venta.

* Listas de precios.

* Impuestos.

* Productos compuestos o kits.

* Atributos personalizados.

Ejemplo:

```http
GET    /v1/products
GET    /v1/products/{id}
POST   /v1/products
PATCH  /v1/products/{id}
DELETE /v1/products/{id}
```

> ✎ **Corrección C4 — dirección pública.** Decía `/api/v1/products`. La razón está en 2.1. Ver [cambio 4](02-cambios-y-justificacion.md).

Recomiendo que eliminar un producto normalmente sea una desactivación lógica, no una eliminación física.

### 2.3. API de inventario

Uno de los dominios más importantes de un ERP.

Debe permitir:

* Consultar existencias.

* Consultar disponibilidad comercial.

* Consultar existencias por sucursal.

* Consultar existencias por almacén.

* Consultar movimientos.

* Registrar ajustes autorizados.

* Transferir inventario.

* Consultar reservas.

* Consultar productos agotados.

* Consultar productos con inventario bajo.

* Consultar lotes y vencimientos cuando el módulo correspondiente esté disponible.

Ejemplos:

```http
GET /v1/inventory/stock
GET /v1/inventory/availability
GET /v1/inventory/movements
POST /v1/inventory/adjustments
POST /v1/inventory/transfers
```

> ✎ **Corrección C4 — dirección pública.** Decía `/api/v1/inventory/...`. La razón está en 2.1. Ver [cambio 4](02-cambios-y-justificacion.md).

Regla fundamental: nunca permitir que una integración modifique directamente la cantidad de inventario sin generar el movimiento correspondiente.

Cada modificación debe quedar registrada con:

* Empresa.

* Sucursal.

* Almacén.

* Producto.

* Cantidad anterior.

* Cantidad modificada.

* Cantidad resultante.

* Motivo.

* Usuario o integración responsable.

* Fecha.

* Referencia de la operación.

Además, recomiendo un libro de movimientos de inventario inmutable, con correcciones mediante movimientos compensatorios.

> ➕ **Adición A4 — el libro de inventario que ya existe.** Ese libro ya existe: `stock_movements` es un kárdex por tipo (apertura, recepción y devolución de compra, despacho y devolución de venta, ajuste, revaluación, traslados y producción) que guarda la cantidad con signo, el costo, el documento de origen y, cuando corrige, el documento al que revierte. La aplicación nunca lo modifica, pero la base de datos todavía no lo impide: el libro mayor, la auditoría y los documentos emitidos ya tienen disparadores que rechazan cambios (migraciones `LedgerImmutabilityHardening`, `AuditLogAppendOnly` e `IssuedInvoiceSnapshotImmutable`) y `stock_movements` no; hay que añadírselo. La cantidad anterior y la resultante salen del propio libro (la suma de los movimientos anteriores), y el usuario o la integración responsable queda en la auditoría con su tipo de actor (7.4). La API escribe inventario solo a través de los servicios que crean esos movimientos. Ver [adición 4](02-cambios-y-justificacion.md).

### 2.4. API de ventas

Debe ser una de las API más completas.

Operaciones:

* Crear cotizaciones.

* Consultar cotizaciones.

* Convertir cotizaciones en pedidos.

* Crear pedidos.

* Consultar pedidos.

* Actualizar pedidos según su estado.

* Registrar ventas.

* Consultar ventas.

* Consultar detalles de ventas.

* Registrar devoluciones.

* Consultar historial comercial.

* Consultar estados de pago.

* Consultar documentos relacionados.

Ejemplos:

```http
GET  /v1/quotes
POST /v1/quotes
GET  /v1/invoices
POST /v1/invoices
GET  /v1/invoices/{id}
POST /v1/invoices/{id}/issue
POST /v1/invoices/{id}/credit-note
GET  /v1/orders
POST /v1/orders
```

> ✎ **Corrección C4 — la venta confirmada es la factura.** Decía `GET /api/v1/sales`, `POST /api/v1/sales`, `GET /api/v1/sales/{id}` y `POST /api/v1/sales/{id}/returns`. En VIRTEX la venta confirmada es la factura. Se crea como borrador, sin número fiscal ni asiento; al emitirla (`issue`) recibe su comprobante y se contabiliza; y se corrige o se devuelve con una nota de crédito, que devuelve la mercancía al inventario cuando corresponde. La venta de caja es otro documento, con su turno y su propio ciclo, y se expondrá para consulta cuando se declare su contrato. Las cotizaciones ya existen. Ver [cambio 4](02-cambios-y-justificacion.md).

> ✎ **Corrección C13 — pedidos de venta.** Las líneas de pedidos se mantienen, pero VIRTEX todavía no tiene pedidos de venta: hay oportunidades, cotizaciones y facturas, y ninguna entidad de pedido. Primero se construye el pedido como parte del dominio de ventas, con sus estados y su reserva de existencias, y después se expone, como pide la propia propuesta: «La API deberá exponer únicamente funcionalidades realmente implementadas y habilitadas» (introducción). Ver [cambio 13](02-cambios-y-justificacion.md).

Aquí establecería una diferencia entre pedido y venta.

Un pedido puede estar pendiente de confirmación, preparación o pago. Una venta representa una operación comercial confirmada según las reglas del ERP.

La API debe respetar los estados y transiciones permitidos.

### 2.5. API de clientes y proveedores

Clientes:

* Crear clientes.

* Consultar clientes.

* Actualizar información.

* Consultar historial de compras.

* Consultar balances.

* Consultar cuentas por cobrar.

* Consultar direcciones.

* Consultar contactos.

Proveedores:

* Crear proveedores.

* Consultar proveedores.

* Actualizar proveedores.

* Consultar compras.

* Consultar balances.

* Consultar cuentas por pagar.

Ejemplos:

```http
GET  /v1/customers
POST /v1/customers
GET  /v1/customers/{id}
GET  /v1/customers/{id}/transactions

GET  /v1/suppliers
POST /v1/suppliers
```

> ✎ **Corrección C4 — dirección pública.** Decía `/api/v1/customers` y `/api/v1/suppliers`. La razón está en 2.1. Ver [cambio 4](02-cambios-y-justificacion.md).

### 2.6. API de compras

Debe contemplar:

* Órdenes de compra.

* Recepciones de mercancía.

* Facturas de proveedores.

* Costos.

* Estados de compra.

* Devoluciones.

* Historial de abastecimiento.

No se debe confundir la creación de una orden de compra con la recepción física de mercancía. Son procesos diferentes y deben tener endpoints y permisos independientes.

### 2.7. API financiera y contable

Este dominio necesita un control de seguridad superior.

Finanzas:

* Cuentas por cobrar.

* Cuentas por pagar.

* Cobros.

* Pagos.

* Ingresos.

* Egresos.

* Movimientos de tesorería.

* Saldos.

* Estados de cuentas.

Contabilidad:

* Plan de cuentas.

* Asientos contables.

* Períodos.

* Diarios.

* Libros.

* Balances.

* Reportes financieros.

Mi recomendación es separar los permisos de consulta, creación, aprobación, contabilización y reversión.

Por ejemplo, una integración de e-commerce podría registrar una venta, pero no debería tener automáticamente permiso para modificar asientos contables.

### 2.8. API fiscal y e-CF

Para VIRTEX, este dominio merece una arquitectura independiente.

Debe contemplar:

* Consulta de documentos fiscales.

* Consulta de estados.

* Emisión del comprobante fiscal de un documento de VIRTEX ya validado (`POST /v1/invoices/{id}/issue`), cuando esté habilitada; nunca a partir de datos sueltos que lleguen de fuera.

* Transmisión y recepción cuando esté autorizada.

* Consulta de respuestas.

* Consulta de comprobantes.

* Integración con procesos fiscales.

* Historial y trazabilidad.

> ✎ **Corrección C9 — el comprobante sale de un documento de VIRTEX.** Decía: «Generación de documentos fiscales cuando esté habilitada.» En VIRTEX el comprobante fiscal electrónico solo sale de un documento propio ya validado (factura, nota de crédito o nota de débito): el documento emitido es una copia inmutable, y el e-CF y la venta no pueden diferir ni en un centavo (ADR-0010 y ADR-0030). Emitir comprobantes con datos que llegan de fuera, sin un documento de VIRTEX detrás, haría de VIRTEX un emisor por cuenta de terceros, que ante la DGII es otro papel (proveedor de servicios de facturación electrónica) con su propio trámite: lo decide el responsable del producto y queda a verificar con contador o abogado local. Fuera de producción solo se usa el ambiente de pruebas de la DGII (TesteCF). Ver [cambio 9](02-cambios-y-justificacion.md).

La arquitectura debe soportar adaptadores fiscales por jurisdicción.

Para República Dominicana, el adaptador debe ajustarse a los formatos y procedimientos de la DGII.

Importante: la existencia de estos endpoints no significa que VIRTEX esté autorizado para emitir e-CF en producción. Deben respetarse las certificaciones y autorizaciones correspondientes, tal como señala tu documento institucional.

### 2.9. API de reportes y analítica

Debe permitir consultar información sin exponer innecesariamente las bases transaccionales.

Ejemplos:

* Ventas por período.

* Ventas por sucursal.

* Ventas por producto.

* Productos más vendidos.

* Existencias.

* Rotación de inventario.

* Cuentas por cobrar.

* Cuentas por pagar.

* Resúmenes financieros.

* Indicadores comerciales.

Para informes complejos recomiendo endpoints de generación asíncrona:

```http
POST /v1/reports
GET  /v1/reports/{id}
GET  /v1/reports/{id}/download
```

> ✎ **Corrección C4 — dirección pública.** Decía `/api/v1/reports`. La razón está en 2.1. Ver [cambio 4](02-cambios-y-justificacion.md).

Así se evita mantener conexiones HTTP abiertas durante procesos largos.

### 3\. Arquitectura técnica recomendada

Aquí es donde más cuidado pondría. Una API puede funcionar perfectamente con pocos clientes y convertirse en un problema cuando cientos de empresas, aplicaciones y miles de integraciones comiencen a utilizarla.

No diseñaría VIRTEX API como un conjunto de controladores conectados directamente al ERP. Diseñaría una capa de plataforma independiente.

### 3.1. Arquitectura por capas

Capa 1. Exposición

Public Edge

Borde de AWS: CloudFront y AWS WAF (TLS, reglas WAF, protección DDoS, límites de tamaño y de frecuencia gruesos y enrutamiento a la celda de la empresa), y los balanceadores de cada celda.

> ✎ **Corrección C1 — el gateway, repartido entre el borde y el módulo.** Decía: «API Gateway, WAF, protección DDoS, CDN cuando corresponda y balanceadores.» Se mantienen todas las funciones del gateway (3.3), sin un producto de API management aparte. El borde de AWS hace lo que no necesita saber quién llama, y el módulo de la API pública, dentro del monolito, hace lo que sí: autenticar, autorizar con la función única de ADR-0007, resolver la empresa de la petición, aplicar cuotas por instalación y plan, idempotencia, errores y auditoría. Por qué: AWS advierte que las claves y los planes de uso de su API Gateway no deben usarse para autenticar ni autorizar y que sus límites son aproximados; Apigee es de Google Cloud y Kong añade un componente con estado propio, contra la portabilidad razonable de ADR-0020; y un salto más suma latencia y un segundo sitio donde la autorización puede apartarse de la del producto. Si algún día hace falta un producto de gateway, entra con su propio ADR. Ver [cambio 1](02-cambios-y-justificacion.md).

Capa 2. Identidad y seguridad OAuth 2.0, OpenID Connect, scopes, políticas de autorización, gestión de credenciales y auditoría.

Capa 3. API Services REST API, endpoints, validación de solicitudes, serialización, paginación y compatibilidad de versiones.

Capa 4. Business Services Servicios de ventas, inventario, productos, finanzas, compras, etc. Aquí viven las reglas de negocio.

Capa 5. Integration Infrastructure Mensajería, colas, eventos, webhooks, tareas programadas y procesos asíncronos.

Capa 6. Data Infrastructure Bases de datos transaccionales, caché, almacenamiento de archivos, réplicas de lectura y analítica.

### ¿Monolito modular o microservicios?

Mi recomendación es una arquitectura evolutiva:

* Si el ERP ya es un monolito, conservar sus servicios de negocio y construir una capa API modular independiente.

* Si los dominios ya están separados, reutilizar esos servicios mediante contratos internos.

* Extraer servicios independientes cuando exista una necesidad real de escalabilidad, aislamiento, disponibilidad o despliegue autónomo.

No introduciría microservicios indiscriminadamente. La complejidad operativa de los microservicios es considerable.

Lo que sí exigiría desde el principio es separación de dominios, contratos estables y ausencia de dependencias directas entre la API pública y el esquema físico de la base de datos.

### 3.2. Tecnologías

No es necesario cambiar todo el stack tecnológico del ERP para construir la API. Sin conocer el stack actual, esta sería mi selección de referencia:

| Componente      | Recomendación                             |
| --------------- | ----------------------------------------- |
| API             | REST sobre HTTPS                          |
| Contrato        | OpenAPI 3.1; 3.2 cuando las herramientas la soporten |
| Autenticación   | OAuth 2.0 / OIDC con Keycloak (ADR-0021)  |
| Autorización    | RBAC + ABAC                               |
| Eventos         | CloudEvents                               |
| Webhooks        | HTTP firmado                              |
| Mensajería      | RabbitMQ (Amazon MQ) detrás del puerto `MessageBus` (ADR-0022); Kafka solo con un ADR nuevo |
| Caché           | Redis                                     |
| Base de datos   | PostgreSQL (ADR-0004)                     |
| API Gateway     | Borde de AWS (CloudFront y AWS WAF) y módulo de la API pública |
| Contenedores    | Docker                                    |
| Orquestación    | Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR (ADR-0011) |
| Observabilidad  | OpenTelemetry                             |
| Logs            | Plataforma centralizada de logs           |
| Métricas        | Prometheus / Grafana                      |
| CI/CD           | Pipelines automatizados                   |
| Infraestructura | Terraform (ADR-0011 y ADR-0020)           |

La selección definitiva debe considerar la infraestructura actual, las competencias del equipo y el costo total de operación.

> ✎ **Correcciones C2, C1 y C6 — tecnologías ya decididas.** La tabla decía «OAuth 2.0 / OIDC», «RabbitMQ o Kafka», «PostgreSQL o tecnología actual del ERP», «Kong, Apigee o AWS API Gateway», «Kubernetes cuando la escala lo justifique», «Terraform u OpenTofu» y «OpenAPI 3.x». El stack de VIRTEX ya está decidido y la tabla queda con esas decisiones: NestJS y Angular (ADR-0002), monolito modular (ADR-0003), PostgreSQL (ADR-0004), Keycloak (ADR-0021), RabbitMQ detrás de `MessageBus` (ADR-0022), AWS con Terraform y celdas (ADR-0011 y ADR-0020) y OpenTelemetry (ADR-0016). Cambiar una pieza exige un ADR que reemplace al anterior, y ni el costo ni el tiempo justifican una solución inferior (ADR-0026). El gateway se explica en 3.1 y 3.3, y el contrato en 8.2. Ver [cambio 2](02-cambios-y-justificacion.md), [cambio 1](02-cambios-y-justificacion.md), [cambio 6](02-cambios-y-justificacion.md).

### 3.3. API Gateway

Es una pieza obligatoria de la propuesta.

Todas las solicitudes externas deberían pasar por el gateway.

Responsabilidades:

* Validar credenciales.

* Aplicar políticas de acceso.

* Controlar límites de consumo.

* Bloquear solicitudes maliciosas.

* Aplicar límites de tamaño.

* Controlar tiempos de espera.

* Dirigir solicitudes a los servicios correspondientes.

* Generar métricas.

* Registrar información de trazabilidad.

* Gestionar políticas por cliente y aplicación.

No confiaría en que los clientes externos respeten límites voluntarios.

| Responsabilidad del gateway | Dónde vive en VIRTEX |
| --- | --- |
| Validar credenciales | Módulo de la API pública: tokens de Keycloak y claves de API guardadas con hash |
| Aplicar políticas de acceso | Módulo: la función única de autorización (ADR-0007) con los alcances de la instalación |
| Controlar límites de consumo | Borde: límites gruesos por IP y por cliente (reglas por frecuencia de AWS WAF). Módulo: cuotas exactas por instalación, empresa y plan |
| Bloquear solicitudes maliciosas | Borde: AWS WAF y AWS Shield |
| Aplicar límites de tamaño | Borde (WAF) y el proceso (límite del cuerpo de Fastify) |
| Controlar tiempos de espera | Borde y proceso, por ruta, con el grupo de conexiones propio de la API pública (10.4) |
| Dirigir solicitudes a los servicios correspondientes | Borde: a la celda de la empresa, con un mapa empresa → celda en caché; la celda vuelve a validar (10.4) |
| Generar métricas | OpenTelemetry en el proceso (ADR-0016) y métricas del borde |
| Registrar información de trazabilidad | OpenTelemetry con contexto W3C, desde el borde hasta el asiento y el webhook |
| Gestionar políticas por cliente y aplicación | Módulo: la instalación, sus alcances y su plan (4.5) |

> ✎ **Corrección C1 — dónde vive cada responsabilidad.** La lista de arriba no cambia; la tabla dice dónde se cumple cada punto. Lo que depende de quién llama se decide en un solo sitio, el módulo, con las mismas reglas que el resto del producto. Ver [cambio 1](02-cambios-y-justificacion.md).

### 3.4. Multi-tenant: aislamiento entre empresas

Este es uno de los aspectos más críticos para VIRTEX.

La plataforma es multiempresa y SaaS, por lo que la API debe respetar exactamente ese modelo.

> ✎ **Corrección C3 — tenant y empresa.** En VIRTEX las palabras tienen un significado fijo (ADR-0005 y glosario): la organización es el suscriptor; el tenant es dónde viven sus datos y su cómputo (celda, región y nivel de aislamiento); y la empresa es la entidad legal. La frontera de aislamiento de los datos de negocio es la empresa: la seguridad por fila de PostgreSQL compara la columna `organization_id`, que guarda la empresa, con la empresa de la petición en las 190 tablas protegidas (doc 02 de arquitectura). En esta sección, donde dice tenant debe leerse empresa. Ver [cambio 3](02-cambios-y-justificacion.md).

Imagina:

* Empresa A conecta su tienda online.

* Empresa B conecta su aplicación móvil.

* Empresa C conecta su sistema contable.

Ninguna integración de la empresa A debe poder consultar información de B o C, incluso si intenta manipular identificadores en las solicitudes.

Propondría:

Aislamiento obligatorio:

* Cada token tiene un contexto empresarial autorizado.

* Cada aplicación pertenece a una organización.

* Las sucursales y almacenes se limitan según permisos.

* El backend obtiene la empresa del contexto autenticado. La petición la nombra con la cabecera `X-Virtex-Organization`, obligatoria en las rutas de una empresa, y el servidor solo la acepta si está entre las empresas concedidas a la instalación y, cuando la aplicación actúa en nombre de un usuario, también entre las de ese usuario. Una empresa ajena o inexistente se contesta igual, sin revelar si existe.

* Las consultas aplican filtros de tenant.

* La base de datos aplica siempre políticas de seguridad por fila: ya están en las 190 tablas protegidas y se prueban con el rol restringido de la aplicación.

* Los procesos en segundo plano conservan y validan el contexto empresarial.

* Los cachés utilizan claves que incluyen el tenant.

* Los archivos también tienen aislamiento.

* Las pruebas automatizadas verifican que no exista acceso cruzado.

Mi recomendación adicional: mantener una capa centralizada de resolución de contexto empresarial y no permitir que cada módulo implemente su propio mecanismo de aislamiento.

> ✎ **Corrección C3 — la empresa de cada petición.** Decía: «El backend obtiene el tenant del contexto autenticado, nunca de un valor arbitrario enviado por el usuario» y «La base de datos incorpora políticas de seguridad por fila cuando resulte compatible». Una instalación puede tener concedidas varias empresas, así que la petición tiene que decir con cuál trabaja; lo importante es que el servidor no le crea sin comprobar. La capa centralizada que recomienda este párrafo ya existe: `ActiveCompanyResolver` (`shared/tenancy/active-company.ts`) decide la empresa de cada petición, valida la forma del valor antes de buscarlo y contesta igual a una empresa ajena que a una inexistente, y `runInTenantContext` la fija en la conexión para la seguridad por fila. La API pública la extiende a las instalaciones en vez de copiarla porque, como dice el propio código, «dos copias de la regla serían dos sitios donde olvidar una mitad». Y la seguridad por fila no es opcional en VIRTEX: es la última barrera cuando una consulta olvida su filtro. Ver [cambio 3](02-cambios-y-justificacion.md).

### 4\. Sistema de autenticación y autorización

No utilizaría una API key simple como único mecanismo de autenticación para una plataforma empresarial.

Diseñaría un sistema de identidad y permisos.

### 4.1. OAuth 2.0 y OpenID Connect

Los flujos recomendados serían:

| Caso de uso                                              | Mecanismo                      |
| -------------------------------------------------------- | ------------------------------ |
| Integración servidor a servidor                          | Client Credentials             |
| Aplicación de terceros que actúa en nombre de un usuario | Authorization Code + PKCE      |
| Aplicaciones móviles                                     | Authorization Code + PKCE      |
| Aplicaciones internas                                    | Identidad de servicio          |
| Acceso de corta duración                                 | Tokens con expiración reducida |

No utilizaría el flujo Resource Owner Password Credentials ni credenciales permanentes incrustadas en aplicaciones de escritorio o móviles.

Las credenciales de aplicaciones deben poder revocarse y rotarse.

Cada credencial se protege según el riesgo de lo que abre:

* Entre servidores, el cliente se autentica con una clave privada propia (`private_key_jwt`, RFC 7523) en lugar de un secreto compartido; el secreto compartido queda solo para clientes de riesgo bajo.

* Los tokens de acceso duran pocos minutos y van dirigidos a `api.virtex.com` (indicador de recurso, RFC 8707): un token emitido para otro servicio no sirve aquí.

* Los alcances de riesgo alto (pagos, contabilidad y fiscal) exigen tokens atados a una clave del cliente, con DPoP (RFC 9449) o mTLS, y el perfil FAPI 2.0, que Keycloak 26.4 ya trae en sus políticas de cliente.

* Las claves de API quedan para riesgo bajo y medio. Llevan el prefijo `vtx_live_` o `vtx_test_`, que se registra en los escáneres de secretos para detectar una clave publicada por error; se muestran una sola vez, se guardan con hash, caducan, admiten dos activas durante la rotación, registran su último uso y aceptan una lista de IP opcional.

> ➕ **Adición A2 — credenciales según el riesgo.** La propuesta pide OAuth y no depender de claves estáticas (22), pero no dice cómo se protege cada tipo de credencial. El RFC 9700 recomienda atar los tokens al cliente que los presenta (*sender-constrained*), limitarlos a su audiencia y autenticar a los clientes con claves asimétricas; las claves de API siguen el capítulo 10 (prefijo, caducidad, rotación sin corte y último uso). La capacidad de Keycloak con muchos clientes se mide antes de abrir la API. Ver [adición 2](02-cambios-y-justificacion.md).

### 4.2. Scopes y permisos granulares

Cada aplicación debería recibir exclusivamente los permisos que necesita.

Ejemplo:

```text
products:view
products:create
products:edit

inventory:view_stock
inventory:adjust
inventory:transfer

invoices:view
invoices:create
invoices:void

customers:view
customers:create
customers:edit

accounts_receivable:view
accounts_receivable:collect
accounts_payable:pay
treasury:view

accounting:view
journal_entries:view
journal_entries:create

reports:view_sales
reports:view_financial
webhooks:manage
```

> ✎ **Corrección C7 — los alcances son los permisos de VIRTEX.** Decía `products:read`, `products:write`, `sales:create`, `finance:read`, `accounting:entries:create`, `reports:read` y otros, y `sales:create` en el párrafo siguiente. Los alcances de la API son los mismos nombres del catálogo de permisos de VIRTEX (169 en `libs/shared/types/src/lib/permissions`), como ya manda el capítulo 10: un solo vocabulario y una sola función que decide (ADR-0007). Así ningún alcance agrupa en silencio permisos que se añadan después, como haría un `write` o un `finance:read`, y la pantalla de consentimiento los muestra agrupados por área para que se lean fácil, como hace Xero con los alcances granulares que exige a las aplicaciones nuevas desde el 2 de marzo de 2026. `webhooks:manage` es un permiso nuevo del catálogo. Las ventas son `invoices` por lo dicho en 2.4. Ver [cambio 7](02-cambios-y-justificacion.md).

No basta con comprobar si el token tiene acceso a `invoices:create`.

También se debe comprobar:

* A qué empresa pertenece.

* Qué sucursales puede utilizar.

* Qué almacenes puede consultar.

* Qué recursos concretos puede modificar.

* Qué operaciones puede ejecutar.

* Si el módulo está habilitado en el plan contratado.

* Si la suscripción está activa.

Esto combina RBAC (roles) con ABAC (atributos y contexto).

### 4.3. Portal de administración de aplicaciones

Cada cliente debería poder administrar sus propias integraciones.

Funciones:

* Registrar aplicaciones.

* Asignar nombres y descripciones.

* Generar credenciales.

* Configurar permisos.

* Revocar accesos.

* Rotar secretos.

* Consultar consumo.

* Consultar errores.

* Consultar actividad.

* Configurar entornos de prueba.

* Gestionar webhooks.

Cada aplicación debe tener identidad independiente. No recomendaría compartir una misma credencial entre la tienda online, el sistema contable y la aplicación móvil de una empresa.

### 4.4. Tipos de aplicaciones

Crearía tres categorías:

Aplicaciones privadas

Para integraciones propias de un cliente.

Aplicaciones públicas

Para desarrolladores y empresas externas que quieran ofrecer integraciones a clientes VIRTEX.

Aplicaciones de socios certificados

Para partners que desarrollen integraciones comerciales y puedan distribuirlas dentro del ecosistema VIRTEX.

### 4.5. Aplicaciones e instalaciones

Registrar una aplicación y darle acceso a los datos de un cliente son dos pasos distintos, como en las aplicaciones de GitHub, Xero o Shopify:

* El registro se hace una vez. Crea la aplicación con su manifiesto (los datos que lee, las acciones que ejecuta, los eventos que recibe y los alcances que puede pedir), sus direcciones de retorno exactas y sus credenciales.

* La instalación la hace cada organización cliente. Elige qué empresas concede, y si quiere qué sucursales, y qué alcances acepta, siempre dentro de los del manifiesto. Solo puede aprobarla quien tenga esos permisos: nadie delega un permiso que no tiene (ADR-0007).

* Lo que una llamada puede hacer es la intersección de lo concedido a la instalación, de los permisos del usuario cuando la aplicación actúa en su nombre, de lo contratado (producto y módulos) y de las reglas por atributos.

* Cada instalación tiene su propia identidad de servicio, sin cuentas humanas compartidas (capítulo 05 de arquitectura), sus credenciales y su registro de actividad.

* Revocar una instalación surte efecto desde la petición siguiente. Desinstalarla revoca sus tokens, borra sus suscripciones de webhooks y aplica las obligaciones de datos del contrato (16).

* Los conectores propios de VIRTEX (tiendas en línea y marketplaces) son aplicaciones de primera parte sobre esta misma API pública, sin atajos internos.

> ➕ **Adición A1 — aplicaciones e instalaciones.** La propuesta habla de aplicaciones, pero no separa la aplicación de su instalación en cada cliente. Sin esa separación, una aplicación pública distribuida a muchos clientes tendría una sola credencial para todos o habría que registrarla de nuevo en cada uno, y no habría dónde guardar qué empresas y alcances concedió cada cliente ni cómo revocarlos uno por uno. Que los conectores propios usen la misma API demuestra que la API pública alcanza para integraciones reales. Ver [adición 1](02-cambios-y-justificacion.md).

### 5\. Webhooks y eventos: una característica indispensable

Una API moderna no debe obligar a una aplicación externa a consultar constantemente si ocurrió algo.

Ejemplo:

Una tienda online necesita conocer inmediatamente cuando cambia el inventario en VIRTEX.

En lugar de consultar el inventario cada cinco segundos, VIRTEX envía un evento.

VIRTEX ERP

Se confirma una venta

Evento: inventory.stock_changed

Event Bus

Publicación y distribución del evento

Webhook

E-commerce

Webhook

Marketplace

### 5.1. Eventos que debería ofrecer VIRTEX

| Dominio    | Eventos                                        |
| ---------- | ---------------------------------------------- |
| Productos  | product.created, product.updated               |
| Inventario | inventory.stock_changed, inventory.transferred |
| Ventas     | sale.created, sale.updated, sale.cancelled     |
| Pedidos    | order.created, order.status_changed            |
| Clientes   | customer.created, customer.updated             |
| Compras    | purchase.created, purchase.received            |
| Finanzas   | payment.received, invoice.paid                 |
| Fiscal     | fiscal.document.status_changed                 |

Los eventos son ejemplos de nomenclatura; cada uno debe corresponder a un hecho real del negocio.

> ➕ **Adición A5 — eventos finos y el catálogo real.** VIRTEX ya declara 19 eventos de negocio en tres archivos de `contracts/business-events/`. En `business-events.contract.ts`: `invoice.created`, `invoice.issued`, `invoice.credit-note-created`, `quote.created`, `quote.accepted`, `quote.rejected`, `customer.created`, `customer-payment.received`, `purchase-order.created`, `goods-receipt.created`, `vendor.bill.posted`, `vendor.bill.voided`, `journal-entry.posted`, `approval.requested` y `approval.decided`; en `payroll-run.events.ts`: `payroll.run.calculated`, `payroll.run.approved` y `payroll.run.paid`; y en `budget.events.ts`: `budget.exceeded`. El catálogo público parte de ellos y se declara evento por evento, con su esquema, su versión y el alcance que hace falta para recibirlo; un evento nuevo nace en el módulo que produce el hecho, no en la API. Los eventos son finos por defecto: llevan el tipo, el identificador y la empresa, y la aplicación pide el estado actual por la API con sus alcances, como hace Stripe con sus eventos finos. Así un webhook nunca entrega datos personales a quien ya no tiene permiso para leerlos (Ley 172-13, a verificar con abogado local) y un evento que llega tarde o fuera de orden nunca impone un estado viejo. Ver [adición 5](02-cambios-y-justificacion.md).

### 5.2. Características técnicas de los webhooks

Implementaría:

* Firma criptográfica HMAC-SHA256.

* Identificador único de evento.

* Timestamp de envío.

* Protección contra replay.

* Reintentos automáticos.

* Backoff exponencial con jitter.

* Dead Letter Queue.

* Registro de entregas.

* Reenvío manual.

* Endpoint de prueba.

* Historial de errores.

* Configuración de eventos por aplicación.

* Idempotencia en el procesamiento.

Un aspecto importante: no se debe prometer entrega exactamente una vez. En sistemas distribuidos, la estrategia práctica es entrega al menos una vez y procesamiento idempotente.

Ejemplo de cabeceras:

```http
webhook-id: msg_2Lw9Kq1pXyZ
webhook-timestamp: 1797768000
webhook-signature: v1,<HMAC-SHA256 de id.timestamp.cuerpo, en base64>
content-type: application/cloudevents+json
```

```json
{
  "specversion": "1.0",
  "id": "msg_2Lw9Kq1pXyZ",
  "source": "https://api.virtex.com/v1/companies/2b6f0c1e-4a7d-4c55-9e1a-7c0d5f3e9b21",
  "type": "inventory.stock_changed",
  "time": "2026-12-20T12:00:00Z",
  "datacontenttype": "application/json",
  "data": {
    "product_id": "3f2b9c6e-1a4d-4e8b-9f7a-2c5d8e1b0a63",
    "warehouse_id": "9a7e4d21-5c3b-4f8e-a1d6-0b2c7e5f4a19"
  }
}
```

> ✎ **Corrección C8 — cabeceras de Standard Webhooks y cuerpo CloudEvents.** Decía las cabeceras `X-Virtex-Event`, `X-Virtex-Event-Id`, `X-Virtex-Timestamp` y `X-Virtex-Signature: sha256=...`. Se usan las de la especificación abierta Standard Webhooks (`webhook-id`, `webhook-timestamp` y `webhook-signature`), que cumplen lo que exige el capítulo 10 (HMAC-SHA256 del cuerpo con marca de tiempo, identificador único y ventana contra la repetición) y ya tienen bibliotecas de verificación en muchos lenguajes, así que el integrador no escribe su propio verificador. La firma cubre `id.timestamp.cuerpo`; el secreto empieza por `whsec_`; durante la rotación van dos firmas separadas por un espacio; y la firma asimétrica de la especificación, `v2a` (Ed25519 sobre el SHA-256 de `id_del_destino.id.timestamp.cuerpo`, con un par de claves por entorno guardado en un KMS), queda como opción para quien no quiera compartir un secreto. La variante anterior, `v1a`, quedó obsoleta en la especificación ([copia](evidencias/estandares/standard-webhooks/standard-webhooks.md)). El cuerpo es un evento CloudEvents 1.0 en JSON, como pide la tabla de 3.2, y fino (5.1). El RFC 6648 desaconseja además el prefijo `X-` en cabeceras nuevas. Ver [cambio 8](02-cambios-y-justificacion.md).

Y el consumidor debe verificar la firma antes de procesar el contenido.

### 5.3. Gestión de webhooks desde el portal

Cada integración podrá:

* Crear endpoints.

* Seleccionar eventos.

* Pausar suscripciones.

* Reactivar suscripciones.

* Ver entregas exitosas.

* Inspeccionar respuestas HTTP.

* Reintentar entregas.

* Cambiar secretos.

* Probar endpoints.

Cada destino de webhook se protege así:

* Al registrarlo, VIRTEX comprueba que el destino quiere recibirlo: le envía un evento de verificación firmado y solo lo activa si contesta bien.

* Solo HTTPS, sin seguir redirecciones, y con la dirección comprobada al registrarlo y en cada entrega: nunca rangos privados, de enlace local (como 169.254.169.254, el de los metadatos de la nube) ni de la propia red de VIRTEX, para que nadie use los webhooks para alcanzar servicios internos.

* Las entregas salen por un proxy de salida propio, con tiempos de espera cortos, y de la respuesta del destino solo se guarda el código y un extracto corto.

* Los reintentos siguen el capítulo 10: exponenciales y hasta 72 horas. Después la suscripción se desactiva y se avisa al administrador de la organización, que puede reactivarla y reenviar lo pendiente.

> ➕ **Adición A6 — destinos seguros.** La propuesta lista lo que el integrador puede hacer, pero no cómo se protege VIRTEX de un destino malicioso. Un webhook es una petición que VIRTEX hace hacia una dirección que escribe un tercero: sin estas reglas sirve para atacar servicios internos (SSRF, API7:2023 del OWASP API Security Top 10) o para que VIRTEX guarde lo que conteste el destino. La verificación inicial sigue lo que ya hacen Xero y Business Central. Ver [adición 6](02-cambios-y-justificacion.md).

### 6\. Diseño de endpoints y contratos

Establecería convenciones obligatorias para toda la API.

### 6.1. Versionado

Utilizaría versionado en URL:

```http
https://api.virtex.com/v1/products
https://api.virtex.com/v1/invoices
```

> ✎ **Corrección C4 — dirección pública.** Decía `https://api.virtex.com/v1/sales`. La venta confirmada es la factura (2.4). Ver [cambio 4](02-cambios-y-justificacion.md).

Cuando exista una ruptura de compatibilidad:

```http
https://api.virtex.com/v2/products
```

Reglas:

* Las versiones publicadas son inmutables en su contrato.

* Cambios compatibles se incorporan dentro de la versión existente.

* Cambios incompatibles requieren una nueva versión mayor.

* Las versiones antiguas tienen fechas de retirada.

* Debe existir un período de convivencia.

* El cliente recibe avisos anticipados de migración.

No crearía una versión nueva por cada pequeño cambio.

### 6.2. Formato de respuestas

Utilizaría JSON y nombres de campos consistentes. Los instantes van en RFC 3339 y en UTC (`2026-12-20T13:00:00Z`). Las fechas de negocio y fiscales van como fecha sola (`2026-12-20`), en la zona de la jurisdicción de la empresa. Los importes y las cantidades van como texto decimal exacto, con su moneda en ISO 4217.

Ejemplo:

```json
{
  "data": {
    "id": "3f2b9c6e-1a4d-4e8b-9f7a-2c5d8e1b0a63",
    "sku": "PROD-001",
    "name": "Producto de ejemplo",
    "price": "1500.00",
    "currency": "DOP",
    "active": true
  },
  "meta": {
    "request_id": "req_123456"
  }
}
```

> ✎ **Corrección C5 — importes, identificadores y fechas.** Decía «fechas ISO 8601 en UTC», `"id": "prd_01JXYZ"` y `"price": 1500.00`. Un importe como número JSON se lee como coma flotante en JavaScript y en muchos lenguajes, donde 0.1 + 0.2 no da 0.3; como texto decimal conserva exactamente el valor que VIRTEX redondeó con su regla única (`common/money`, ADR-0030). Los identificadores son los UUID que VIRTEX ya usa, sin traducirlos: un segundo identificador obligaría a mantener un mapa en cada llamada y en cada evento. Y una fecha fiscal no es un instante: República Dominicana está en UTC−4, así que una factura del 31 de diciembre a las 9 de la noche, pasada a UTC, cae el 1 de enero y en otro período fiscal; por eso VIRTEX ya guarda la fecha de emisión como fecha sola (`issueDate`). Ver [cambio 5](02-cambios-y-justificacion.md).

### 6.3. Errores estandarizados

Adoptaría RFC 9457 (Problem Details for HTTP APIs).

Ejemplo:

```json
{
  "type": "https://developers.virtex.com/problems/validation-error",
  "title": "Validation error",
  "status": 422,
  "detail": "The product price is invalid.",
  "instance": "/v1/products",
  "code": "INVALID_PRODUCT_PRICE",
  "message_key": "products.invalid_price",
  "request_id": "req_123456",
  "errors": [
    {
      "field": "price",
      "message": "Price must be greater than zero."
    }
  ]
}
```

> ✎ **Corrección C5 — el tipo del error y su clave.** Decía `"type": "https://api.virtex.com/problems/validation-error"`. El `type` apunta a la página que explica el error en el portal de desarrolladores, que es donde vive la documentación (capítulos 08 y 10); `api.virtex.com` solo sirve la API. Se añadió `message_key`, la clave localizable que VIRTEX ya devuelve en cada error (`messageKey` en `i18n/i18n-exception.filter.ts`), como pide el capítulo 10: el `code` es estable para los programas y la clave permite mostrar el mensaje en el idioma de quien lo lee. Ver [cambio 5](02-cambios-y-justificacion.md).

La API debe diferenciar correctamente:

| HTTP | Significado                          |
| ---- | ------------------------------------ |
| 200  | Operación exitosa                    |
| 201  | Recurso creado                       |
| 202  | Operación aceptada y pendiente       |
| 204  | Operación exitosa sin contenido      |
| 400  | Solicitud incorrecta                 |
| 401  | No autenticado                       |
| 403  | Sin autorización                     |
| 404  | Recurso no encontrado                |
| 409  | Conflicto                            |
| 412  | El recurso cambió desde que se leyó (`If-Match`) |
| 422  | Error de validación                  |
| 428  | Falta `If-Match` donde es obligatorio |
| 429  | Límite de solicitudes superado       |
| 500  | Error interno                        |
| 503  | Servicio temporalmente no disponible |

> ➕ **Adición A4 — versiones de cada recurso.** La propuesta pide control de concurrencia (7.2) pero no dice cómo. Cada recurso modificable devuelve un `ETag` con su versión; una modificación envía `If-Match` con esa versión y recibe 412 si alguien cambió el recurso entretanto, o 428 si no la envió donde es obligatoria. Así dos integraciones no se pisan en silencio. Las existencias no se protegen así sino con reservas explícitas, y mientras una caja trabaja sin conexión el inventario se pone al día con retraso: el contrato lo dice. Ver [adición 4](02-cambios-y-justificacion.md).

### 6.4. Paginación, filtros y ordenamiento

Todos los endpoints que devuelvan colecciones deben tener mecanismos de paginación.

Para grandes volúmenes recomiendo cursor-based pagination.

Ejemplo:

```http
GET /v1/products?limit=100&cursor=abc123
```

También:

```http
GET /v1/invoices?status=paid
GET /v1/invoices?created_after=2026-12-01T00:00:00Z
GET /v1/products?sort=-created_at
```

> ✎ **Corrección C4 — dirección pública.** Decía `GET /v1/sales?status=completed`. La venta confirmada es la factura (2.4), y una factura cobrada tiene el estado `paid`. Ver [cambio 4](02-cambios-y-justificacion.md).

Evitaría permitir consultas arbitrarias sobre cualquier columna de la base de datos.

### 6.5. Idempotencia

Esto es absolutamente obligatorio para operaciones críticas.

Imagina que una tienda online registra una venta y se produce un timeout. No sabe si VIRTEX recibió la solicitud y la procesó.

La tienda vuelve a enviar la solicitud.

Sin idempotencia, podría registrar la misma venta dos veces.

Solución:

```http
POST /v1/invoices
Idempotency-Key: 2e8e8d7f-1234-4567
```

> ✎ **Corrección C4 — dirección pública.** Decía `POST /v1/sales`. La venta confirmada es la factura (2.4). Ver [cambio 4](02-cambios-y-justificacion.md).

VIRTEX debe:

* Registrar la clave.

* Asociarla a la empresa, aplicación y operación.

* Guardar el resultado.

* Detectar solicitudes repetidas.

* Devolver el resultado original.

* Rechazar reutilizaciones incompatibles de la misma clave.

Esto también debe contemplar concurrencia y persistencia de la clave.

En VIRTEX:

* La clave vale para una empresa y una instalación: la misma clave enviada por dos aplicaciones distintas son dos operaciones distintas.

* El cuerpo se compara en forma canónica (RFC 8785), para que el orden de los campos o los espacios no cuenten como un cambio.

* Mientras la primera petición está en curso, la repetición recibe 409; si la clave llega con otro cuerpo, 422; y si falta donde es obligatoria, 400, como dice el borrador del IETF sobre la cabecera `Idempotency-Key`.

* Las claves se guardan durante un plazo declarado en el contrato, de al menos 24 horas, y después un barrido las borra.

> ➕ **Adición A4 — idempotencia para terceros.** La tabla `idempotency_records` ya existe y resuelve la carrera con un índice único, pero tiene tres huecos para una API pública: su clave única es (empresa, clave), sin la instalación; contesta 409 tanto en curso como con otro cuerpo; y nadie la limpia, porque el comentario de la entidad menciona un barrido que no existe en el código, así que las filas se acumulan sin límite. Stripe guarda las claves al menos 24 horas. Ver [adición 4](02-cambios-y-justificacion.md).

### 6.6. Operaciones masivas

Una API empresarial necesita operaciones bulk.

Ejemplo:

```http
POST /v1/products/bulk
POST /v1/inventory/adjustments/bulk
POST /v1/customers/bulk
```

Para operaciones grandes:

```http
POST /v1/bulk-jobs
GET  /v1/bulk-jobs/{id}
GET  /v1/bulk-jobs/{id}/results
```

Recomiendo limitar el tamaño de cada lote, validar cada registro y devolver resultados individualizados sin dejar el sistema en un estado ambiguo.

### 7\. Seguridad: nivel empresarial

No trataría la seguridad como una funcionalidad adicional. Debe formar parte del diseño de cada endpoint.

Mi objetivo sería adoptar una estrategia basada en Zero Trust y controles verificables.

Antes de construir cada superficie (la API, el portal, los webhooks y la instalación de aplicaciones):

* Un modelo de amenazas STRIDE, revisado en cada cambio que la afecte.

* La matriz de pruebas del OWASP API Security Top 10 2023 (13) y los requisitos de OWASP ASVS: nivel 2 para todo y nivel 3 para identidad, pagos y administración (ADR-0012).

* Una prueba de penetración independiente antes de abrir la API al público, y después una vez al año (capítulo 05).

* Un programa de divulgación de vulnerabilidades, con `security.txt` (RFC 9116) en los dominios públicos.

> ➕ **Adición A9 — seguridad desde el diseño.** La propuesta pide seguridad en el diseño, pero sin los entregables que la hacen comprobable. ADR-0012 ya exige OWASP ASVS (nivel 2, y nivel 3 en identidad, pagos y administración) y el OWASP API Security Top 10 para la API pública, y el capítulo 05 pide pruebas de penetración independientes antes del lanzamiento y una vez al año. El modelo de amenazas por superficie y el programa de divulgación de vulnerabilidades se agregan aquí, porque la API abre a terceros superficies que hoy no existen. Ver [adición 9](02-cambios-y-justificacion.md).

### 7.1. Protección de infraestructura

* TLS 1.2 como mínimo, preferiblemente TLS 1.3.

* WAF.

* Protección DDoS.

* Firewall y segmentación de red.

* Secret Manager.

* Rotación automática de secretos.

* Cifrado en reposo.

* Backups cifrados.

* Gestión segura de certificados.

* Restricciones de tráfico administrativo.

* Separación de producción, staging y desarrollo.

### 7.2. Protección de la API

* OAuth 2.0.

* Validación estricta de tokens.

* Scopes.

* Autorización por recurso.

* Validación de esquemas.

* Protección contra inyección SQL.

* Protección contra SSRF.

* Prevención de mass assignment.

* Límites de tamaño.

* Rate limiting.

* Control de concurrencia.

* Protección de operaciones sensibles.

* Validación de entradas y salidas.

### 7.3. Seguridad de datos

Clasificaría la información:

| Nivel        | Ejemplo                        | Control              |
| ------------ | ------------------------------ | -------------------- |
| Público      | Información comercial pública  | Acceso controlado    |
| Interno      | Catálogos internos             | Autorización         |
| Confidencial | Clientes, ventas, inventario   | Permisos granulares  |
| Crítico      | Nómina, finanzas, credenciales | Controles reforzados |

También implementaría:

* Minimización de datos.

* Enmascaramiento de información sensible.

* Retención de datos definida.

* Auditoría.

* Eliminación segura cuando proceda.

* Control de exportaciones.

* Restricciones sobre información personal.

No devolvería información sensible de clientes, empleados o transacciones a integraciones que no la necesitan.

### 7.4. Auditoría

Toda operación importante debe quedar registrada.

Ejemplo:

```json
{
  "event": "sale.created",
  "organization_id": "org_123",
  "application_id": "app_456",
  "installation_id": "inst_321",
  "actor_type": "integration",
  "actor_id": "client_789",
  "resource_id": "sale_001",
  "timestamp": "2026-12-20T13:00:00Z",
  "request_id": "req_123456",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "result": "success"
}
```

La auditoría no debe depender únicamente de los logs técnicos.

Tendría un registro de auditoría de negocio, protegido contra alteraciones, con políticas de retención y acceso independientes.

> ➕ **Adición A7 — quién actuó y desde dónde.** La auditoría de VIRTEX (`audit_logs`) ya es de solo inserción en la base de datos, pero guarda usuario, empresa, entidad, acción, IP y valores, y no el tipo de actor, la instalación, el cliente OAuth, el usuario en cuyo nombre se actuó, el identificador de la petición ni el de la traza (`audit/entities/audit-log.entity.ts`). Se añaden esas columnas; en el ejemplo, `installation_id` y `trace_id` son nuevos. Los registros técnicos de cada llamada guardan solo metadatos, nunca cuerpos con datos personales. Ver [adición 7](02-cambios-y-justificacion.md).

### 7.5. Seguridad del portal de desarrolladores

También protegería:

* Cuentas de desarrolladores.

* Recuperación de contraseñas.

* MFA.

* Sesiones.

* Credenciales.

* Secretos de aplicaciones.

* Historial de accesos.

* Cambios de permisos.

* Invitaciones de colaboradores.

Los secretos deben mostrarse una sola vez cuando sea posible y nunca aparecer en logs.

### 8\. Developer Portal: el centro del ecosistema

Esta es una de las inversiones más importantes de toda la propuesta.

No basta con publicar documentación técnica. VIRTEX debe tener un portal donde los desarrolladores puedan descubrir, probar, configurar y administrar sus integraciones.

Lo plantearía como un producto independiente, por ejemplo:

`developers.virtex.com`

### 8.1. Secciones del portal

| Sección       | Funcionalidad                   |
| ------------- | ------------------------------- |
| Inicio        | Introducción y novedades        |
| Quickstart    | Primera integración paso a paso |
| Documentación | Guías funcionales y técnicas    |
| API Reference | Endpoints y esquemas            |
| Autenticación | OAuth y permisos                |
| Sandbox       | Entorno de pruebas              |
| Aplicaciones  | Gestión de integraciones        |
| Webhooks      | Eventos y entregas              |
| Analytics     | Consumo y estadísticas          |
| Logs          | Historial de solicitudes        |
| SDKs          | Librerías oficiales             |
| Changelog     | Cambios y actualizaciones       |
| Status        | Disponibilidad de servicios     |
| Soporte       | Tickets y asistencia            |
| Comunidad     | Preguntas y respuestas          |

### 8.2. Documentación interactiva

Los desarrolladores deben poder probar solicitudes directamente desde la documentación.

Por ejemplo:

```http
GET https://api.virtex.com/v1/products
Authorization: Bearer TOKEN
```

El portal debería permitir:

* Seleccionar el entorno.

* Autenticarse.

* Introducir parámetros.

* Ejecutar solicitudes.

* Visualizar respuestas.

* Consultar errores.

* Copiar ejemplos de código.

Generaría automáticamente la documentación a partir de los contratos OpenAPI, evitando que la documentación quede desactualizada respecto al código.

La especificación OpenAPI es la referencia para describir contratos HTTP, generar documentación y producir herramientas de integración. Su versión vigente es la 3.2.1, del 10 de septiembre de 2026 ([copia de la especificación](evidencias/estandares/openapi/3.2.1.md)). VIRTEX publica su contrato en OpenAPI 3.1, como fija el capítulo 10, y pasa a 3.2 cuando sus herramientas la soporten.

> ✎ **Corrección C6 — la versión de OpenAPI.** Decía: «La especificación OpenAPI 3.2.1 es una referencia vigente…», con la cita «OpenAPI Initiative Publications +1» que dejó el buscador. La referencia es correcta: la 3.2.1 es un parche de la 3.2 publicado el 10 de septiembre de 2026, y la 3.2.0 es del 19 de septiembre de 2025, según el historial de revisiones de la propia especificación (apéndice A de la copia). Lo que cambia es la versión en la que VIRTEX publica: la librería con la que genera el contrato (`@nestjs/swagger` 11.4.7) escribe `openapi: '3.0.0'`, así que el contrato se convierte y se valida como 3.1 en la integración continua, como fija el capítulo 10; el paso a 3.2 espera a que el generador, el validador, `oasdiff` y los generadores de SDK la soporten. La cita del buscador se quita. Ver [cambio 6](02-cambios-y-justificacion.md).

### 8.3. Sandbox

Crearía un entorno de pruebas completamente independiente de producción.

VIRTEX Sandbox

Entorno aislado

Características:

* Empresas ficticias.

* Usuarios de prueba.

* Productos de demostración.

* Clientes ficticios.

* Inventario de prueba.

* Ventas simuladas.

* Eventos de prueba.

* Webhooks de demostración.

* Reinicio de datos.

* Credenciales independientes.

Una integración debe poder desarrollarse y probarse sin tocar información real.

Además, el sandbox debería simular condiciones difíciles: timeouts, respuestas 429, errores de validación, eventos duplicados, retrasos y fallos temporales.

En VIRTEX el sandbox es una celda propia, con organizaciones y datos `QA-`, conectada solo al ambiente de pruebas de la DGII (TesteCF) y nunca a producción. Sus credenciales empiezan por `vtx_test_` y no sirven en producción, ni al revés. Los datos se pueden reiniciar, y los fallos se piden con una cabecera que solo existe en el sandbox.

> ➕ **Adición A8 — dónde vive el sandbox.** La propuesta describe el sandbox pero no dónde vive ni qué lo separa de producción. Una celda propia evita que una prueba consuma capacidad o datos de los clientes, y TesteCF evita que un ejercicio emita un comprobante real. Ver [adición 8](02-cambios-y-justificacion.md).

### 8.4. SDK oficiales

No obligaría a cada desarrollador a implementar desde cero la comunicación con VIRTEX.

Crearía SDK oficiales para:

* JavaScript / TypeScript.

* Python.

* PHP.

* Java.

* C# / .NET.

* Go.

Y ejemplos de integración para:

* Node.js.

* Laravel.

* Django.

* Spring Boot.

* ASP.NET Core.

Los SDK deberían incorporar:

* Autenticación.

* Renovación de tokens cuando aplique.

* Manejo de errores.

* Paginación.

* Reintentos seguros.

* Idempotencia.

* Webhooks.

* Tipos y modelos.

* Trazabilidad.

No mantendría seis implementaciones completamente independientes a mano. Generaría los clientes a partir de los contratos y añadiría capas de conveniencia, pruebas de compatibilidad y publicación automatizada.

El orden es TypeScript primero, porque es el lenguaje de VIRTEX y de sus propios conectores, y después los demás según la demanda que se mida. Se generan con un generador que corre dentro de la integración continua de VIRTEX a partir del contrato publicado, se publican con procedencia verificable (npm provenance), lista de componentes (SBOM) y firma, e incluyen la verificación de firmas de Standard Webhooks.

> ➕ **Adición A8 — orden y cadena de suministro de los SDK.** La propuesta lista seis lenguajes sin orden; el capítulo 10 ya fija TypeScript primero. Generar dentro de la propia integración continua evita depender de un servicio externo para publicar el cliente oficial, y la procedencia y la firma protegen a quien lo instala. Ver [adición 8](02-cambios-y-justificacion.md).

### 9\. Gestión de consumo y monetización

Esta es una oportunidad comercial importante para VIRTEX.

La API puede ser una característica incluida en ciertos planes y también un servicio adicional.

Tu documento contempla suscripciones, licenciamiento de módulos, servicios adicionales e integraciones, por lo que encaja directamente con el modelo comercial de VIRTEX.

### 9.1. Sistema de cuotas

Implementaría límites configurables por:

* Organización.

* Aplicación.

* Endpoint.

* Tipo de operación.

* Ventana de tiempo.

* Plan contratado.

* Consumo mensual.

* Operaciones concurrentes.

Ejemplo ilustrativo de políticas iniciales:

| Política           | Plan estándar | Plan empresarial |
| ------------------ | ------------- | ---------------- |
| Solicitudes/minuto | 120           | 600              |
| Solicitudes/día    | 50,000        | 300,000          |
| Máximo por página  | 100           | 250              |
| Webhooks           | 10            | 100              |
| Aplicaciones       | 5             | 25               |
| Operaciones bulk   | Limitadas     | Ampliadas        |

Estos valores no deben considerarse límites definitivos. Hay que establecerlos mediante pruebas de capacidad, costos y necesidades comerciales.

También establecería cuotas diferenciadas para endpoints pesados. Una consulta de producto no consume lo mismo que generar un reporte financiero.

> ✎ **Corrección C1 — dónde se cuentan las cuotas.** Las cuotas se aplican en dos capas (3.3): límites gruesos en el borde, por IP y por cliente, y cuotas exactas en el módulo, por instalación, empresa y plan. Una petición rechazada recibe 429 con `Retry-After`, y las respuestas anuncian el consumo con las cabeceras `RateLimit` del borrador del IETF, como pide el capítulo 10; mientras sea borrador, su forma puede cambiar. Ver [cambio 1](02-cambios-y-justificacion.md).

### 9.2. Planes comerciales

Propongo cuatro niveles:

API Starter

Integraciones básicas

* Acceso a productos y clientes.

* Consultas de inventario.

* Consultas de ventas.

* Credenciales de aplicación.

* Límites estándar.

API Professional

Integraciones avanzadas

* Todas las funciones Starter.

* Escritura de ventas y pedidos.

* Gestión de inventario autorizada.

* Webhooks.

* Operaciones bulk.

* Límites superiores.

API Business

Operaciones empresariales

* Acceso a módulos habilitados.

* Integraciones múltiples.

* Mayor concurrencia.

* Reportes avanzados.

* Auditoría ampliada.

* SLA contractual, cuando haya meses de medición que lo respalden (ADR-0016) y lo apruebe el responsable del producto.

> ✎ **Corrección C10 — SLA contractual.** Decía solo «SLA contractual.» Ningún SLA comercial se ofrece sin la evidencia operativa que lo respalde (ADR-0016), y los planes y sus precios los decide el responsable del producto (ADR-0026). Los objetivos de servicio están en 11.4. Ver [cambio 10](02-cambios-y-justificacion.md).

API Partner / Enterprise

Ecosistema y partners

* Acceso para socios certificados.

* Aplicaciones distribuibles.

* Cuotas personalizadas.

* Entornos dedicados cuando proceda.

* Soporte prioritario.

* Acuerdos de servicio personalizados.

La disponibilidad de los módulos debe estar condicionada simultáneamente por el plan, las licencias, los permisos y el estado operativo del servicio.

### 9.3. Analítica de consumo

El cliente debería conocer:

* Solicitudes realizadas.

* Solicitudes exitosas.

* Solicitudes fallidas.

* Consumo por aplicación.

* Consumo por endpoint.

* Consumo por día.

* Tiempo medio de respuesta.

* Errores 4xx y 5xx.

* Límites alcanzados.

* Webhooks enviados y fallidos.

Y VIRTEX debería tener una consola administrativa global para analizar el consumo de todos los tenants.

### 10\. Rendimiento y escalabilidad

No basta con soportar muchas solicitudes. Hay que evitar que una empresa afecte al rendimiento de todas las demás.

### 10.1. Escalabilidad horizontal

Los servicios de API deberían poder ejecutarse en múltiples instancias.

Un balanceador distribuye las solicitudes entre ellas.

Los servicios públicos deben ser preferentemente stateless, con sesiones y estados persistidos en infraestructura compartida y escalable.

### 10.2. Caché

Utilizaría Redis para información apropiada, como:

* Catálogos.

* Configuraciones.

* Listas de precios.

* Información de sucursales.

* Datos de referencia.

No utilizaría caché indiscriminadamente para información financiera o inventario que requiera consistencia inmediata.

La invalidación debe estar relacionada con eventos de negocio y considerar siempre el aislamiento por empresa.

### 10.3. Procesamiento asíncrono

Las siguientes operaciones deberían poder ejecutarse en segundo plano:

* Importaciones masivas.

* Exportaciones.

* Generación de reportes.

* Sincronizaciones.

* Envíos de webhooks.

* Procesamientos de archivos.

* Procesos fiscales cuando corresponda.

Cada trabajo tendrá:

* ID.

* Estado.

* Fecha de creación.

* Progreso.

* Resultado.

* Errores.

* Política de reintentos.

### 10.4. Aislamiento de cargas

Implementaría límites por tenant y aplicación para evitar que una integración consuma todos los recursos.

También separaría las cargas:

* Consultas.

* Escrituras.

* Reportes.

* Exportaciones.

* Webhooks.

* Procesamientos masivos.

Para evitar que una operación pesada degrade las operaciones comerciales de otros clientes.

> ➕ **Adición A3 — despliegue y aislamiento.** En VIRTEX la API pública corre en su propio proceso de la misma imagen (ADR-0003: una imagen, varios procesos), con su propio grupo de conexiones a la base de datos, sus tiempos de espera y un límite de concurrencia por instalación: una integración desbocada no le quita conexiones a la caja ni a las aplicaciones. El borde lleva cada petición a la celda de la empresa con un mapa empresa → celda en caché y la celda vuelve a validar. El plano de control no está en el camino de cada petición: la celda guarda en caché la ubicación y las licencias (capítulo 01 y ADR-0011). Ver [adición 3](02-cambios-y-justificacion.md).

### 10.5. Consistencia transaccional

Hay una consideración importante en un ERP: no todas las operaciones pueden ser eventualmente consistentes.

Por ejemplo:

* Un ajuste de inventario debe respetar las reglas transaccionales.

* Una venta debe evitar duplicidades.

* Un asiento contable debe respetar el balance.

* Una operación de pago debe tener controles de integridad.

Utilizaría transacciones locales en cada dominio y patrones como Transactional Outbox para publicar eventos de manera fiable después de confirmar una operación.

No intentaría resolver todos los procesos mediante transacciones distribuidas.

### 11\. Observabilidad y operaciones

La plataforma debe ser completamente observable.

No es suficiente saber que la API está funcionando. Hay que poder identificar qué cliente está experimentando problemas, qué endpoint falla y dónde está el cuello de botella.

### 11.1. Métricas

Mediría:

* Requests por segundo.

* Latencia p50, p95 y p99.

* Errores 4xx.

* Errores 5xx.

* Disponibilidad.

* Consumo de CPU.

* Memoria.

* Conexiones de base de datos.

* Tiempo de consultas.

* Tamaño de colas.

* Retrasos de eventos.

* Fallos de webhooks.

* Consumo por tenant.

### 11.2. Trazabilidad distribuida

Cada solicitud debe tener un `request_id` y un contexto de trazabilidad.

Si una solicitud pasa por:

API Gateway → Ventas → Inventario → Contabilidad → Event Bus

debe poder reconstruirse el recorrido completo.

Utilizaría OpenTelemetry para instrumentación y propagación de contexto.

### 11.3. Dashboard interno de VIRTEX

El equipo de VIRTEX debe poder visualizar:

* Estado de todos los servicios.

* Clientes con mayor consumo.

* Integraciones problemáticas.

* Endpoints más lentos.

* Errores recurrentes.

* Alertas de seguridad.

* Eventos pendientes.

* Colas saturadas.

* Consumo de infraestructura.

* Historial de incidentes.

### 11.4. Objetivos de servicio (SLO/SLA)

Como objetivo de diseño propondría:

| Indicador                          | Objetivo inicial  |
| ---------------------------------- | ----------------- |
| Disponibilidad de la API pública en ventanas de 28 días | 99.95%            |
| Latencia GET p95                   | Menos de 300 ms   |
| Latencia GET p99                   | Menos de 800 ms   |
| Latencia escritura p95             | Menos de 500 ms   |
| Recuperación ante incidente grave  | RTO de 60 minutos; 30 para el nivel 0 (autenticación, venta en caja y emisión fiscal) |
| Pérdida máxima de datos            | RPO de 5 minutos; 0 para lo emitido a la autoridad fiscal |

Son objetivos propuestos, no garantías que deban anunciarse antes de medir y validar la infraestructura.

Los tiempos de respuesta se medirían para operaciones estándar, excluyendo reportes, importaciones y trabajos asíncronos.

Para los procesos de negocio críticos, establecería objetivos independientes.

> ✎ **Corrección C10 — objetivos alineados con los de VIRTEX.** Decía «Disponibilidad mensual API pública», «RTO de 60 minutos» y «RPO de 5 minutos». Se alinean con los objetivos que VIRTEX ya fijó: disponibilidad medida en ventanas de 28 días (ADR-0016) y la tabla de criticidad del capítulo 09 §4, donde el nivel 0 (autenticación, venta en caja y emisión fiscal) tiene un RTO de 30 minutos y lo emitido a la autoridad fiscal no se puede perder (RPO 0). Son objetivos de ingeniería, no promesas comerciales (capítulo 09 §3). Ver [cambio 10](02-cambios-y-justificacion.md).

### 12\. Continuidad operativa y recuperación ante desastres

Esta parte es especialmente importante para un ERP.

Si VIRTEX tiene una interrupción, no solo deja de responder una API: puede afectar ventas, inventarios, finanzas y operaciones de los negocios.

Implementaría:

* Backups automáticos.

* Backups cifrados.

* Copias en regiones o cuentas independientes.

* Recuperación a un punto en el tiempo.

* Replicación.

* Pruebas periódicas de restauración.

* Infraestructura reproducible.

* Plan de recuperación documentado.

* Runbooks de incidentes.

* Procedimientos de comunicación con clientes.

Mi recomendación es diseñar una estrategia de recuperación regional, pero no activar una arquitectura multirregión activa-activa desde el primer día sin justificar sus costos y complejidad.

Primero garantizaría restauración probada, alta disponibilidad regional y recuperación automatizada.

### 13\. Testing y control de calidad

No lanzaría la API simplemente porque los endpoints respondan correctamente.

Necesitamos comprobar que las operaciones son seguras, consistentes y confiables.

### Pruebas obligatorias

| Tipo de prueba   | Qué verifica                     |
| ---------------- | -------------------------------- |
| Unitarias        | Reglas de negocio                |
| Integración      | Comunicación entre servicios     |
| Contract testing | Compatibilidad de contratos      |
| E2E              | Procesos empresariales completos |
| Carga            | Rendimiento bajo demanda         |
| Estrés           | Comportamiento bajo sobrecarga   |
| Soak             | Estabilidad prolongada           |
| Seguridad        | Vulnerabilidades                 |
| Penetración      | Ataques simulados                |
| Multi-tenant     | Aislamiento entre empresas       |
| Resiliencia      | Fallos de infraestructura        |
| Recuperación     | Backups y DR                     |

### Casos de prueba específicos

Probaría escenarios como:

* Un cliente intenta acceder a una venta de otra empresa.

* Una integración intenta modificar un campo financiero sin permiso.

* Se envía una misma venta veinte veces.

* Dos aplicaciones intentan reservar las últimas unidades simultáneamente.

* Un webhook falla durante varias horas.

* Un cliente alcanza su límite de consumo.

* Un proceso masivo se interrumpe.

* El servicio de inventario queda temporalmente fuera de servicio.

* Se revoca una credencial mientras está siendo utilizada.

* Un usuario pierde permisos mientras tiene una sesión activa.

También contrataría auditorías de seguridad externas y pruebas de penetración independientes antes de abrir el acceso general.

La matriz de pruebas debe cubrir explícitamente los riesgos del OWASP API Security Top 10, especialmente autorización por objeto, autenticación, autorización por propiedades, consumo de recursos y flujos de negocio sensibles ([OWASP API Security Top 10 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)).

> ✎ **Corrección C14 — cita del buscador.** Decía «… sensibles. OWASP API Security Top 10 +1», con la cita que dejó el buscador; ahora enlaza la edición 2023, la vigente. Ver [cambio 14](02-cambios-y-justificacion.md).

### 14\. Gobernanza y ciclo de vida de la API

Una API pública requiere reglas de evolución. Sin ellas, cada cambio en el ERP puede romper integraciones de clientes.

Crearía un programa formal de API Governance.

### 14.1. Reglas de desarrollo

Cada endpoint nuevo debe cumplir:

* Contrato OpenAPI aprobado.

* Convenciones de nombres.

* Modelo de permisos.

* Validación de entrada.

* Manejo de errores.

* Paginación cuando corresponda.

* Auditoría.

* Límites de consumo.

* Pruebas automatizadas.

* Documentación.

* Revisión de seguridad.

* Compatibilidad con versiones anteriores.

No permitiría publicar endpoints directamente en producción sin pasar por este proceso.

### 14.2. API Design First

Establecería este flujo:

* Diseño del contrato

    Se define endpoint, esquema, permisos y respuestas.

* Revisión técnica y funcional

    Se valida consistencia con las reglas del ERP.

* Generación de documentación

    Se genera la referencia desde OpenAPI.

* Implementación

    Se desarrolla el endpoint y su lógica de negocio.

* Testing y seguridad

    Pruebas de contrato, autorización, aislamiento y rendimiento.

* Publicación

    Despliegue controlado, monitorización y changelog.

> ✎ **Corrección C6 — el contrato como código.** En VIRTEX «diseño primero» se cumple con el contrato como código. El contrato se escribe en los DTO y decoradores antes que la lógica, se genera, se guarda en el repositorio (`openapi.public.json`) y cada cambio se revisa como diferencia en el pull request, con dueños obligatorios (CODEOWNERS). En la integración continua, Spectral comprueba las convenciones, `oasdiff breaking --fail-on ERR` rechaza los cambios incompatibles (el capítulo 10 ya lo exige) y pruebas generadas desde el contrato (Schemathesis) comprueban que la implementación lo cumple. Un cambio compatible solo añade (un campo opcional, un endpoint o un valor de enumeración), y por eso los clientes deben tolerar campos y valores nuevos; la documentación lo dice. Ver [cambio 6](02-cambios-y-justificacion.md).

### 14.3. Deprecación

Cuando una versión vaya a retirarse:

* Anunciarlo en el portal.

* Notificar a los clientes afectados.

* Incluir siempre las cabeceras `Deprecation` (RFC 9745) y `Sunset` (RFC 8594), con un enlace `rel="deprecation"` a la guía de migración.

* Publicar una guía de migración.

* Ofrecer compatibilidad temporal.

* Medir qué integraciones siguen utilizando la versión.

* Retirarla únicamente conforme a una política previamente comunicada.

> ✎ **Corrección C6 — deprecación.** Decía «Incluir cabeceras de deprecación cuando proceda.» El capítulo 10 ya fija la política: una versión nueva convive con la anterior al menos 12 meses, y el aviso va siempre en las cabeceras estándar. `Deprecation` (RFC 9745, marzo de 2025) anuncia desde cuándo y `Sunset` (RFC 8594) cuándo se retira, nunca antes que la deprecación. Ver [cambio 6](02-cambios-y-justificacion.md).

### 14.4. Seguridad OAuth

Seguiría las recomendaciones del RFC 9700 (BCP 240), publicado por el IETF en enero de 2025, como referencia de seguridad para OAuth 2.0 ([RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)).

> ✎ **Corrección C14 — cita del buscador.** Decía «… para OAuth 2.0. rfc-editor.org +1», con la cita que dejó el buscador; ahora enlaza el RFC. Ver [cambio 14](02-cambios-y-justificacion.md).

La política de seguridad debe evolucionar conforme aparezcan nuevas amenazas, no quedar congelada al momento del lanzamiento.

### 15\. Ecosistema de integraciones de VIRTEX

No limitaría la API a proporcionar acceso a los datos del ERP. La utilizaría como base para construir un ecosistema de integraciones.

Estas serían las integraciones que priorizaría.

E-commerce

Sincronización de productos, precios, inventario, pedidos, clientes y ventas.

Prioridad muy alta

Marketplaces

Sincronización de catálogos, existencias, pedidos y estados comerciales.

Prioridad muy alta

Aplicaciones móviles

Consulta de inventario, ventas, clientes, pedidos y operaciones autorizadas.

Prioridad alta

Sistemas contables y financieros

Intercambio de documentos, cobros, pagos y asientos autorizados.

Prioridad alta

Logística y transporte

Preparación de pedidos, despachos, entregas y seguimiento.

Prioridad media

CRM y automatización

Clientes, oportunidades, actividades y automatizaciones comerciales.

Prioridad media

### 15.1. Marketplace de aplicaciones VIRTEX

Esta sería una evolución estratégica.

Crearía un marketplace donde los clientes puedan descubrir integraciones disponibles.

> ✎ **Corrección C12 — un solo marketplace.** VIRTEX ya tiene un marketplace de extensiones gobernado (módulo `extensions`, [docs/extensions.md](../../extensions.md)): admisión con SBOM, políticas OPA, análisis estático y de dependencias, firma, ejecución aislada, consentimiento y medición. El marketplace de integraciones lo amplía con las aplicaciones de la API pública (4.5) en vez de crear otro catálogo con otras reglas. Cobrar comisiones por aplicaciones de pago implica cobros, ITBIS, contratos y acuerdos de tratamiento de datos: lo deciden el responsable del producto y un abogado local. Ver [cambio 12](02-cambios-y-justificacion.md).

Ejemplos de categorías:

* Comercio electrónico.

* Contabilidad.

* Facturación.

* Logística.

* Marketing.

* CRM.

* Recursos humanos.

* Inteligencia artificial.

* Analítica.

* Automatización.

Cada integración tendría:

* Nombre.

* Descripción.

* Desarrollador.

* Funcionalidades.

* Permisos solicitados.

* Compatibilidad.

* Precio, si aplica.

* Estado de certificación.

* Documentación.

* Historial de actualizaciones.

* Soporte.

Los partners podrían desarrollar aplicaciones y distribuirlas a clientes de VIRTEX.

Una posibilidad comercial importante: VIRTEX podría cobrar comisiones por aplicaciones de pago o monetizar integraciones empresariales, además de las suscripciones al ERP.

### 15.2. Programa de partners

Crearía tres categorías:

| Nivel             | Características                                 |
| ----------------- | ----------------------------------------------- |
| Developer         | Acceso a documentación y sandbox                |
| Certified Partner | Integraciones verificadas por VIRTEX            |
| Strategic Partner | Acuerdos comerciales y colaboración estratégica |

Para certificar una integración exigiría:

* Revisión de seguridad.

* Pruebas de aislamiento.

* Pruebas funcionales.

* Documentación.

* Soporte.

* Compatibilidad con versiones.

* Transparencia sobre permisos y tratamiento de datos.

### 16\. Consideraciones fiscales, legales y regulatorias

VIRTEX tiene una visión de expansión por Latinoamérica, por lo que la API debe contemplar internacionalización desde el diseño.

Tu documento identifica expresamente la necesidad de adaptaciones fiscales, contables, comerciales, lingüísticas y regulatorias para cada país.

Propongo:

Internacionalización

* Monedas.

* Zonas horarias.

* Idiomas.

* Formatos de fecha.

* Direcciones.

* Identificadores fiscales.

* Reglas tributarias.

* Precisión decimal.

* Configuración por jurisdicción.

Protección de datos

* Políticas de privacidad.

* Acuerdos de tratamiento de datos.

* Control de acceso.

* Retención.

* Exportación.

* Eliminación cuando corresponda.

* Gestión de incidentes.

* Evaluación de proveedores.

República Dominicana

Revisaría el marco aplicable a protección de datos personales, confidencialidad comercial, obligaciones tributarias y facturación electrónica.

La API no debe permitir que una integración eluda controles fiscales o genere documentos con estados que no correspondan a los procedimientos oficiales.

Para la API pública esto se concreta en:

* El consentimiento de cada instalación queda registrado (quién lo dio, cuándo, con qué alcances y para qué empresas) y se puede consultar y revocar.

* Las aplicaciones públicas aceptan unos términos y un acuerdo de tratamiento de datos antes de publicarse.

* Al desinstalar una aplicación se aplican las obligaciones de borrado o devolución de datos que diga el acuerdo.

* Compartir datos personales con una aplicación de terceros exige el consentimiento libre, expreso y consciente que pide la Ley 172-13; cómo se aplica a las aplicaciones y quién responde de qué se verifica con un abogado local antes de abrir la API.

> ➕ **Adición A10 — privacidad en la instalación.** La propuesta menciona acuerdos de tratamiento y privacidad, pero no los ata a la instalación, que es el momento en que un cliente entrega datos a un tercero. En la investigación no se encontraron reglas dominicanas específicas sobre transferencias a encargados del tratamiento: queda a verificar con abogado local. Ver [adición 10](02-cambios-y-justificacion.md).

Expansión internacional

Desarrollaría adaptadores por país en lugar de introducir condiciones específicas de cada jurisdicción en todos los endpoints.

Así, una integración de e-commerce puede utilizar una interfaz común, aunque las particularidades fiscales cambien según el país.

### 17\. Roadmap de implementación

Como indicas que el tiempo y el presupuesto no son limitaciones, no recomiendo recortar arquitectura ni seguridad. Sin embargo, sí recomiendo liberar capacidades progresivamente para reducir riesgos.

Este sería mi plan de ejecución.

Fase 1. Fundamentos y arquitectura

Depende de: nada; empieza ahora, en documentos.

* Auditoría técnica del ERP.

* Mapa de dominios.

* Diseño de arquitectura.

* Definición de contratos.

* Diseño multi-tenant.

* Modelo de identidad.

* Modelo de permisos.

* Diseño de gateway.

* Estándares de seguridad.

* Estrategia de datos y eventos.

* Modelo de amenazas, evaluación de impacto en la privacidad y opinión legal (7 y 16).

    Entregable: arquitectura aprobada y especificación técnica completa.

Fase 2. Plataforma central

Depende de: la fase 1 y, de la hoja de ruta de VIRTEX, el proveedor de identidad (1.2), la bandeja de salida y el bus de mensajes (1.6), la observabilidad (1.7) y el programa de seguridad (1.9).

* API Gateway.

* OAuth 2.0 / OIDC.

* Gestión de aplicaciones.

* Scopes y políticas.

* Auditoría.

* Rate limiting.

* Observabilidad.

* Versionado.

* Entornos independientes.

* Bandeja de salida y bus de eventos.

    Entregable: infraestructura de API operativa y segura.

Fase 3. API empresarial

Depende de: la fase 2. Es el entregable 1.5 de la hoja de ruta de VIRTEX.

* Productos.

* Clientes.

* Proveedores.

* Inventario.

* Ventas.

* Pedidos.

* Compras.

* Reportes.

* Operaciones bulk.

* Primera versión de webhooks firmados, portal de desarrolladores, sandbox y SDK de TypeScript.

    Entregable: primera versión funcional de la API.

Fase 4. Eventos y experiencia desarrollador

Depende de: la fase 3.

* Webhooks.

* Catálogo público de eventos sobre el bus de la fase 2.

* Developer Portal.

* Sandbox.

* Documentación interactiva.

* SDKs.

* Analytics.

* Gestión de aplicaciones.

    Entregable: plataforma pública preparada para desarrolladores.

Fase 5. Seguridad y certificación

Depende de: la fase 4. La seguridad empieza en la fase 1 (7).

* Auditoría externa.

* Penetration testing.

* Pruebas de carga.

* Pruebas de recuperación.

* Certificación de partners.

* Corrección de vulnerabilidades.

* Pruebas con clientes piloto.

    Entregable: API validada para lanzamiento comercial.

Fase 6. Ecosistema y expansión

Depende de: la fase 5 y el marketplace ampliado (fase 8 de la hoja de ruta de VIRTEX).

* Marketplace.

* Programa de partners.

* API financiera ampliada.

* Adaptadores internacionales.

* Integraciones estratégicas.

* Optimización de costos.

* Evolución de SLA.

    Entregable: ecosistema de integraciones VIRTEX.

Estos son horizontes de planificación, no estimaciones de esfuerzo basadas en una auditoría del código actual.

> ✎ **Corrección C11 — fases por dependencias.** Decía «Meses 1–3», «Meses 4–6», «Meses 7–9», «Meses 10–12», «Meses 13–15» y «Meses 16–18», y «Event Bus» en la fase 4. Las fases quedan en orden de dependencias, no de calendario: el calendario lo decide el responsable del producto, y hoy la prioridad son los verticales (ADR-0027). La fase 1 empieza ya, porque, como dice la hoja de ruta, «investigar y diseñar la fase siguiente no espera a que termine la anterior; construir sobre algo que la fase anterior aún no garantiza, sí». La bandeja de salida y el bus de eventos pasan de la fase 4 a la 2 porque los webhooks y la sincronización dependen de ellos (hoy los eventos se emiten sin bandeja de salida, 1), y en la fase 4 queda el catálogo público. La fase 3 es el entregable 1.5 de la hoja de ruta, cuyo criterio de aceptación ya incluye un webhook firmado y verificable, así que recibe una primera versión de webhooks, portal, sandbox y SDK que la fase 4 completa. Los pedidos entran cuando exista su módulo (2.4). El «API Gateway» de la fase 2 es el borde y el módulo de 3.1 y 3.3. Y la seguridad no espera a la fase 5: el modelo de amenazas, la evaluación de privacidad y la opinión legal van en la fase 1. Ver [cambio 11](02-cambios-y-justificacion.md).

### 18\. Equipo necesario

No asignaría este proyecto únicamente a un desarrollador backend.

Una plataforma pública requiere varias disciplinas.

| Perfil                        | Responsabilidad                  |
| ----------------------------- | -------------------------------- |
| Principal Architect           | Arquitectura global              |
| API Architect                 | Diseño y gobierno de APIs        |
| Backend Engineers             | Servicios y endpoints            |
| Security Engineer             | Seguridad y controles            |
| DevOps / SRE                  | Infraestructura y disponibilidad |
| Database Engineer             | Integridad y rendimiento         |
| QA Automation                 | Pruebas automatizadas            |
| Developer Experience Engineer | Portal, SDKs y documentación     |
| Product Manager               | Producto y prioridades           |
| Technical Writer              | Documentación técnica            |
| Compliance Specialist         | Regulación y privacidad          |

También establecería un comité de arquitectura y seguridad para revisar los cambios que afecten a dominios críticos.

### 19\. Características adicionales que incorporaría

Hay algunas funcionalidades que no siempre se consideran al diseñar una API, pero que pueden marcar una diferencia enorme cuando el ecosistema crezca.

### 19.1. Sincronización incremental

Los clientes deberían poder sincronizar información sin descargar todos los registros constantemente.

Implementaría:

```http
GET /v1/products?updated_since=2026-12-01T00:00:00Z
GET /v1/customers?updated_since=2026-12-01T00:00:00Z
```

Y, para integraciones más complejas, un mecanismo de sincronización basado en cursores de cambios.

En VIRTEX el cursor de cambios es la vía principal y `updated_since` queda como atajo de consulta. El cursor es opaco y firmado, sale del registro de eventos de la bandeja de salida y no de la fecha de modificación, e incluye las bajas. `updated_since` no ve lo borrado, que ya no tiene fecha de modificación, y puede saltarse filas: la fecha se asigna antes del commit, y una transacción lenta puede confirmar una fila con fecha anterior a otra que el cliente ya leyó. Además, `GET /v1/events` devuelve los eventos de los últimos 30 días, más que las 72 horas de reintentos de los webhooks, para recuperar lo que un webhook no entregó.

> ➕ **Adición A5 — sincronización fiable.** La propuesta deja el cursor de cambios para «integraciones más complejas», pero `updated_since` solo no basta para una sincronización fiable, por las dos razones de arriba. Según una guía de terceros, QuickBooks limita su consulta de cambios a 30 días y 1,000 objetos por respuesta; y Stripe reintenta una entrega fallida hasta 3 días, así que guardar 30 días de eventos cubre de sobra cualquier ventana de reintentos. Ver [adición 5](02-cambios-y-justificacion.md).

También contemplaría:

* Identificadores externos.

* Mapeo entre IDs de VIRTEX e IDs externos.

* Registro de sincronizaciones.

* Detección de conflictos.

* Reconciliación de datos.

* Reanudación de sincronizaciones interrumpidas.

### 19.2. Importación y exportación

Crearía un sistema centralizado de importación y exportación:

* CSV.

* XLSX.

* JSON.

* Archivos comprimidos cuando corresponda.

Con validación previa, vista de errores, procesamiento asíncrono y resultados descargables.

### 19.3. Entorno de simulación

Añadiría una herramienta para simular operaciones antes de ejecutarlas en producción.

Por ejemplo, una aplicación podría comprobar qué ocurriría al registrar una venta, sin confirmar realmente la transacción.

Esto requiere endpoints específicos de simulación y una separación estricta entre operaciones de prueba y operaciones reales.

> ✎ **Corrección C9 — simular sin efectos.** VIRTEX ya tiene esos endpoints para la factura: `POST /invoices/preview` calcula una factura nueva y `POST /invoices/{id}/issue/preview` muestra qué pasaría al emitirla, sin guardar nada. La simulación de la API pública sigue ese modelo: un cálculo puro que no reserva números fiscales (NCF ni e-NCF) ni contabiliza. Nunca se simula ejecutando la operación real y deshaciendo la transacción: emitir bloquea con `SELECT … FOR UPDATE` el rango de numeración fiscal de la empresa (`einvoicing/services/fiscal-range.service.ts`), así que cada simulación frenaría las ventas reales, y un fallo al deshacer dejaría una emisión verdadera. Ver [cambio 9](02-cambios-y-justificacion.md).

### 19.4. Límites de confianza para integraciones

Implementaría un sistema de riesgo por aplicación:

* Aplicaciones recién creadas.

* Aplicaciones verificadas.

* Aplicaciones certificadas.

* Aplicaciones suspendidas.

* Aplicaciones revocadas.

Una integración con actividad sospechosa podría recibir restricciones automáticas o ser suspendida mediante políticas de seguridad.

### 19.5. Integración con inteligencia artificial

Como VIRTEX contempla capacidades de IA y automatización, prepararía interfaces para que los agentes autorizados puedan consultar información y ejecutar operaciones empresariales mediante herramientas controladas.

Por ejemplo:

* Consultar ventas.

* Analizar inventario.

* Consultar productos.

* Preparar reportes.

* Crear pedidos.

* Consultar cuentas por cobrar.

Pero nunca daría acceso directo e ilimitado a un agente de IA a toda la API.

Utilizaría permisos específicos, confirmación humana para operaciones sensibles y límites de ejecución.

> ✎ **Corrección C12 — un solo servidor de autorización.** VIRTEX ya tiene esa interfaz: un servidor MCP con su propio servidor OAuth (`ai/mcp/`), con descubrimiento por RFC 8414 y RFC 9728, registro dinámico de clientes públicos (RFC 7591), PKCE S256, tokens opacos de los que solo se guarda el hash SHA-256, tokens de refresco rotativos (si uno se usa dos veces se revoca toda su familia) y alcances `erp:read` y `erp:draft`; y la regla de ADR-0018: la IA asiste y nunca contabiliza, aprueba ni emite sin aprobación humana. Habrá un solo servidor de autorización, Keycloak (ADR-0021), para las aplicaciones y para los agentes. El servidor OAuth propio del MCP pasa a Keycloak cuando Keycloak cubra lo que MCP exige, incluido lo que hoy le falta al propio: leer el parámetro `resource` del RFC 8707 en las peticiones de autorización y de token, admitir el registro de clientes por documento de metadatos (*Client ID Metadata Documents*) y anunciar en sus metadatos el parámetro `iss` del RFC 9207, que ya envía en sus respuestas de autorización (`authorization_response_iss_parameter_supported`, que la revisión de MCP del 28-07-2026 exige a quien lo envía). «Crear pedidos» espera a que existan los pedidos (2.4). Ver [cambio 12](02-cambios-y-justificacion.md).

### 20\. Indicadores para evaluar el éxito

Establecería métricas técnicas y comerciales.

| Indicador                                     | Objetivo                               |
| --------------------------------------------- | -------------------------------------- |
| Disponibilidad                                | Medida por SLO                         |
| Tasa de errores 5xx                           | Inferior al 0.1% como objetivo inicial |
| Incidentes de aislamiento multi-tenant        | Cero                                   |
| Operaciones duplicadas por reintentos         | Cero efectos duplicados                |
| Contratos sin documentación                   | Cero                                   |
| Endpoints críticos con pruebas automatizadas  | 100%                                   |
| Integraciones con credenciales independientes | 100%                                   |
| Webhooks con trazabilidad                     | 100%                                   |
| Restauraciones de backup verificadas          | 100% de pruebas programadas            |

También mediría:

* Clientes que utilizan la API.

* Integraciones activas.

* Aplicaciones registradas.

* Partners certificados.

* Volumen de operaciones.

* Tiempo promedio de integración.

* Retención de clientes API.

* Ingresos derivados de integraciones.

### 21\. Mi arquitectura definitiva recomendada para VIRTEX

Si tuviera que tomar las decisiones de arquitectura ahora, estas serían mis elecciones.

### VIRTEX API Platform

Arquitectura objetivo recomendada

Exposición

* API REST sobre HTTPS.

* Borde de AWS (CloudFront y AWS WAF) y módulo de la API pública, con las funciones del gateway (3.3).

* WAF y protección DDoS.

* Versionado `/v1`, `/v2`.

    Identidad

* OAuth 2.0.

* OpenID Connect.

* Client Credentials.

* Authorization Code + PKCE.

* RBAC + ABAC.

* Scopes granulares.

    Servicios

* Arquitectura modular por dominios.

* Separación entre API y reglas de negocio.

* Servicios independientes cuando estén justificados.

    Comunicación

* REST para operaciones síncronas.

* Event Bus para eventos internos.

* CloudEvents para contratos de eventos.

* Webhooks firmados para integraciones externas.

* Colas y trabajos asíncronos.

    Datos

* Aislamiento multi-tenant.

* PostgreSQL (ADR-0004).

* Redis.

* Transactional Outbox.

* Auditoría de negocio.

    Infraestructura

* Docker.

* Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR (ADR-0011).

* Terraform (ADR-0011 y ADR-0020).

* CI/CD.

* OpenTelemetry.

* Backups y recuperación regional.

    Developer Experience

* Developer Portal.

* OpenAPI.

* Sandbox.

* SDKs.

* API Analytics.

* Changelog.

* Marketplace de integraciones.

> ✎ **Correcciones C1, C2 y C12 — la arquitectura objetivo de VIRTEX.** Decía «API Gateway», «PostgreSQL o base de datos actual del ERP», «Kubernetes según necesidad operativa» y «Terraform / OpenTofu». La arquitectura objetivo queda con las piezas que VIRTEX ya decidió (3.2) y con el gateway repartido entre el borde y el módulo (3.3). «Servicios independientes cuando estén justificados» significa, en VIRTEX, procesos de la misma imagen; extraer un servicio exige un ADR (ADR-0003). El marketplace de integraciones es el de extensiones ampliado (15.1). Ver [cambio 1](02-cambios-y-justificacion.md), [cambio 2](02-cambios-y-justificacion.md), [cambio 12](02-cambios-y-justificacion.md).

### 22\. Las 10 decisiones que considero innegociables

* Multi-tenant seguro: ninguna aplicación puede acceder a información de otra empresa.

* OAuth 2.0: no depender de API keys estáticas como mecanismo principal.

* Permisos granulares: separar lectura, creación, modificación, aprobación y eliminación.

* Idempotencia: evitar operaciones duplicadas, especialmente en ventas, pagos e inventario.

* Webhooks: permitir que VIRTEX notifique cambios sin depender del polling constante.

* Auditoría: registrar quién hizo qué, cuándo, desde qué aplicación y con qué resultado.

* API Gateway: centralizar políticas de acceso, protección y consumo.

* Developer Portal: proporcionar una experiencia profesional de integración.

* Contratos y versionado: evitar romper integraciones existentes.

* Pruebas de seguridad: verificar autorización por objeto, aislamiento y resistencia a ataques antes de publicar.

> ✎ **Corrección C1 — la decisión 7.** La decisión «API Gateway» se cumple con el borde de AWS y el módulo de la API pública (3.3): las políticas se centralizan en la función única de autorización, la misma del resto del producto. Ver [cambio 1](02-cambios-y-justificacion.md).

### 23\. Lo que necesito conocer antes de convertir esta propuesta en una especificación técnica definitiva

Hay una parte importante que todavía no conocemos: cómo está construido actualmente el ERP VIRTEX.

La API debe adaptarse a su arquitectura real, no imponer una arquitectura teórica que termine obligando a reconstruir todo el sistema.

Quiero definir estos aspectos antes de elaborar la arquitectura técnica de implementación.

### Diagnóstico técnico de VIRTEX

Puedes responder con lo que ya conoces. No es necesario tener todas las decisiones tomadas.

1\. ¿En qué tecnología está desarrollado el backend del ERP?

C# / ASP.NET Core

PHP / Laravel

Node.js / NestJS

Python / Django o FastAPI

Java / Spring Boot

Otro

Por definir

2\. ¿Qué base de datos utiliza?

PostgreSQL

Microsoft SQL Server

MySQL / MariaDB

Oracle

MongoDB

Otra / Por definir

3\. ¿Cómo está estructurado actualmente el backend?

Monolito modular

Monolito tradicional

Microservicios

Combinación de varios servicios

Por definir

4\. ¿Dónde está alojado o dónde quieres alojarlo?

AWS

Microsoft Azure

Google Cloud

Servidor propio / VPS

Cloud

Por definir

5\. ¿Quién podrá utilizar la API?

Clientes finales

Desarrolladores y partners

Ambos

6\. ¿Qué alcance deseas inicialmente?

Todos los módulos del ERP desde el diseño inicial

Núcleo inicial y expansión progresiva

Primero consultas y después operaciones de escritura

7\. Información adicional

Respuestas para VIRTEX:

1. Backend: Node.js / NestJS (ADR-0002), con Angular en los clientes.

2. Base de datos: PostgreSQL (ADR-0004), con seguridad por fila en las 190 tablas protegidas.

3. Estructura: monolito modular (ADR-0003): una imagen y varios procesos, sin microservicios salvo por un ADR nuevo.

4. Alojamiento: AWS (ADR-0020), con celdas y Terraform (ADR-0011).

5. Quién usará la API: ambos (ADR-0017): los clientes con sus aplicaciones privadas, y los desarrolladores y partners con aplicaciones públicas.

6. Alcance inicial: núcleo inicial y expansión progresiva (entregable 1.5 de la hoja de ruta). Qué dominios entran primero lo decide el responsable del producto.

7. Información adicional: las decisiones están en los ADR citados y en los capítulos 02, 05, 09 y 10 de arquitectura, y el contraste con el código, en el [análisis](03-analisis-inicial.md) de esta carpeta.

> ➕ **Adición A11 — respuestas al diagnóstico.** La sección 23 era un formulario para contestar en la conversación. Estas son las respuestas, cada una con la decisión que la respalda; la etiqueta del botón «Enviar diagnóstico técnico» se quitó (cambio 14). Ver [adición 11](02-cambios-y-justificacion.md).

### Mi siguiente recomendación

No empezaría escribiendo endpoints. Empezaría elaborando un documento de arquitectura técnica (Technical Architecture Specification) de VIRTEX API Platform, con:

* Diagramas de arquitectura lógica y física.

* Diseño de cada servicio y dominio.

* Modelo de identidad, aplicaciones y permisos.

* Modelo de aislamiento multi-tenant.

* Catálogo completo de endpoints.

* Especificación OpenAPI.

* Arquitectura de eventos y webhooks.

* Diseño del Developer Portal.

* Modelo de consumo y licenciamiento.

* Infraestructura, seguridad, observabilidad y recuperación.

* Estándares de desarrollo.

* Plan de pruebas y criterios de aceptación.

> ➕ **Adición A11 — la especificación ya empezó.** Esa especificación ya empezó en esta carpeta: esta propuesta corregida, el [análisis](03-analisis-inicial.md), [ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md) y el [plan de implantación conjunta con Business Network](../implantacion-conjunta-api-y-business-network.md). El resto de la lista son los entregables de la fase 1 (17). Que la API sea además una línea de negocio propia es una decisión comercial del responsable del producto (ADR-0026). Ver [adición 11](02-cambios-y-justificacion.md).

Mi visión: VIRTEX debe evolucionar hacia una plataforma ERP abierta a integraciones, donde los clientes no solamente utilicen el software, sino que puedan construir su propio ecosistema empresarial alrededor de él. La API debe convertirse en una ventaja competitiva y una línea de negocio propia, no simplemente en una característica técnica.
