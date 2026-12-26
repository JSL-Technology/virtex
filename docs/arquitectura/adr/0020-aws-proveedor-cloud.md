# ADR-0020 · AWS como proveedor cloud principal, con Terraform y portabilidad razonable

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0011](0011-infraestructura-celdas.md) (sustituye su punto 5), [06](../06-infraestructura-y-operacion.md), [13 · Evaluación de región](../13-evaluacion-region-aws.md), [ADR-0021](0021-keycloak-proveedor-de-identidad.md), [ADR-0022](0022-rabbitmq-broker-inicial.md)

## Contexto

ADR-0011 fijó la forma de la infraestructura: Terraform, plano de control, celdas y los niveles pool,
bridge y silo. Dejó abierto el proveedor hasta una evaluación formal ([00 §3](../00-linea-base.md)).
Sin proveedor no se puede escribir la IaC de una celda real, medir una restauración ni cerrar la
entrega 1.8 de la hoja de ruta.

## Decisión

1. **AWS** es el proveedor cloud principal de VIRTEX.
2. **Terraform** describe toda la infraestructura. Los módulos se organizan por capacidad (red,
   base de datos, caché, objetos, colas, identidad, borde, observabilidad), con la implementación de
   AWS detrás de cada uno.
3. **Portabilidad razonable**: VIRTEX debe poder irse de AWS con trabajo de infraestructura, no con
   una reescritura. Por eso:
   - la aplicación solo habla protocolos estándar:
     - PostgreSQL por su protocolo y sin extensiones propietarias;
     - Redis/Valkey;
     - AMQP 0-9-1 para RabbitMQ;
     - la API de S3 detrás del puerto de almacenamiento;
     - OIDC hacia Keycloak;
     - OpenTelemetry;
   - ningún SDK de AWS se importa fuera de un adaptador. La regla correspondiente de
     `verify:boundaries` ya estaba prevista para la entrega 1.6 ([03 §4](../03-dominios-y-contextos.md));
   - los servicios administrados se eligen cuando ahorran operación sin atar el código: RDS o Aurora
     PostgreSQL, ElastiCache, S3, KMS, Secrets Manager, CloudFront y WAF, y Amazon MQ para RabbitMQ.
     Un servicio sin equivalente portable (DynamoDB, Step Functions, Cognito) necesita su propio ADR.
4. **Región inicial**: `us-east-1` es la candidata para República Dominicana. El despliegue
   definitivo se fija **después** de documentar latencia, disponibilidad, residencia de datos y
   servicios en [13](../13-evaluacion-region-aws.md), con las mediciones que ese documento pide.
5. Las cuentas siguen el modelo de AWS Organizations:
   - una cuenta por entorno y por celda, más las de seguridad, registros e infraestructura compartida;
   - SCP que prohíben regiones no autorizadas y la desactivación de los registros de auditoría.

## Consecuencias

- La IaC de una celda (entrega 1.8) se puede escribir y validar ya (`terraform validate`, políticas
  en CI). Aplicarla requiere las cuentas de la organización, fuera de este repositorio.
- Depender de un solo proveedor es un riesgo de concentración, sobre todo en `us-east-1`. Lo
  mitigan la recuperación en otra región y la portabilidad del punto 3
  ([14 · Registro de riesgos](../14-registro-de-riesgos.md)).
- Los costos se miden por celda y se revisan con la tabla de [06](../06-infraestructura-y-operacion.md).

## Estado en el código

`deploy/terraform/` describe la primera celda en `us-east-1`, con recuperación en `us-east-2` (la región
es un parámetro: la decide [13](../13-evaluacion-region-aws.md)). Sin aplicar: faltan las cuentas. En el
código, los SDK de AWS se usan dentro de sus adaptadores: archivos (S3) y claves (KMS).

## Cómo se verifica

`tools/ci/infrastructure.sh` en CI: validación, pruebas con AWS simulado y políticas de la IaC (entrega
1.8). La regla de `verify:boundaries`
sobre SDK de proveedores fuera de adaptadores (entrega 1.6). Un ejercicio de restauración medido en
la región elegida, antes del primer cliente.
