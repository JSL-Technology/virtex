# Guía de voz

Cómo habla VIRTEX: en la pantalla, en los errores, en los correos y en la caja. Cabe en una página a
propósito. Lo que aquí se puede comprobar solo, se comprueba en `npm run i18n:verify`; la última
sección dice con qué regla.

## Lo primero

1. **De tú.** «Elige el cliente», no «elija» ni «vosotros elegís». En inglés, *you*; en portugués,
   *você* con *seu/sua*.
2. **El verbo de lo que ocurrió.** Una factura que se contabiliza al momento responde «Factura
   contabilizada», no «enviada a aprobación». Si el resultado depende de algo, el texto también.
3. **Qué pasa ahora.** Un error dice qué falló y qué hacer, y si se puede, lleva un botón que lleva allí.
   «No se pudo» solo, no.
4. **«No hay» solo si se ha mirado.** Si la lectura falló, se dice que no se pudo leer.
5. **La palabra de quien lee, no la del sistema.** «Emitida», no `ISSUED`. «Tecnología», no
   `technology`. Ni ids, ni nombres de permisos en inglés, ni «inquilino»: *tu empresa*.

## Cómo se escribe

| Caso | Se escribe | No |
|---|---|---|
| Botón | El verbo y, si hace falta, el qué: «Anular factura» | «Aceptar», «OK», «¿Continuar?» |
| Título de una confirmación | Lo que va a pasar: «Anular el pedido 1024» | «¿Estás seguro?» |
| Cantidad | «{{count}} facturas» y, aparte, «{{count}} factura» | «factura(s)», «1 facturas» |
| Fecha, importe, porcentaje | El dato, y que lo escriba el formato de cada persona | `2026-12-26`, `DOP 2300.00` |
| Un documento sin número | Lo que es: «Factura de proveedor en borrador» | Su id, o su fecha y su importe hechos número |
| Sitio de la aplicación | «Configuración › Impuestos», con el nombre del menú | «Ajustes», «el módulo de impuestos» |
| Al trabajar | «Guardando…», con puntos suspensivos | «Por favor espere» |
| Ejemplo en un campo | Uno del país de la empresa, o ninguno | Un teléfono dominicano para todos |

El código del comprobante manda en su nombre: un e-CF lleva «e-NCF» y un B02, «NCF».

## Una palabra para cada cosa

| Español | English (US) | Português (BR) |
|---|---|---|
| guardar | save | salvar |
| eliminar (no se recupera) | delete | excluir |
| quitar (de una lista) | remove | remover |
| anular (un documento) | void | anular |
| contabilizar | post | contabilizar |
| almacén · existencias | warehouse · stock | depósito · estoque |
| proveedor | supplier | fornecedor |
| paso (de un proceso) · conexión | step · connection | etapa · conexão |
| predeterminado | default | padrão |
| contraseña · enlace · pestaña | password · link · tab | senha · link · aba |
| entrar · salir | sign in · sign out | entrar · sair |
| importe | amount | valor |

Una sola variedad por idioma: español neutro (lo de un país va en `regional/<país>.json`), inglés de
Estados Unidos (*color*, *authorize*) y portugués de Brasil (*salvando…*, no *a guardar…*).

## Cómo se guarda

- Una entrada por clave en `libs/shared/locales/src/base/<espacio>.json`, con los tres idiomas.
- **Singular y plural**: `clave` es el plural y lleva `{{count}}`; `clave_one`, el singular. Quien la
  usa pasa `count` y nada más: el servidor, la web y la caja eligen la forma con la misma función
  (`pluralKey`, en `libs/shared/types`). Un texto largo con varios números se escribe con la cifra
  aparte: «Compras sin NCF: {{count}}».
- **Clave compuesta** (`'invoices.status.' + estado`): se declara en `composed-keys.json` leyendo la
  lista de su tipo, para que un estado nuevo sin texto no pase.

## Qué se comprueba solo

| Regla | Dónde |
|---|---|
| De tú; nada de «usted» ni «vosotros» | `verify-catalogues.mjs`: `formal register` y `peninsular plural` |
| Una variedad por idioma; en portugués, *você* | `language variety` |
| Un número concuerda con su nombre; nada de «(s)» | `plural` |
| Los tres idiomas, sin claves huérfanas | `missing language`, `orphan keys` |
| «Configuración › X» y los módulos nombran algo que existe | `settings path`, `page path` |
| Miles y decimales, por el formato y no a mano | `dotted thousands` |
| Ningún texto escrito en una plantilla, tampoco en un atributo enlazado | `scan-hardcoded-strings.mjs` |
| Ninguna pantalla pide un texto que no existe | `verify:screens`, `untranslated` |

El tono —puntos 2 a 5— no lo decide un programa: se mira al revisar.
