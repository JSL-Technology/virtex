# 07. Método y verificación

## 1. Entorno

| Pieza | Cómo |
|---|---|
| Código | Rama `ccr-9b0cad08-7j3bvn`. Mediciones sobre `ef455d34`; capturas de «antes» sobre `39a4dace`; Contabilidad y la auditoría visual, sobre `bbe84482`; los recorridos completos, sobre `25a32100` |
| Base de datos | PostgreSQL 16 local, con todas las migraciones. Las consultas de evidencia usan el rol de la aplicación (`virtex_app`), sujeto a RLS, salvo donde se dice lo contrario |
| Colas y caché | Redis local |
| Antivirus | ClamAV (`clamd`) con una base de firmas de prueba que reconoce EICAR |
| Correo | Buzón de desarrollo: `MAIL_HOST` apunta a `localhost`, así que nada sale del equipo |
| API y cliente | La API real y el cliente web real (`nx serve client-web`, puerto 4200) |
| Navegador | Chromium de Playwright, con capturas a escala 2 comprimidas sin pérdida visible |
| Datos | Solo `QA-`: empresas, personas y documentos sintéticos |

## 2. Cómo se midió

### 2.1 Backend ([`herramientas/analizar_modulos.py`](herramientas/analizar_modulos.py))

1. Recorre las 77 carpetas de `apps/backend/api/src/app` y lee cada archivo TypeScript de
   producción (sin `*.spec.ts`).
2. **Imports entre carpetas.** Resuelve los imports relativos de cada archivo a su carpeta de
   destino. Con eso forma el grafo de 679 aristas y calcula los ciclos de dos y las componentes
   fuertemente conexas.
3. **Dueño de cada entidad.** Es la carpeta donde se declara su `@Entity`. Con ese mapa clasifica:
   - `forFeature`, `@InjectRepository` y `getRepository` de entidades ajenas;
   - escrituras sobre entidades ajenas: `save`, `insert`, `update`, `upsert`, `delete`, `remove`,
     `softDelete`, `softRemove`, `increment`, `decrement` y `restore`, por repositorio, por
     `EntityManager` (en la medición aparecen como `manager.write`) o por constructor de consultas;
   - creaciones: `create` y `new Entidad()`.
4. **SQL escrito a mano.** Busca nombres de tablas ajenas después de `FROM`, `JOIN`, `INTO`,
   `UPDATE` o `TABLE`, dentro de las plantillas de texto (`` `…` ``) de 20 caracteres o más que
   contienen SQL. Excluye las migraciones (`database`).
5. **Tamaño.** Archivos de más de 1,000 líneas, constructores con 12 dependencias o más y
   módulos `@Global`.

### 2.2 Cliente ([`herramientas/analizar_frontend.py`](herramientas/analizar_frontend.py))

Hace lo mismo con `apps/core/client-web/src/app` y separa tres clases de imports de la base hacia
las features:

- **composición:** `loadComponent` de los manifiestos;
- **barriles:** `core/api/*.service.ts` que re-exportan una feature;
- **estáticos.**

Registra además los recursos HTTP que usa cada feature.

### 2.3 Matriz ([`herramientas/matriz_por_modulo.py`](herramientas/matriz_por_modulo.py))

Aplica los umbrales de [05](05-matriz-por-modulo.md#criterios-y-umbrales) a las dos mediciones y
a la configuración del verificador de fronteras, exportada con:

```bash
node --input-type=module -e "import * as m from './tools/verify/module-boundaries.config.mjs'; console.log(JSON.stringify({MODULE_OF_FOLDER:m.MODULE_OF_FOLDER, ALLOWED_DEPENDENCIES:m.ALLOWED_DEPENDENCIES}))"
```

### 2.4 Pruebas en vivo

Los guiones de [`herramientas/`](herramientas/README.md) hablan con la API real por HTTP, con el
mismo flujo de inicio de sesión y el mismo *step-up* que la interfaz. El registro de cada ejecución
está en [`evidencias/salidas/`](evidencias/salidas/).

### 2.5 Capturas de código

`evidencia_codigo.py` arma una página HTML por captura con:

- el fragmento real del archivo y sus números de línea;
- las líneas relevantes resaltadas;
- la ruta del archivo y la medición que la acompaña.

`fotografiar-html.js` la fotografía con Chromium, bloqueando toda petición que no sea `file://`.

### 2.6 El módulo de Contabilidad

1. **Inventario.** Las rutas, el menú y los permisos salen de los manifiestos del cliente (`inventario_ui.py`).
2. **Acciones.** `acciones_vs_permisos.mjs` sigue cada botón, con los compiladores de TypeScript y de Angular,
   hasta la ruta de la API, y compara los permisos de los dos lados.
3. **En vivo.** Dos empresas nuevas y tres personas. Cada hallazgo se provoca por la API o por la pantalla y se
   confirma en la base de datos, que se abre en modo de solo lectura.
4. **Cuadre.** `cuadre-de-estados.mjs` compara cada estado con una suma independiente en SQL.
5. **Volumen.** Una copia desechable de la base con 100,000 y 300,000 asientos; se borra al terminar.
6. **Arquitectura.** Los imports se contaron con el analizador de TypeScript, y los `forwardRef` se probaron
   arrancando la aplicación sin ellos.

### 2.7 Lo que ve el usuario

1. **Inventario.** Las mismas herramientas que en Contabilidad, aplicadas a todo el cliente: 88 entradas de menú, 175
   rutas y 29 secciones de Ajustes.
2. **Recorrido.** Se abrieron las 88 pantallas y de cada una se midieron nombres, márgenes, acción principal, llamadas a
   la API y tiempo ([`consistencia.json`](evidencias/visual/consistencia.json)).
3. **Permisos.** Se siguió cada acción desde el botón hasta su ruta. Después se comprobó en vivo con cuatro personas.
4. **Flujos.** Doce, con varias personas. Cuatro se recorrieron enteros usando solo los botones de cada pantalla
   ([`flujos/`](evidencias/visual/flujos/)).
5. **Volumen, accesibilidad y teléfono.** Con 5,000 clientes sintéticos en una base aislada, con axe y a 390 y 320 px.
6. **Competencia y estándares.** Cada cita en inglés del informe se busca en las fuentes guardadas con
   [`citas_en_fuentes.py`](herramientas/citas_en_fuentes.py). De 58, están 57. La otra es de ERPNext, cuyo código
   (GPL-3.0) se cita por archivo y línea y no se copió aquí.
7. **Referencias al código.** `ver_citas.py` enseña cada referencia junto a la frase que la usa, y se leyeron una por una
   en [08](08-modulo-contabilidad.md) y [09](09-auditoria-visual.md). Así apareció una que apuntaba al archivo equivocado.

### 2.8 Las correcciones

Cada corrección tiene su entrada en [10](10-registro-de-correcciones.md): la cita, la solución, su contraste con las
reglas del encargo y lo que no cubre. Se da por hecha cuando una prueba fallaba antes y pasa después, y cuando se
comprobó en el producto en marcha con la persona adecuada, no con quien administra la empresa.

Los límites de cada parte están en [09, sección 11](09-auditoria-visual.md#11-límites).

## 3. Comprobaciones ejecutadas

| Comprobación | Resultado | Salida |
|---|---|---|
| H-01 antes de corregir: solo la prueba nueva (`-t`) | 1 falla, 21 omitidas por el filtro | [`h01-antes.txt`](evidencias/salidas/h01-antes.txt) |
| H-01 después | 22 de 22 | [`h01-despues.txt`](evidencias/salidas/h01-despues.txt) |
| H-02 antes | 3 fallan, 8 pasan | [`h02-antes.txt`](evidencias/salidas/h02-antes.txt) |
| H-02 después | 11 de 11 | [`h02-despues.txt`](evidencias/salidas/h02-despues.txt) |
| H-08 antes: sus cuatro pruebas nuevas | 4 fallan | [`h08-antes.txt`](evidencias/salidas/h08-antes.txt) |
| H-08 después | 3 suites, 26 de 26; con base de datos, 21 suites y 332 pruebas de aislamiento, plan y caja | [`h08-despues.txt`](evidencias/salidas/h08-despues.txt) |
| H-09 antes | 6 fallan, 61 pasan | [`h09-antes.txt`](evidencias/salidas/h09-antes.txt) |
| H-09 después | 5 suites, 67 de 67 | [`h09-despues.txt`](evidencias/salidas/h09-despues.txt) |
| H-09 en vivo: quitar la segunda de tres líneas | Antes, mal en 11 de 11 pantallas. Después, bien en 11 de 11 | [`quitar-una-linea.json`](evidencias/visual/quitar-una-linea.json) |
| Jest del cliente, completo, con H-09 | 283 suites, 1,801 de 1,801 | [`h09-cliente-completo.txt`](evidencias/salidas/h09-cliente-completo.txt) |
| Plantillas del cliente con la comprobación estricta | 37 errores (V-23) | [`plantillas-comprobacion-estricta.txt`](evidencias/salidas/plantillas-comprobacion-estricta.txt) |
| Reproducción aislada de H-01 | 1 de 1 (muestra «{{amount}}» después de imprimir) | [`repro-handlebars.txt`](evidencias/salidas/repro-handlebars.txt) |
| Jest de la API, suites tocadas | 5 suites, 113 de 113 | [`chk-jest-api.txt`](evidencias/salidas/chk-jest-api.txt) |
| Jest del cliente, suites tocadas | 2 suites, 13 de 13 | [`chk-jest-client.txt`](evidencias/salidas/chk-jest-client.txt) |
| `tsc` de la API | código de salida 0 | [`chk-tsc-api.txt`](evidencias/salidas/chk-tsc-api.txt) |
| `tsc` de las pruebas del cliente | código de salida 0 | [`chk-tsc-client-spec.txt`](evidencias/salidas/chk-tsc-client-spec.txt) |
| Verificador de fronteras | 1,094 frente a 1,095; sin regresiones, un par mejoró | [`chk-boundaries.txt`](evidencias/salidas/chk-boundaries.txt) |
| `verify:i18n` | «All checks passed.» | [`chk-i18n.txt`](evidencias/salidas/chk-i18n.txt) |
| Accesibilidad de formularios | «139 form components, all marking invalid fields» | [`chk-form-a11y.txt`](evidencias/salidas/chk-form-a11y.txt) |
| RLS de `document_nodes` | Activada y forzada; el rol de la aplicación sin contexto ve 0 filas | [`rls-document-nodes.txt`](evidencias/salidas/rls-document-nodes.txt) |
| Cuadre de los estados, tres ejercicios | 38 cuentas, 0 distintas; la única diferencia es C-01 | [Conta33 2026](evidencias/salidas/cuadre-conta33-2026.txt), [Conta33P 2026](evidencias/salidas/cuadre-conta33p-2026.txt), [Conta33P 2025](evidencias/salidas/cuadre-conta33p-2025.txt) |
| Informe «libro diario» de la API | 38 asientos, 2,810,622 en cada lado, en orden cronológico | [`libro-diario-api.txt`](evidencias/salidas/libro-diario-api.txt) |

**Cómo leer algunas salidas**

- **`h01-antes.txt`.** Se ejecutó solo la prueba nueva con `-t`, para demostrar que fallaba antes
  del cambio. Las 21 «skipped» son las demás pruebas de la suite, omitidas por el filtro, no
  desactivadas.
- **`chk-jest-api.txt`.** Empieza con el aviso del proyecto «No database configured». Es el aviso
  documentado para las suites que no necesitan base de datos (`jest.global-setup.cts:30`), y las
  113 pruebas se ejecutaron.
- **Las dos de `tsc`.** Se repitieron dejando constancia del código de salida, porque un `tsc` sin
  errores no imprime nada.

## 4. Límites del método

1. **Imports por expresión regular, no por el compilador.** Se siguen las rutas relativas, incluidos
   los `import('./…')` dinámicos, que es como el backend importa entre sus carpetas: entre carpetas de
   `app/` no se usan alias. Los paquetes (`@nestjs/*`, `@virtex/shared`) quedan fuera porque no son
   carpetas de `app/`. Un import armado con una variable no se vería. El único import dinámico del
   backend es de un paquete (`isolated-vm`).
2. **SQL por plantillas de texto.** Una consulta en una cadena con comillas simples o dobles, o con
   el nombre de la tabla en una variable, no se vería. Un nombre de tabla dentro de un comentario de
   SQL sí contaría. Las cifras se acercan más a un mínimo que a un máximo.
3. **Umbrales mecánicos.** Los de [05](05-matriz-por-modulo.md) son deliberadamente simples para
   que cualquiera los repita. El informe explica los casos en que el número engaña: por ejemplo,
   `ecf-xml-builder.service.ts` es largo porque el formato de la DGII lo es.
4. **Comparación con septiembre.** Solo `forwardRef` se midió con el mismo método. Las demás cifras
   se comparan en orden de magnitud.
5. **Presencia frente a visibilidad.** Un elemento puede existir en la página y estar oculto. Las
   capturas posteriores usan `isVisible()`. La línea «Lector: «Nueva carpeta» visible = 1» de
   [`shots-flow.txt`](evidencias/salidas/shots-flow.txt) es de antes de corregir la herramienta:
   ese 1 significa que el botón **estaba en el DOM**, no que se viera. La captura 06 muestra que
   estaba oculto.
6. **Contabilidad** tiene sus propios límites en [08, sección 13](08-modulo-contabilidad.md#13-límites), y la auditoría
   visual, en [09, sección 11](09-auditoria-visual.md#11-límites).

## 5. Restricciones

- Solo desarrollo. Datos `QA-`. Ningún correo ni llamada salió del equipo.
- Sin secretos ni datos personales en el repositorio: las credenciales de CI se cargan de un
  archivo fuera del repositorio y no aparecen en ninguna salida.
- Ninguna prueba se desactivó.
- Las capturas muestran solo empresas y personas `QA-`.
