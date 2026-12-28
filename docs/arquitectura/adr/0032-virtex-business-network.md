# ADR-0032 · VIRTEX Business Network: red empresarial sobre la tenencia actual, con el padrón como fuente y no como directorio

**Estado:** Aceptada · 2026-12-27 (propuesta el 2026-12-20). En cola, sin construir: detrás de las correcciones de las auditorías y de los verticales ([hoja de ruta](../12-hoja-de-ruta.md))
**Decide:** responsable del producto (si se construye, cuándo y lo comercial, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)); dirección técnica (el diseño)
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0006](0006-identidad-central-oidc.md), [ADR-0007](0007-autorizacion.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [ADR-0011](0011-infraestructura-celdas.md), [ADR-0017](0017-api-publica-y-marketplace.md), [ADR-0021](0021-keycloak-proveedor-de-identidad.md), [ADR-0029](0029-virtex-accounting.md), [ADR-0047](0047-padron-de-contribuyentes-dgii.md), [ADR-0033](0033-virtex-api-platform.md), [02](../02-tenencia-y-datos.md), [VIRTEX Business Network](../../plataforma/business-network/README.md), [plan de implantación conjunta con la API pública](../../plataforma/implantacion-conjunta-api-y-business-network.md)

## Contexto

El responsable del producto presentó una propuesta arquitectónica de 34 secciones para VIRTEX Business
Network: una red para que las empresas que usan VIRTEX se reconozcan, se conecten e intercambien
información. Abarca:

- la identidad global de las empresas;
- el descubrimiento;
- las conexiones con consentimiento;
- el intercambio de documentos;
- un portal para empresas de fuera;
- las integraciones externas;
- una API.

Se guardó palabra por palabra en [00](../../plataforma/business-network/00-propuesta-original.txt).

Se comparó con el código, con la competencia (SAP, Coupa, BILL, QuickBooks, Xero y Peppol) y con el doc 02 de
tenencia ([análisis inicial](../../plataforma/business-network/03-analisis-inicial.md)). La propuesta
coincide con las decisiones aprobadas en casi todo, salvo en estos puntos:

- **Tres reglas de aislamiento contradicen el doc 02.** La RLS filtra por empresa legal
  (`organization_id`), no por tenant. Además, las empresas de un grupo comparten tenant (T2, T5 y T6).
- **Pone a la organización como dueña de datos que son de la empresa legal** (T1 y T4).
- **Un directorio global poblado desde fuentes oficiales** mostraría como empresas de la red a 803,417
  contribuyentes, 296,340 de ellos personas.
- **En RD, la factura con validez fiscal es la e-CF de la DGII**, y VIRTEX ya la tiene.
- **Algunas tablas duplicarían** la bandeja de eventos, la auditoría y los permisos que ya existen.
- **Pide contrastar los identificadores con fuentes oficiales**, y la DGII no tiene API para eso.

## Decisión

1. **Business Network es una capacidad compartida de la plataforma, en `planned`.** Su especificación es la
   propuesta corregida, que está en [01](../../plataforma/business-network/01-propuesta-corregida.md): la
   original completa, con 10 cambios y 8 adiciones marcados en su sitio, y las notas de la implantación
   conjunta con la API pública. La justificación de cada uno está en
   [02](../../plataforma/business-network/02-cambios-y-justificacion.md).
2. **Aislamiento.**
   - La RLS sigue por `organization_id` en todas las tablas de negocio. No se cambia a `tenant_id`.
   - El tenant fija dónde viven los datos y limita las operaciones de grupo.
   - La identidad global de una empresa nunca da acceso a sus datos.
3. **El dueño de los datos privados es la empresa legal.** Eso incluye el vínculo con el cliente o
   proveedor local, el sobre del documento y la evaluación de permisos. La organización y el tenant se
   deducen de ella.
4. **El registro oficial y la red van separados.**
   - El padrón ([ADR-0047](0047-padron-de-contribuyentes-dgii.md)) sirve para verificar y sugerir. Nunca se
     muestra como «empresas de la red».
   - Una empresa entra a la red solo cuando se une, cuando la reclaman, cuando la invitan o cuando un
     cliente de VIRTEX la vincula con su cliente o proveedor.
5. **La red es privada por defecto.**
   - Una persona solo aparece si se busca su número exacto, nunca en el directorio.
   - Que una empresa está en la red solo lo ve quien ya la tiene como cliente o proveedor.
   - Aparecer en el directorio lo decide cada empresa.
6. **En RD, la factura viaja por la e-CF de la DGII.** La red solo la relaciona con la orden y el despacho.
   En otros países se usa el sistema de cada país.
7. **Lo recibido entra en borrador.** Una orden llega como pedido de venta y una factura como factura de
   compra. Nada se contabiliza solo.
8. **No hay un motor de autorización aparte.**
   - Las reglas por rol, por condición y por relación viven en el módulo de permisos
     ([ADR-0007](0007-autorizacion.md)).
   - La conexión y el consentimiento son condiciones de esas reglas.
   - Así, una revocación vale desde la petición siguiente.
9. **Nada se duplica.**
   - Los eventos usan la bandeja común ([ADR-0009](0009-integracion-interna-y-outbox.md)).
   - La auditoría usa el módulo de auditoría, y los permisos el de permisos.
   - Las sucursales y el grupo se publican desde `branches` y `organization_subsidiaries`. Nunca hay una
     segunda copia editable.
   - La API y los webhooks de la red son los de la API pública ([ADR-0033](0033-virtex-api-platform.md)):
     la misma dirección, el mismo contrato y un solo servicio de webhooks. `business_webhook_subscription`
     no se crea.
10. **El contenido de los documentos vive en las empresas** que los envían y los reciben, bajo su RLS. La
    parte central guarda el sobre, los estados, las huellas y la ruta.
11. **Cada formato externo se construye con un socio real.** Vale para cXML, X12, EDIFACT, AS2 y Peppol: se
    hace con la guía y la certificación de ese socio, o con un proveedor certificado.
12. **Adiciones:**
    - la evidencia concreta de RD para cada nivel de verificación;
    - el dueño de una empresa en la red necesita nivel 5 y doble factor; las firmas contables actúan por
      delegación ([ADR-0029](0029-virtex-accounting.md));
    - protección contra el fraude por cambio de cuenta bancaria;
    - la red no mueve ni guarda dinero;
    - una opinión legal antes de producción;
    - las operaciones entre empresas del mismo grupo siguen en `intercompany`;
    - pruebas y alertas propias del padrón.
13. **Las fases conservan el orden de la propuesta.**
    - La fase 0 incluye estos ADR, el análisis de amenazas, la evaluación de privacidad y la opinión legal.
    - La fase 1, nueva, es el registro oficial (ADR-0047).
    - En paralelo se construyen la bandeja común de eventos, el inicio de sesión para usuarios de fuera
      ([ADR-0006](0006-identidad-central-oidc.md) y [ADR-0021](0021-keycloak-proveedor-de-identidad.md)) y
      la API pública ([ADR-0017](0017-api-publica-y-marketplace.md) y
      [ADR-0033](0033-virtex-api-platform.md)), una sola vez para la red y la API, según el
      [plan de implantación conjunta](../../plataforma/implantacion-conjunta-api-y-business-network.md).
    - El pedido de venta del dominio de ventas, que hoy no existe, va antes de que la fase de intercambio
      reciba órdenes.
    - Siguen la identidad; el directorio y las conexiones; el intercambio; el portal; las integraciones; y
      el ecosistema.

    Cada fase se cierra con pruebas reales y evidencia en vivo.

## Consecuencias

- La red hereda el aislamiento ya probado de VIRTEX en vez de definir otro. Sus pruebas se hacen como
  `virtex_app`, incluidas las de empresas del mismo grupo.
- Depende de bases que faltan: el registro oficial, la bandeja común de eventos, el inicio de sesión para
  usuarios de fuera, la API pública y, para recibir órdenes, el pedido de venta. Por eso esas bases van
  antes o en paralelo.
- La red crece más despacio al principio, porque no se llena desde el padrón ni se muestra a nadie por
  defecto. Es el precio de no revelar sin permiso que una empresa usa VIRTEX y de no exponer a las
  personas.
- Construirla, cuándo, y lo comercial (precios, planes y lo que se anuncia, sección 22) quedan del
  responsable del producto.

## Estado en el código

Nada de Business Network existe. Existen las piezas que reutiliza:

- la RLS por `organization_id` ([02](../02-tenencia-y-datos.md));
- `branches` y `organization_subsidiaries`;
- el módulo `intercompany`;
- los módulos de permisos y de auditoría;
- la recepción de e-CF y el directorio de la DGII (`einvoicing/regimes/do/dgii-directory.service.ts`).

Faltan las bases de la fase 0, las que van en paralelo y el registro oficial (ADR-0047). Tampoco existe el
pedido de venta: VIRTEX tiene órdenes de compra (`procurement`) y facturas de compra (`accounts-payable`),
pero ninguna entidad de pedido de venta.

## Cómo se verifica

- Las secciones 25 y 31 de la propuesta corregida fijan las pruebas y los criterios de terminado de cada
  fase, incluidos los del padrón (25.11 y el criterio 31 nuevo).
- `verify:rls-runtime` y las pruebas de aislamiento como `virtex_app`, también entre empresas del mismo
  grupo.
- `verify:architecture-docs`: este ADR y el registro dicen lo mismo.
