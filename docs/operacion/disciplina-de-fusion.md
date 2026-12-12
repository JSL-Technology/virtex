# Disciplina de fusión: `main` solo con CI verde

> Cierra el hallazgo **N-04** de la auditoría independiente del 12-dic-2026. Tres fusiones entraron a `main` con el CI en curso o en rojo: el PR #197, el PR #199 y otra que detectó la auditoría interna del 7-nov.

## Las tres piezas

| Pieza | Archivo | Qué hace |
|---|---|---|
| Un solo check obligatorio | `.github/workflows/ci.yml`, job `ci-required` («CI required») | Pasa a verde solo cuando todos los jobs del CI terminan en `success`. Si un job se cancela o se salta, el check queda en rojo. La regla de la rama nombra solo este check, así que renombrar un job no la deja sin efecto. |
| La regla de la rama | `.github/rulesets/main.json` + `tools/ci/apply-branch-ruleset.sh` | Exige que todo cambio en `main` llegue por pull request, con «CI required» en verde sobre su último commit y la rama al día (`strict`). Impide el *force-push* y el borrado de `main`. Nadie puede saltársela. |
| El testigo | `.github/workflows/merge-discipline.yml` | Se ejecuta en cada *push* a `main`. Si el commit no llegó por un PR, o el PR se fusionó sin «CI required» en verde, el job falla y abre un *issue* con la etiqueta `merge-discipline`. Así queda constancia aunque la regla no esté aplicada. |

## Aplicar la regla (una vez, como propietario del repositorio)

El token del CI no puede cambiar las reglas de su propio repositorio, y así debe ser. Lo hace una persona con permisos de administración:

```bash
gh auth login                      # con una cuenta de propietario
tools/ci/apply-branch-ruleset.sh   # crea o actualiza el ruleset «main: CI verde y revisión antes de fusionar»
tools/ci/apply-branch-ruleset.sh --check
```

Alternativa desde la web: *Settings → Rules → Rulesets → New ruleset → Import a ruleset* con `.github/rulesets/main.json`.

Con un segundo desarrollador en el equipo, sube `required_approving_review_count` a 1 en el JSON y vuelve a ejecutar el script. Hoy está en 0 para que una sola persona pueda fusionar, aunque siempre con el CI en verde.

## Si el testigo abre un *issue*

1. Revisa el CI de ese commit en `main`.
2. Si está en rojo, corrígelo o revierte en un PR nuevo, que también pasará por el CI.
3. Cierra el *issue* con el enlace al PR que lo resolvió.
