# ADR-0035 · Consola de la plataforma y datos legales versionados

**Estado:** Aceptada · 2026-12-23
**Decide:** dirección técnica, por delegación del responsable del producto ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)). Qué tasa de cambio y qué calendario aplican los confirma un contador
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0007](0007-autorizacion.md), [ADR-0013](0013-localizacion.md), [ADR-0018](0018-datos-analitica-e-ia.md), [ADR-0034](0034-registro-de-contribuyentes.md)

## Contexto

Una revisión del producto encontró ocho tareas que hacía cada empresa y que corresponden a VIRTEX, y
siete que ya eran de VIRTEX pero dependían de que una persona se acordara, de publicar una versión o
de escribir SQL. Las causas eran tres:

1. **Un dato que publica una autoridad no tenía dueño ni vigencia vigilada.** Los montos del ISC
   vivían en el código y vencían el 31 de diciembre de 2026; el plazo de todas las declaraciones era
   «día 15», también el de la TSS, que vence el tercer día hábil.
2. **No había dónde trabajar.** Las pantallas de los operadores estaban repartidas por el ERP, varias
   funciones no tenían pantalla y el rol se asignaba con un `INSERT`.
3. **VIRTEX no podía ayudar a un cliente**: ni mesa de ayuda, ni acceso con permiso, ni asistente para
   certificarse como emisor electrónico.

## Decisión

### 1. Un conjunto de datos legales, una sola forma de cambiarlo

`legal-data` guarda cada conjunto que publica una autoridad (`DO.EXCISE_SPECIFIC`, `DO.HOLIDAYS`,
`DO.FILING_CALENDAR`, `DO.BANKS`, `MX.WITHHOLDING`…) como **versiones completas**: el contenido, la
fuente, quién lo propuso, quién lo aprobó, cuándo rigió y qué cambió. Reglas:

- El dueño del dato **registra** el conjunto (su esquema, su contenido de fábrica, hasta qué fecha
  alcanza y qué hay que hacer al activarlo). `legal-data` no conoce ningún país.
- Una versión se **propone** y la **aprueba otra persona**. Lo impone la base de datos con funciones
  propias, no solo la API; la aplicación únicamente puede leer las tablas.
- Al activar, el dueño **proyecta** el contenido a sus tablas en la misma transacción (tasas legales,
  cifras de nómina) o lo sirve desde memoria (`LegalDataset.current`), sin consultas por documento.
- Sin versión en la base rige la de fábrica: una instalación nueva funciona sin tocar nada.
- Cada conjunto declara **hasta cuándo alcanza y con cuánta antelación avisar**. Un vencimiento sin
  renovar es una alerta y un pendiente en la consola, nunca una sorpresa.

### 2. La IA propone; una persona adopta; otra aprueba

Un vigilante lee las publicaciones oficiales de cada conjunto. Cuando cambian, la IA extrae los datos
al esquema del conjunto con la **cita literal** de cada valor. El servidor comprueba que cada cita
está en el documento: sin cita comprobada no hay borrador. El borrador no cuenta como propuesta hasta
que una persona lo adopta, y aún necesita a otra que lo apruebe. La IA nunca publica un dato, nunca
responde sola a un cliente y nunca decide sobre un comprobante.

Si una autoridad rechaza la lectura automática, el sistema lo registra y pide el archivo a una
persona. No se esquiva el rechazo.

### 3. Una aplicación aparte para el equipo de VIRTEX

`apps/console` es otra aplicación (como la caja), en su propio dominio, con el mismo inicio de sesión.
La interfaz del cliente deja de mostrar tareas de operador. Toda ruta de la consola vive bajo
`/platform`, exige un derecho `platform:*`, segundo factor activo y, para decidir, prueba reciente de
identidad.

### 4. Los derechos se reparten por función

Los roles de plataforma son: *datos legales — propone*, *datos legales — aprueba*, *soporte*,
*certificación*, *migraciones*, *finanzas de plataforma* y *administración del equipo*. Se asignan desde la consola con una
solicitud que aprueba otra persona, y quedan en la bitácora. El primer administrador se nombra con una
orden de línea (`npm run platform:first-admin`), que solo funciona cuando no hay ninguno.

### 5. Entrar a la empresa de un cliente exige su permiso

El cliente concede el acceso, elige el alcance (solo lectura o asistencia) y el plazo (máximo siete días), y
lo retira cuando quiera. El acceso no es una pertenencia: no ocupa licencia ni aparece en las listas de
usuarios. La sesión de soporte lleva solo los permisos del alcance, nunca los de plataforma, y cada petición
queda en un registro que el cliente puede leer.

Sin permiso, la consola solo ve la **salud** de una empresa: cuántos comprobantes esperan respuesta y
desde cuándo, cuándo vence su certificado, en qué paso va su certificación. Nada de su contenido.

### 6. Lo que se resuelve con el cliente es un caso

La mesa de ayuda, la certificación, el comprobante con resultado desconocido y la migración inicial
comparten la misma idea: un expediente con pasos, responsable, plazos y conversación. Lo que tiene
efecto legal o contable lo aprueba el cliente: la declaración jurada, el reenvío de un comprobante, los
saldos de apertura.

## Alternativas descartadas

- **Una tabla y una pantalla por cada dato legal.** Diez formas distintas de aprobar, auditar y avisar.
- **Dejar la consola dentro del ERP.** El cliente descarga código de operador, y un error de permisos
  expone a todos.
- **Usar un proveedor de tasas de terceros.** El Banco Central publica un archivo diario oficial y
  abierto; un intermediario añade un costo y un punto de fallo.
- **Dar a soporte una cuenta permanente en cada empresa.** Contradice la arquitectura de seguridad
  (`05-seguridad-y-cumplimiento.md`) y la Ley 172-13.

## Consecuencias

- Un cambio de ley ya no espera a una versión del programa.
- Hacen falta al menos **dos personas** en el equipo de VIRTEX para aprobar un dato legal.
- La API del Banco Central (`apibcrd.bancentral.gov.do`) existe pero solo da acceso a quien lo solicita
  con su RNC, y su documentación no es pública. Se usa el archivo diario oficial. Cuando VIRTEX tenga
  acceso, la fuente se cambia en un solo archivo.
