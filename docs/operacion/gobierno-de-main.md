# Gobierno de `main` (auditoría 2026-12-13, H-01)

## 1. Estado verificado en GitHub (2026-12-13)

Consultado con la API de GitHub; no se infiere del repositorio.

| Consulta | Resultado |
|---|---|
| `GET repos/JSL-Technology/virtex/branches/main` | `protected: false` |
| `GET repos/JSL-Technology/virtex/rulesets?includes_parents=true` | `[]`: ningún ruleset aplicado |
| `GET repos/JSL-Technology/virtex/rules/branches/main` | `[]`: GitHub no aplica ninguna regla a `main` |

**`main` NO está protegida hoy.** `.github/rulesets/main.json` existe como archivo, pero nunca se
aplicó. Mientras tanto, el workflow `merge-discipline.yml` solo actúa como testigo: detecta una
fusión sin CI verde **después** de que ocurre, y no la impide.

## 2. Qué exige la regla (`.github/rulesets/main.json`)

| Exigencia | Regla |
|---|---|
| No borrar `main` | `deletion` |
| No hacer force-push | `non_fast_forward` |
| Cambios solo por pull request | `pull_request` |
| Al menos 1 aprobación, y no del autor del último push | `required_approving_review_count: 1`, `require_last_push_approval: true` |
| Una aprobación anterior a un push nuevo deja de valer | `dismiss_stale_reviews_on_push: true` |
| Conversaciones resueltas | `required_review_thread_resolution: true` |
| «CI required» en verde sobre el commit exacto, con la base al día | `required_status_checks`, `strict_required_status_checks_policy: true` |
| El check lo emite GitHub Actions y no otra app ni un commit status | `integration_id: 15368` |
| CodeQL sin alertas altas | `code_scanning` |
| Nadie puede saltarse las reglas | `bypass_actors: []` |

**Checks críticos.** El único check requerido es «CI required», el job `ci-required` de `ci.yml`.
Corre siempre (`if: always()`) y espera a todos los jobs de `ci.yml`. Falla ante cualquier resultado
distinto de `success`, incluidos `skipped` y `cancelled`, así que basta con exigir ese check.

**Workflows alternativos o obsoletos.** Un PR podría añadir un workflow con un job llamado
«CI required» que pasara siempre. El verificador (§3) exige que ese nombre lo produzca exactamente
un job, el de `ci.yml`. Fijar el check a la app de GitHub Actions impide que lo reporte otra app,
pero no otro workflow. Por eso hacen falta además dos protecciones:

- la revisión obligatoria;
- el verificador, que es parte del propio «CI required»: un PR que añade un impostor hace fallar
  al job legítimo.

**Revisiones.** El repositorio tiene varios contribuidores humanos, así que una aprobación ajena es
viable. Sigue pendiente un `CODEOWNERS` para `.github/`, `tools/ci/` y `apps/backend/api/src/app/database/migrations/`.
No se creó porque los responsables los designa la organización (§5).

## 3. Verificación automática

| Qué | Dónde | Cuándo |
|---|---|---|
| Estática: el archivo exige todo lo anterior, «CI required» es un solo job que lo condiciona todo y no hay `pull_request_target` inseguro | `npm run verify:governance`, paso de `ci.yml` | Cada PR y cada push |
| Tests negativos: 12 debilitamientos del ruleset y 4 de los workflows; cada uno debe detectarse | `tools/ci/verify-governance.test.mjs` | Cada PR |
| En vivo: el ruleset está aplicado, activo y exige lo mismo que el archivo | `.github/workflows/governance.yml` (`--live`) | Diario, en cada push a `main` y bajo demanda. Abre una issue `governance` mientras haya diferencias. Nunca cambia una regla. |

## 4. Acción administrativa PENDIENTE (no realizada)

La misión prohíbe modificar configuraciones administrativas externas sin autorización. Por eso este
cambio **no se aplicó**. Un administrador del repositorio debe ejecutar, con su propia sesión de
`gh` (`gh auth login`):

```bash
tools/ci/apply-branch-ruleset.sh JSL-Technology/virtex          # crea o actualiza el ruleset
tools/ci/apply-branch-ruleset.sh --check JSL-Technology/virtex  # comprueba que quedó activo
node tools/ci/verify-governance.mjs --live JSL-Technology/virtex   # verificación completa
```

La alternativa es la interfaz web: *Settings → Rules → Rulesets → New ruleset → Import a ruleset*,
eligiendo `.github/rulesets/main.json`.

Hasta que `governance.yml` pase en verde, **no debe afirmarse que `main` esté protegida.**

## 5. Pendiente de decisión de la organización

- `CODEOWNERS` con los responsables de `.github/`, `tools/ci/`, migraciones y `einvoicing/`.
  Cuando exista, activar `require_code_owner_review: true`.
- Si se prefiere un equipo de liberación con bypass de emergencia, debe figurar en `bypass_actors`
  con `bypass_mode: "pull_request"`, nunca `always`. El verificador hoy exige cero actores y habría
  que ajustarlo a esa decisión.

## 6. Procedimiento de excepción de emergencia

Solo aplica a un incidente de producción que exija un cambio en `main` y que no pueda esperar a una
revisión. Ejemplos: una fuga de datos activa, o la emisión fiscal detenida para todos los inquilinos.

1. **Declarar el incidente.** Abrir una issue con la etiqueta `emergency-change` que diga qué falla,
   el impacto y por qué no puede esperar. Sin issue no hay excepción.
2. **Seguir usando un PR.** Aunque haya prisa, el cambio va en un PR que enlaza la issue. «CI required»
   debe estar en verde: no se exime nunca, porque un cambio sin CI en mitad de un incidente suele
   crear un segundo incidente.
3. **Revisión síncrona.** Una segunda persona aprueba en el momento, por llamada o chat; la regla de
   aprobación no se desactiva. Si de verdad no hay una segunda persona disponible:
   - un administrador cambia el ruleset a `enforcement: "evaluate"` **solo durante la fusión**;
   - lo devuelve a `active` inmediatamente después;
   - deja ambos cambios, con hora y autor, en la issue.

   `governance.yml` lo detectará y abrirá una issue `governance`: es lo esperado.
4. **Nunca** se hace force-push a `main` ni se borra la rama, ni siquiera en emergencia.
5. **Revisión posterior en 24 horas.** Hay que:
   - revisar el cambio con un PR de seguimiento, que también es revisión, si hace falta;
   - comprobar que `governance.yml` vuelve a verde;
   - cerrar la issue con una nota de causa raíz.
6. Las issues `merge-discipline` y `governance` abiertas durante la excepción se cierran enlazando la
   issue `emergency-change`. No se borran.
