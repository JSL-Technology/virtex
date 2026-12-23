#!/usr/bin/env bash
# Applies every .github/rulesets/*.json to the repository (audits 2026-12-12 N-04, 2026-12-18 R-04):
#   - `main` only takes pull requests whose «CI required» check is green on their latest commit, never
#     a force-push or a deletion;
#   - a version tag (`v*`, `desktop-v*`) is created by a maintainer, and nobody moves or deletes it.
# Needs a token with administration rights on the repository (an owner's `gh auth login`); the CI
# token cannot change its own rules, by design.
#
#   tools/ci/apply-rulesets.sh [owner/repo]          # default: the current repository
#   tools/ci/apply-rulesets.sh --check [owner/repo]  # only compares, changes nothing
#
# Idempotent: updates the ruleset of the same name if it exists, creates it otherwise.
set -euo pipefail

check=false
if [ "${1:-}" = "--check" ]; then check=true; shift; fi
repo="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
here="$(cd "$(dirname "$0")/../.." && pwd)"

if $check; then exec node "$here/tools/ci/verify-governance.mjs" --live "$repo"; fi

applied="$(gh api "repos/$repo/rulesets?per_page=100")"
for file in "$here"/.github/rulesets/*.json; do
  name="$(jq -r .name "$file")"
  existing="$(jq -r --arg name "$name" '.[] | select(.name == $name) | .id' <<<"$applied")"
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$repo/rulesets/$existing" --input "$file" >/dev/null
    echo "✓ $repo: ruleset «$name» updated (id $existing)."
  else
    id="$(gh api -X POST "repos/$repo/rulesets" --input "$file" --jq .id)"
    echo "✓ $repo: ruleset «$name» created (id $id)."
  fi
done
