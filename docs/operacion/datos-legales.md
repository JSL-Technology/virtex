# Datos legales: mantenerlos al día

Para el equipo de VIRTEX. Decisión y motivos: [ADR-0035](../arquitectura/adr/0035-consola-de-la-plataforma.md). Se opera en la consola, en **Datos legales**.

Son las cifras y fechas que publica cada autoridad: feriados, vencimientos, tasas de impuestos, cifras de nómina, bancos y montos del selectivo. Ninguna empresa los edita, y cambiarlos no exige publicar una versión nueva del programa.

## 1. Quién hace qué

| Permiso | Permite |
|---|---|
| `platform:reference_data:manage` | Proponer una versión, tomar lo que leyó la máquina, retirar una propuesta y confirmar que un dato sigue igual |
| `platform:reference_data:approve` | Aprobar o rechazar. Pide verificación reforzada |

Hacen falta **dos personas**: nadie aprueba lo que propuso, y la base de datos lo impide aunque se llame a la API directamente. Lo que leyó la máquina no se puede aprobar hasta que una persona lo toma como suyo, y entonces lo aprueba otra.

## 2. Cambiar un dato

1. Abre la publicación oficial. Copia la cifra de ahí, nunca de un resumen de prensa.
2. En la consola, edita la tabla y escribe el título de la norma, su dirección y su fecha.
3. Corrige lo que marque la comprobación. No se puede proponer una tabla con errores.
4. Mira la comparación con lo que está en vigor. Si dice que hay **cambios en fechas pasadas**, explica por qué en la nota: afectan a documentos ya emitidos.
5. Otra persona la compara con la fuente y la aprueba.

Entra en vigor al momento. Los bancos y las tasas, que cada empresa guarda en su propia lista, llegan a todas en unos minutos. Lo que una empresa cambió o borró no se toca.

**Una tasa que cambia no se corrige: se cierra y se abre otra.** Pon la fecha de fin en la fila actual y agrega la nueva desde el día siguiente. Así, un documento con fecha anterior conserva la tasa de su día.

## 3. Cada día

- La plataforma lee las páginas oficiales y avisa cuando una cambia.
- Una página que **no deja que la lea un programa** se mira a mano. No se intenta saltar el bloqueo.
- Antes de que un dato venza avisa una vez por semana (desde 30 a 75 días antes, según el dato); en la última semana, a diario.
- Un dato sin fecha de fin, como una tasa, se confirma al menos cada 13 meses: alguien mira la fuente y deja constancia de que sigue igual.

## 4. Cuando algo falla

| Síntoma | Causa | Qué hacer |
|---|---|---|
| `LegalDataExpired` | Nadie cargó el período nuevo | Busca la publicación y propónla hoy. Mientras tanto, el programa no inventa fechas ni montos: dice que faltan |
| `LegalDataNotDelivered` | Alguna empresa rechazó la entrega | Busca `published_data_delivery_failed` en los registros de la API: trae la empresa y el motivo. Se reintenta solo, con esperas de 5 minutos a 6 horas |
| «Entró en vigor otra versión después de esta propuesta» | Dos propuestas a la vez | Rehazla sobre la que está en vigor |
| Se aprobó un dato equivocado | Las dos personas lo pasaron por alto | Propón la corrección y que la apruebe otra persona. La versión equivocada queda en el historial |

## 5. Dónde queda constancia

Cada versión guarda su contenido, su fuente, quién la propuso, quién la decidió y por qué. No se borra ni se modifica: la aplicación no tiene permiso para hacerlo en la base de datos. Lo entregado a cada empresa aparece en la bitácora de esa empresa.
