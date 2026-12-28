#!/usr/bin/env bash
# What is checked of deploy/ without an AWS account. CI runs it in every change (`ci.yml`, job
# `infrastructure`); on a machine of one's own, with Docker and the repository's dependencies:
#
#   bash tools/ci/infrastructure.sh
#
# Each tool is an image named by its digest, so that it is the same one everywhere.
set -euo pipefail

TERRAFORM='hashicorp/terraform@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f' # 1.17.3
CHECKOV='bridgecrew/checkov@sha256:acd111fb24e3d81856817aa2fbd113f39f0d40fcc895fb7670e5421731a053bc'     # 3.4.15
PROMETHEUS='prom/prometheus@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996'     # 3.5.0
ALERTMANAGER='prom/alertmanager@sha256:27c475db5fb156cab31d5c18a4251ac7ed567746a2483ff264516437a39b15ba' # 0.28.1

cd "$(dirname "$0")/../.."
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
mkdir "$work/providers"

group() { echo "${GITHUB_ACTIONS:+::group::}$1"; }
endgroup() { [ -z "${GITHUB_ACTIONS:-}" ] || echo '::endgroup::'; }
# As whoever runs this. What it writes goes to the work folder, and leaves nothing in the repository.
run() { docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/repo" -v "$work:/work" "$@"; }
# shellcheck disable=SC2086 # The options are several words on purpose.
terraform() { run ${TERRAFORM_DOCKER_OPTIONS:-} -w /repo/deploy/terraform -e HOME=/work -e TF_IN_AUTOMATION=1 -e TF_PLUGIN_CACHE_DIR=/work/providers -e TF_DATA_DIR="/work/data-${stack:-none}" "$TERRAFORM" "$@"; }

group 'Format'
terraform fmt -check -recursive
endgroup

for stack in bootstrap foundation services edge; do
  group "$stack"
  # With the lock file as it is: a provider nobody reviewed does not come in here.
  terraform -chdir="$stack" init -backend=false -input=false -lockfile=readonly >"$work/init.txt" || { cat "$work/init.txt"; exit 1; }
  terraform -chdir="$stack" validate
  case "$stack" in
    bootstrap) ;;
    services)
      terraform -chdir="$stack" test
      # The same run again as data: the plan carries what each container would receive.
      terraform -chdir="$stack" test -json -verbose >"$work/services.jsonl"
      npm run -s verify:infrastructure-environment -- "$work/services.jsonl"
      ;;
    *) terraform -chdir="$stack" test ;;
  esac
  endgroup
done

group 'Known misconfigurations'
run --network none -w /repo/deploy/terraform -e HOME=/work "$CHECKOV" --directory . --framework terraform \
  --skip-download --quiet --compact
endgroup

group 'Alerts'
(cd deploy/monitoring && ls ./*-alerts.yml ./*-alerts.test.yml) >"$work/rules.txt"
for rules in $(grep -v test "$work/rules.txt"); do
  # Rules nobody tried say nothing the day they are needed.
  grep -qxF "${rules%.yml}.test.yml" "$work/rules.txt" || { echo "deploy/monitoring/$rules has no ${rules%.yml}.test.yml"; exit 1; }
  run --network none -w /repo/deploy/monitoring --entrypoint promtool "$PROMETHEUS" check rules "$rules"
  run --network none -w /repo/deploy/monitoring --entrypoint promtool "$PROMETHEUS" test rules "${rules%.yml}.test.yml"
done
node -e "
  const { readFileSync, writeFileSync } = require('node:fs');
  for (const line of readFileSync(process.argv[1], 'utf8').split('\n')) {
    if (!line.includes('\"test_plan\"')) continue;
    const change = JSON.parse(line).test_plan.resource_changes.find((one) => one.type === 'aws_prometheus_alert_manager_definition');
    // The service keeps Alertmanager's own file inside one of its own, as a block of text.
    const text = change.change.after.definition.split('\n').slice(1).map((one) => one.replace(/^  /, '')).join('\n');
    writeFileSync(process.argv[2], text);
    break;
  }
" "$work/services.jsonl" "$work/alertmanager.yml"
run --network none --entrypoint amtool "$ALERTMANAGER" check-config /work/alertmanager.yml
endgroup
