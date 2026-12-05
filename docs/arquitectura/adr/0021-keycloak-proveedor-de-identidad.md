# ADR-0021 · Keycloak autogestionado como proveedor de identidad central

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0006](0006-identidad-central-oidc.md) (elige su proveedor), [05](../05-seguridad-y-cumplimiento.md), [ADR-0020](0020-aws-proveedor-cloud.md), [ADR-0007](0007-autorizacion.md)

## Contexto

ADR-0006 decidió un proveedor de identidad central con OIDC: una cuenta VIRTEX, SSO entre los
productos, el proveedor detrás de un puerto. Faltaba cuál, y si administrado o autogestionado.

## Decisión

1. **Keycloak, autogestionado**, es el proveedor de identidad central de VIRTEX.
2. **No** se usan Okta, Auth0, Clerk ni ningún otro proveedor de identidad SaaS. La identidad de los
   clientes, sus credenciales y su federación quedan en infraestructura de VIRTEX.
3. El puerto `IdentityProvider` de ADR-0006 se mantiene, y Keycloak es su adaptador: el dominio no
   importa nada de Keycloak, y la autorización (roles, permisos, ABAC) sigue en VIRTEX (ADR-0007).
   Keycloak autentica; no decide qué puede hacer nadie en una empresa.
4. **Configuración base:**
   - **Un realm** para las cuentas VIRTEX: una persona, una cuenta, en todos los productos.
   - **Clientes OIDC**, uno por aplicación (`app.`, `retail.`…), con su audiencia.
   - **Flujos**: código de autorización con PKCE, siguiendo RFC 9700.
   - **Credenciales y MFA**: passkeys (WebAuthn) y MFA resistente al phishing.
   - **Federación** SAML u OIDC por cliente, con *identity brokering* y las organizaciones de
     Keycloak.
   - **Revocación** propagada: sesiones, *refresh tokens* y cierre de sesión por *back-channel*.
5. **Operación:**
   - clúster de alta disponibilidad (dos nodos o más) con su propia base PostgreSQL, separada de la
     transaccional;
   - copias y restauración probadas;
   - versiones de soporte, con parches de seguridad aplicados en el plazo que fije 05;
   - consola de administración tras red privada y MFA;
   - eventos de auditoría exportados al registro central;
   - secretos en Secrets Manager (ADR-0020).
6. **SCIM**: Keycloak no trae servidor SCIM de serie. El aprovisionamiento desde el directorio de un
   cliente se resuelve con una extensión evaluada o con un servicio propio detrás del puerto, con su
   propio ADR antes del primer cliente que lo pida.

## Consecuencias

- VIRTEX opera su proveedor de identidad: parches, CVE, disponibilidad y copias son
  responsabilidad propia. Su SLO debe ser al menos el de los productos que dependen de él
  ([09](../09-calidad-y-confiabilidad.md)).
- Las cuentas actuales (credenciales con hash, MFA, passkeys) se migran sin pedir a nadie que
  restablezca la contraseña. Para eso se importan los hashes en un formato que Keycloak verifique, o
  se migran al primer inicio de sesión con un *User Storage SPI*. La estrategia se fija en la entrega
  1.2 con una prueba de migración.
- Hacerlo bien de verdad (passkeys, federación, revocación) es trabajo de la entrega 1.2, no de la
  instalación.

## Estado en el código

La autenticación es propia de la API: contraseñas, MFA, passkeys, step-up, SSO por proveedor de
identidad del cliente y tokens de MCP. No hay Keycloak ni puerto `IdentityProvider` todavía.

## Cómo se verifica

La prueba de la entrega 1.2 contra el puerto:

- alta de una cuenta;
- SSO entre dos productos sin cookies compartidas;
- MFA y passkeys;
- federación de un cliente;
- revocación propagada;
- migración de cuentas existentes sin restablecer contraseñas.
