# ADR-0034 · El registro de contribuyentes de cada autoridad, dentro de VIRTEX

**Estado:** Aceptada · 2026-12-23
**Decide:** dirección técnica, por delegación del responsable del producto ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)). La base legal para mostrar datos de personas la decide un abogado; el efecto fiscal de cada estado, un contador
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0012](0012-seguridad-zero-trust.md), [ADR-0013](0013-localizacion.md), [manual de operación](../../operacion/registro-de-contribuyentes.md). Reemplaza la propuesta «padrón de contribuyentes de la DGII» que el PR #201 numera como 0031, sin fusionar; los números 0032 y 0033 son de ese mismo PR

## Contexto

VIRTEX sabía de un RNC solo si su dígito verificador cuadraba. Para el nombre llamaba a `api.digital.gob.do` sin tiempo límite: si fallaba, respondía «no encontrado», y cada consulta le contaba a un tercero con quién trata cada empresa.

La DGII no tiene una API para consultar un RNC. Publica el listado completo en un archivo. Medido sobre el del 19-12-2026:

- 803,417 contribuyentes en todos los estados; 394,090 activos.
- 45 números reales no cumplen el dígito verificador, y VIRTEX los rechazaba. Uno de cada diez números inventados sí lo cumple.
- 296,340 filas son personas: datos protegidos por la Ley 172-13.
- El archivo original trae letras dañadas por su codificación. Tres casos tienen una sola lectura posible («¥» por «Ñ»); otros no, y ninguna regla puede adivinarlos.

La propuesta inicial pedía subir el archivo ya corregido a mano. Eso rompía la cadena de evidencia: la huella del archivo dejaba de ser la del publicado, y nadie podía distinguir una corrección de una alteración.

## Decisión

1. **El archivo se sube tal como se publica.** El producto repara lo que tiene una sola lectura y guarda al lado el valor de origen. Lo dudoso queda marcado: una persona propone el nombre y otra lo aprueba.
2. **El registro es una capacidad del mercado** (`markets/contracts`, `MarketTaxpayerRegistry`): el país declara el lector, los estados y los regímenes. El núcleo no nombra a la DGII, y otro mercado añade su registro sin tocarlo.
3. **El registro manda sobre el dígito.** Hay cuatro respuestas:

   | El número | Respuesta |
   |---|---|
   | Está en el registro | Válido, aunque falle el dígito |
   | No está y cumple el dígito | «No aparece»: se acepta y se avisa |
   | No está y no cumple el dígito | No válido: es lo único que se rechaza |
   | No hay registro que responda | Se valida solo por el dígito, como antes |

   Las validaciones que no pueden esperar una consulta usan la lista de excepciones de la versión en uso, en memoria.
4. **Informa, no bloquea.** Un cliente o proveedor suspendido no impide facturar ni comprar: quien escribe lo ve y decide. La única excepción es el número de **la propia empresa**: si la autoridad no la tiene activa, sus e-CF reales no salen, porque los rechazaría uno a uno. Se emiten y se guardan. Un administrador puede reanudar el envío con un motivo y verificación reforzada; vale 30 días. Un registro vencido no detiene nada.
5. **Una carga es una versión, y rige entera o no rige.** La lectura es estricta: un encabezado, estado o carácter desconocido rechaza el archivo y dice la línea. Lo leído se compara con lo vigente. Si cambia más de lo normal, espera a una segunda persona, que no puede ser quien lo envió. La primera versión siempre espera. Volver atrás es leer otra vez el archivo original.
6. **La base hace cumplir esas reglas.** Las tablas son globales y `virtex_app` solo las lee. Escriben funciones que corren como `virtex_registry_loader`, un rol con el que nadie puede entrar. La segunda persona, el orden de los estados y los conteos se comprueban ahí, no solo en la aplicación.
7. **Empieza en observación:** carga y compara, pero no responde a ninguna empresa hasta que un operador lo active.
8. **La empresa se entera de los cambios.** Cada versión nueva se cruza con los clientes y proveedores de cada empresa, bajo su aislamiento, y se avisa de los que cambiaron. Lo que se respondió al guardar un registro o emitir un documento queda guardado con la versión que lo dijo.
9. **La caja lleva dos filtros, no una lista.** Un filtro de pertenencia contesta sin conexión si un número está, y de él no se puede sacar ninguna lista. El de activos se equivoca con 1 de cada 256 números que no lo están; el de números reales con otro dígito, con 1 de cada 65,536. El servidor comprueba cada venta al recibirla.
10. **Personas.** Su nombre no se muestra (`show_individual_names`, apagado): solo se dice si el nombre escrito coincide. Antes de confirmar el correo, el alta de una empresa solo responde si el número es válido. No hay búsqueda por nombre de personas ni exportación, y las consultas tienen límite por usuario. Lo que el registro decía antes de una persona se borra a los 400 días. De un empleado solo se avisa si el documento está a otro nombre.
11. **Ninguna prueba lleva un número real.** Salen de rangos que la DGII no ha asignado, y `verify:test-identities` lo exige en CI. El archivo publicado no entra en el repositorio.

## Consecuencias

- Ninguna consulta de un número sale de VIRTEX.
- El dato es tan reciente como el último archivo. La plataforma lo busca cada día donde la DGII lo publica (`RNC_CONTRIBUYENTES.zip` y, solo si ese no se puede leer, `DGII_RNC.zip`) y entra por el mismo recorrido que uno enviado por una persona, con los mismos límites.
- `dgii.gov.do` rechaza hoy a los lectores automáticos que no se presentan como un navegador. No se elude: la plataforma se identifica como lo que es (`OFFICIAL_SOURCES_USER_AGENT`), anota el rechazo, avisa una vez al equipo y una persona descarga el archivo y lo envía. Pedirle a la DGII que admita ese nombre es la forma de quitar la tarea del todo.
- Hacen falta dos operadores de la plataforma para poner en uso la primera versión y las que se salgan de lo normal.
- Los archivos originales se guardan 400 días en el almacén privado, cifrados con el cifrado por defecto de S3; el producto no fija una clave propia.
- Quedan fuera los «RNC registrados», el nombre comercial y saber si alguien es emisor electrónico: el listado no los trae.

## Pendiente antes de producción

- **Abogado:** base legal para tratar y mostrar datos de personas (Ley 172-13; Código Tributario, art. 47). Mientras tanto, el nombre sigue oculto.
- **Contador:** efecto de cada estado sobre el crédito fiscal. Mientras tanto, el producto dice «puede no ser admitido» y remite al contador.

## Estado en el código

En vigor desde la migración `TaxpayerRegistry1790230000000`. Módulo `taxpayer-registry`, contrato en `contracts/taxpayer-registry`, lector dominicano en `markets/do/identity/dgii-taxpayer-registry.ts`, filtro de la caja en `libs/shared/membership-filter`.

## Cómo se verifica

- `verify:taxpayer-registry`, en CI y también como `virtex_app`: el recorrido completo por la API. Con `QA_REGISTRY_ROWS=800000` corre al tamaño real.
- `taxpayer-registry.integration.spec.ts`: contra PostgreSQL, la comparación, la cuarentena, la segunda persona, la vuelta atrás, el cruce con cada empresa y la retención.
- `reading/registry-file.spec.ts`: el lector, defecto por defecto.
- `verify:test-identities`: ningún RNC ni cédula real en pruebas, ejemplos o certificados.

Medido en un contenedor de 4 núcleos con el archivo real:

| Qué | Cuánto |
|---|---|
| Consultar un número | 1.0 ms (mediana), 1.7 ms (p99) |
| Leer y comparar el archivo | 11 s |
| Poner en uso la primera versión | 28 s |
| Archivo de un día para otro, completo | 12.7 s |
| Filtro de activos que baja una caja | 473 KB |
