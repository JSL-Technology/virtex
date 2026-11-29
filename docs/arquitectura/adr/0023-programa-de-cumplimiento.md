# ADR-0023 · Programa de cumplimiento: SOC 2, ISO 27001 y el cumplimiento de cada país

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0012](0012-seguridad-zero-trust.md) (fija su ruta de cumplimiento), [05](../05-seguridad-y-cumplimiento.md), [14 · Registro de riesgos](../14-registro-de-riesgos.md), [ADR-0013](0013-localizacion.md)

## Contexto

ADR-0012 adoptó Zero Trust y una ruta de cumplimiento sin anunciar certificaciones antes de
auditarlas. El alcance quedó abierto ([00 §3](../00-linea-base.md)).

## Decisión

El programa de cumplimiento de VIRTEX comprende:

1. **SOC 2 Type I y después Type II**, sobre los criterios de seguridad, disponibilidad y
   confidencialidad. El Type II cubre un período de observación con los controles operando.
2. **ISO/IEC 27001**: un sistema de gestión de seguridad de la información certificado, con los
   controles del Anexo A que apliquen y su declaración de aplicabilidad.
3. **Controles adicionales aplicables**: ISO/IEC 27017 (servicios cloud) e ISO/IEC 27018 (datos
   personales en la nube), como controles del mismo sistema de gestión.
4. **GDPR** cuando VIRTEX trate datos de personas en el Espacio Económico Europeo.
5. **HIPAA** para VIRTEX Health cuando trate información sanitaria protegida en EE. UU. Incluye un
   acuerdo de socio comercial (BAA) con AWS y servicios elegibles.
6. **Cumplimiento fiscal y de privacidad de cada país**, como parte del paquete de país
   ([ADR-0013](0013-localizacion.md)). En República Dominicana:
   - Ley 172-13 de protección de datos personales;
   - Ley 32-23 de facturación electrónica;
   - conservación de documentos fiscales por 10 años (Código Tributario).

   En los demás mercados, sus equivalentes (LGPD en Brasil, por ejemplo). **Verificar con abogado y
   contador local.**

Reglas del programa:

- **Ninguna certificación se anuncia sin el informe o el certificado del auditor** (innegociable de
  [00 §2](../00-linea-base.md)).
- Cada control tiene responsable, evidencia y una prueba automática cuando es técnico. La evidencia
  sale del CI, de los registros y de la IaC, no de capturas a mano.
- Un riesgo crítico de seguridad, aislamiento, integridad financiera o pérdida de datos no se
  acepta. Se mitiga antes de producción ([14](../14-registro-de-riesgos.md)).

## Consecuencias

- El orden es: preparación con la matriz de controles mapeada a evidencia, Type I, Type II y la
  certificación ISO en paralelo con el Type II.
- Los auditores, el período de observación y los dictámenes legales por país quedan fuera de este
  repositorio. Aquí se construyen los controles y su evidencia.

## Estado en el código

Hay controles técnicos con prueba en CI: `verify:security`, RLS con `verify:rls` y
`verify:rls-runtime`, step-up, revocación de sesiones, auditoría y el resto de puertas. No hay
matriz de controles SOC 2 ni ISO, declaración de aplicabilidad, ni programa de gestión de
proveedores.

## Cómo se verifica

La matriz de controles de [05](../05-seguridad-y-cumplimiento.md), mapeada a evidencia y revisada
cada trimestre. El informe Type I, el informe Type II y el certificado ISO, cuando existan. El
registro de riesgos al día.
