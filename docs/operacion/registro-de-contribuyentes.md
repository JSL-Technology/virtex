# Registro de contribuyentes: operarlo cada día

Para los operadores de la plataforma. Decisión y motivos: [ADR-0034](../arquitectura/adr/0034-registro-de-contribuyentes.md). Se opera en **Maestros › Registro de contribuyentes**.

## 1. Quién hace qué

| Permiso | Permite |
|---|---|
| `platform:reference_data:manage` | Enviar archivos, pedir que se busque ahora, encender o apagar la descarga, ver diferencias, descartar, buscar un número, proponer nombres y aprobar los de otra persona |
| `platform:reference_data:approve` | Además, aprobar un archivo retenido, volver a uno anterior y cambiar los ajustes. Pide verificación reforzada |

El rol *Platform Operations* trae los dos. Hacen falta **dos personas**: nadie aprueba lo que envió, y la base de datos lo impide aunque se llame a la API directamente.

## 2. Puesta en marcha

1. Descarga el archivo de la DGII (la pantalla enlaza la página) y envíalo **tal como viene**, sin abrirlo ni guardarlo con otro programa.
2. La primera versión siempre queda retenida. Otra persona compara el total y los estados con lo publicado y la aprueba.
3. Déjalo **en observación** unos días. Se carga y se compara, y ninguna empresa ve nada.
4. En Ajustes, pásalo a **en uso**.
5. No actives «Mostrar el nombre de las personas físicas» sin la opinión escrita de un abogado.

## 3. Cada día

La plataforma busca sola el archivo del día donde la DGII lo publica, y la pantalla dice cómo terminó el último intento.

| Lo que dice | Qué hacer |
|---|---|
| Llegó un archivo nuevo, o no hay uno más nuevo | Nada |
| El sitio lo rechazó (403) | Descárgalo con tu navegador y envíalo. La DGII rechaza a los lectores automáticos: para que admita a la plataforma, pídele que permita el nombre configurado en `OFFICIAL_SOURCES_USER_AGENT` |
| Falló | Se repite solo a las cinco horas. Al tercer fallo seguido avisa |

Hay dos archivos. El preferido es `RNC_CONTRIBUYENTES.zip`. `DGII_RNC.zip` solo se lee si el otro no se puede: corta la actividad económica a 30 letras (se completa con la que ya se conocía) y no protege los nombres que llevan una barra, que quedan marcados para que una persona los revise. Para enviar uno a mano vale cualquiera de los dos.

Cuando llega un archivo:

1. Si nadie lo descargó, envíalo tú.
2. Si no pasa de los límites, entra en uso solo en menos de un minuto.
3. Si pasa, queda retenido y avisa a quienes pueden aprobar. Las empresas siguen con el anterior.

Con más de tres días de antigüedad se avisa a los operadores cada día. Con más de ocho, el registro deja de detener el envío de las empresas no activas: un dato viejo no para a nadie.

### Revisar un archivo retenido

Mira cuántos desaparecen, cambian de estado y cambian de nombre, y los ejemplos.

| Lo que ves | Qué hacer |
|---|---|
| Desaparecen miles | Casi siempre es una descarga cortada o de otro listado. Descarta y descarga otra vez |
| Muchos cambios de estado de un mismo tipo | Puede ser una depuración real de la DGII. Comprueba algunos números en su consulta web antes de aprobar |
| Muchos cambios de nombre | Suele ser un cambio de codificación. No lo apruebes: avisa a desarrollo |

## 4. Cuando algo falla

| Síntoma | Causa | Qué hacer |
|---|---|---|
| «Rechazado», con una línea y una columna | El archivo está alterado, o la DGII cambió el formato | Descárgalo de nuevo. Si se repite, avisa a desarrollo: el lector tiene que conocer el formato nuevo |
| «Ese archivo es más antiguo que el que está en vigor» | Es una descarga vieja | Para volver atrás usa «Volver a este», no un envío |
| «No se pudo cargar» | La lectura falló varias veces por el sistema | Busca `taxpayer_registry_load_failed` en los registros de la API, que dice por qué, y envíalo de nuevo |
| Sigue «Leyendo» más de 20 minutos | El proceso que lo leía murió | Se reanuda solo en menos de 10 minutos. Si no, comprueba Redis y que haya un proceso atendiendo colas |
| Entró en uso un archivo malo | Pasó los límites y nadie lo notó a tiempo | «Volver a este» en el anterior, con el motivo. Se lee de nuevo desde su archivo original, y lo aprueba otra persona si cambia más de lo normal |

Si nada de eso basta, pasa el registro a **en observación**: al momento deja de responder y de detener envíos, y los números vuelven a validarse por su dígito.

## 5. Una empresa dice que no se envían sus documentos

La DGII no la tiene como contribuyente activo. Sus e-CF se emiten y esperan.

- Compruébalo en **Buscar un número** y en la consulta web de la DGII.
- Si la DGII ya la muestra activa, envía el archivo del día: al entrar en uso, lo pendiente sale solo.
- Si no puede esperar, un administrador **de la empresa** reanuda el envío con un motivo. Vale 30 días. El plazo de 72 horas para transmitir sigue corriendo.

## 6. Derechos de las personas

Una persona puede pedir ver o corregir sus datos. El origen es la DGII: la corrección se pide allí y llega con el archivo siguiente. **Buscar un número** muestra todo lo que el registro guarda de ella, y cada búsqueda de una persona queda en la bitácora con quién la hizo.

## 7. Qué vigilar

| Métrica | Qué dice | Alerta |
|---|---|---|
| `taxpayer_registry_age_days{country}` | Días desde que la autoridad escribió la versión en uso | `TaxpayerRegistryLate` (más de 3 días) y `TaxpayerRegistryStale` (más de 8, urgente): envía el archivo del día |
| `taxpayer_registry_taxpayers{country}` | Cuántos contribuyentes tiene | `TaxpayerRegistryShrank` (perdió más del 1 % en dos días): comprueba el archivo y, si es malo, vuelve al anterior |
| `taxpayer_registry_reviews_waiting{country}` | Archivos retenidos | `TaxpayerRegistryReviewWaiting` (24 h): otra persona lo aprueba o lo rechaza |
| `taxpayer_registry_loads_stuck{country}` | Cargas que llevan más de 20 minutos sin avanzar | `TaxpayerRegistryLoadStuck` (30 minutos): busca la causa en los registros de la API |

En los registros, `taxpayer_registry_stale` es el aviso de que ya no se confía en la versión en uso. Los operadores reciben además cada asunto en sus notificaciones. Las reglas de alerta están en `deploy/monitoring/fiscal-alerts.yml`. Sus 3 y 8 días son los valores de fábrica: si cambias esos plazos en la configuración del registro, cámbialos también en la regla.

## 8. Qué se guarda y cuánto

| Dato | Plazo | Ajuste |
|---|---|---|
| Lo que decía antes de una persona | 400 días | «Guardar el historial de personas físicas» |
| Archivos ya reemplazados | 400 días; pasado el plazo no se puede volver a ellos | «Guardar los archivos reemplazados» |
| Quién envió, aprobó, descartó o restauró, y por qué | Siempre | |

Nunca guardes el archivo de la DGII en el repositorio, en un ticket ni en un chat: trae a 296,340 personas.
