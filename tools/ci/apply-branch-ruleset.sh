#!/usr/bin/env bash
# Applies .github/rulesets/main.json to the repository (audit 2026-12-12, N-04): `main` only takes
# pull requests whose «CI required» check is green on their latest commit, never a force-push or a
# deletion. Needs a token with administration rights on the repository (an owner's `gh auth login`);
# the CI token cannot change its own rules, by design.
#
#   tools/ci/apply-branch-ruleset.sh [owner/repo]      # default: the current repository
#   tools/ci/apply-branch-ruleset.sh --check [owner/repo]
#
# Idempotent: updates the ruleset of the same name if it exists, creates it otherwise.
set -euo pipefail

check=false
if [ "${1:-}" = "--check" ]; then check=true; shift; fi
repo="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
here="$(cd "$(dirname "$0")/../.." && pwd)"
file="$here/.github/rulesets/main.json"
name="$(jq -r .name "$file")"

existing="$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$name\") | .id" || true)"

if $check; then
  if [ -z "$existing" ]; then
    echo "✗ $repo: ruleset «$name» is not applied." >&2
    exit 1
  fi
  enforcement="$(gh api "repos/$repo/rulesets/$existing" --jq .enforcement)"
  checks="$(gh api "repos/$repo/rulesets/$existing" --jq '[.rules[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context] | join(",")')"
  if [ "$enforcement" != "active" ] || [[ ",$checks," != *",CI required,"* ]]; then
    echo "✗ $repo: ruleset «$name» is $enforcement and requires [$checks]." >&2
    exit 1
  fi
  echo "✓ $repo: «$name» active, requires CI required."
  # The full comparison with the file: review, conversations, strict, integration, bypass (H-01).
  exec node "$here/tools/ci/verify-governance.mjs" --live "$repo"
fi

if [ -n "$existing" ]; then
  gh api -X PUT "repos/$repo/rulesets/$existing" --input "$file" >/dev/null
  echo "✓ $repo: ruleset «$name» updated (id $existing)."
else
  id="$(gh api -X POST "repos/$repo/rulesets" --input "$file" --jq .id)"
  echo "✓ $repo: ruleset «$name» created (id $id)."
fi
