#!/usr/bin/env node
/**
 * Governance of `main` and of the version tags (audits 2026-12-13 H-01, 2026-12-18 R-04).
 *
 * Static checks (every pull request, no credentials):
 *   - `.github/rulesets/main.json` asks for everything the rule promises: no deletion and no
 *     force-push; a pull request with an approval of its latest push, stale approvals dismissed and
 *     every conversation resolved; «CI required» green on the exact commit (strict), reported by
 *     GitHub Actions itself (integration 15368, so no other app or commit status can stand in for
 *     it); CodeQL; and nobody allowed to bypass any of it.
 *   - `.github/rulesets/version-tags.json` and `version-tag-creation.json`: a `v*` or `desktop-v*` tag
 *     is what publishes, so only a maintainer creates one and nobody, not even them, moves or deletes
 *     it. A tag that could be moved would put a published version's name on other code.
 *   - «CI required» is produced by exactly one job, in ci.yml. A second workflow defining a job of
 *     that name could otherwise turn the check green on its own; the job always runs, needs every
 *     other job of ci.yml, and fails on anything that is not a success (skipped and cancelled too).
 *   - No workflow runs untrusted pull-request code with the repository's secrets
 *     (`pull_request_target` checking out the head).
 *   - Every third-party action is pinned to a commit: a tag can be moved to other code.
 *
 * Live check (`--live`, needs a token that can read the repository's rules):
 *   - each ruleset is applied on GitHub, active, and requires what its file requires;
 *   - the effective rules GitHub reports for the default branch include them.
 *   It never changes anything: applying the ruleset is an administrator's act
 *   (tools/ci/apply-rulesets.sh).
 *
 *   node tools/ci/verify-governance.mjs                 # static
 *   node tools/ci/verify-governance.mjs --live [owner/repo]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as jsYaml from 'js-yaml';

const yaml = { load: jsYaml.load ?? jsYaml.default?.load };

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RULESETS = join(root, '.github', 'rulesets');
const WORKFLOWS = join(root, '.github', 'workflows');
const REQUIRED_CHECK = 'CI required';
const GITHUB_ACTIONS_APP = 15368;

const failures = [];
const passes = [];
const check = (ok, label, detail = '') => (ok ? passes : failures).push(detail ? `${label} — ${detail}` : label);

// ── The ruleset, as written ──────────────────────────────────────────────────────────────────

export function rulesetProblems(ruleset) {
  const problems = [];
  const rule = (type) => (ruleset.rules ?? []).find((r) => r.type === type);
  if (ruleset.enforcement !== 'active') problems.push(`enforcement is «${ruleset.enforcement}», not «active»`);
  if (ruleset.target !== 'branch') problems.push('target is not a branch');
  if (!(ruleset.conditions?.ref_name?.include ?? []).some((ref) => ref === '~DEFAULT_BRANCH' || ref === 'refs/heads/main')) {
    problems.push('does not apply to the default branch');
  }
  if ((ruleset.bypass_actors ?? []).length > 0) problems.push(`has ${ruleset.bypass_actors.length} bypass actor(s): nobody may skip the rules`);
  if (!rule('deletion')) problems.push('does not forbid deleting main');
  if (!rule('non_fast_forward')) problems.push('does not forbid force-pushing main');
  const pr = rule('pull_request')?.parameters;
  if (!pr) problems.push('does not require a pull request');
  else {
    if (!(pr.required_approving_review_count >= 1)) problems.push('requires no approving review');
    if (pr.dismiss_stale_reviews_on_push !== true) problems.push('keeps approvals given before the last push');
    if (pr.require_last_push_approval !== true) problems.push('lets the author of the last push approve their own change');
    if (pr.required_review_thread_resolution !== true) problems.push('does not require conversations to be resolved');
  }
  const status = rule('required_status_checks')?.parameters;
  if (!status) problems.push('requires no status check');
  else {
    if (status.strict_required_status_checks_policy !== true) problems.push('accepts a check that passed on an older base (not strict)');
    if (status.do_not_enforce_on_create === true) problems.push('skips the checks when the branch is created');
    const ci = (status.required_status_checks ?? []).find((c) => c.context === REQUIRED_CHECK);
    if (!ci) problems.push(`does not require «${REQUIRED_CHECK}»`);
    else if (ci.integration_id !== GITHUB_ACTIONS_APP) {
      problems.push(`«${REQUIRED_CHECK}» is not pinned to GitHub Actions (integration ${GITHUB_ACTIONS_APP}): any app or commit status could report it`);
    }
  }
  if (!rule('code_scanning')) problems.push('does not require code scanning');
  return problems;
}

/** What publishes: the images, and the desktop application. */
export const VERSION_TAGS = ['refs/tags/v*', 'refs/tags/desktop-v*'];
/** GitHub's own role ids: who may publish a version. */
const MAINTAINERS = { 2: 'maintain', 5: 'admin' };

function tagProblems(ruleset) {
  const problems = [];
  if (ruleset.enforcement !== 'active') problems.push(`enforcement is «${ruleset.enforcement}», not «active»`);
  if (ruleset.target !== 'tag') problems.push('target is not a tag');
  const { include = [], exclude = [] } = ruleset.conditions?.ref_name ?? {};
  const missing = VERSION_TAGS.filter((ref) => !include.includes(ref) && !include.includes('~ALL'));
  if (missing.length) problems.push(`does not apply to ${missing.join(', ')}`);
  if (exclude.length) problems.push(`leaves out ${exclude.join(', ')}`);
  return problems;
}

/** A published version stays what it was. */
export function fixedTagsProblems(ruleset) {
  const problems = tagProblems(ruleset);
  const types = (ruleset.rules ?? []).map((rule) => rule.type);
  if ((ruleset.bypass_actors ?? []).length > 0) problems.push('has bypass actors: nobody may move or delete a version');
  for (const [type, what] of [['deletion', 'deleting'], ['update', 'moving'], ['non_fast_forward', 'force-pushing']]) {
    if (!types.includes(type)) problems.push(`does not forbid ${what} a version tag`);
  }
  return problems;
}

/** Only a maintainer publishes one. */
export function tagCreationProblems(ruleset) {
  const problems = tagProblems(ruleset);
  if (!(ruleset.rules ?? []).some((rule) => rule.type === 'creation')) problems.push('does not restrict who creates a version tag');
  const outsiders = (ruleset.bypass_actors ?? []).filter((actor) => actor.actor_type !== 'RepositoryRole' || !MAINTAINERS[actor.actor_id]);
  if (outsiders.length) problems.push(`lets ${outsiders.map((a) => `${a.actor_type} ${a.actor_id}`).join(', ')} create one, who is not a maintainer`);
  return problems;
}

const RULES = [
  { file: 'main.json', problems: rulesetProblems, promises: 'requires CI, review, resolved conversations, no force-push, no deletion, no bypass' },
  { file: 'version-tags.json', problems: fixedTagsProblems, promises: 'nobody moves or deletes a version tag' },
  { file: 'version-tag-creation.json', problems: tagCreationProblems, promises: 'only a maintainer creates a version tag' },
];

// ── The workflows ────────────────────────────────────────────────────────────────────────────

function workflows() {
  return readdirSync(WORKFLOWS)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => ({ file, doc: yaml.load(readFileSync(join(WORKFLOWS, file), 'utf8')) ?? {} }));
}

const triggersOf = (doc) => {
  const on = doc.on ?? doc[true]; // YAML 1.1 reads a bare `on` as true
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((t) => [t, null]));
  return on ?? {};
};

export function workflowProblems(all) {
  const problems = [];
  const producers = [];
  for (const { file, doc } of all) {
    for (const [key, job] of Object.entries(doc.jobs ?? {})) {
      if ((job?.name ?? key) === REQUIRED_CHECK) producers.push({ file, key, job });
    }
    const triggers = triggersOf(doc);
    if ('pull_request_target' in triggers) {
      const text = JSON.stringify(doc.jobs ?? {});
      if (/github\.event\.pull_request\.head|head_ref|refs\/pull\//.test(text)) {
        problems.push(`${file}: pull_request_target checks out the pull request's code with the repository's secrets`);
      }
    }
  }
  for (const { file, doc } of all) {
    const steps = Object.values(doc.jobs ?? {}).flatMap((job) => [job?.uses, ...(job?.steps ?? []).map((step) => step.uses)]);
    const loose = [...new Set(steps.filter((uses) => uses && !uses.startsWith('./') && !/@[0-9a-f]{40}$/.test(uses)))];
    if (loose.length) problems.push(`${file}: ${loose.join(', ')} not pinned to a commit`);
  }
  if (producers.length !== 1) {
    problems.push(`«${REQUIRED_CHECK}» is produced by ${producers.length} job(s) (${producers.map((p) => `${p.file}:${p.key}`).join(', ') || 'none'}); it must be exactly one, in ci.yml`);
    return problems;
  }
  const [{ file, key, job }] = producers;
  if (file !== 'ci.yml') problems.push(`«${REQUIRED_CHECK}» comes from ${file}, not ci.yml`);
  const ci = all.find((w) => w.file === file).doc;
  const triggers = triggersOf(ci);
  if (!('pull_request' in triggers)) problems.push(`${file} does not run on pull requests`);
  if (!/always\(\)/.test(String(job.if ?? ''))) problems.push(`${file}:${key} does not always run: a failed dependency would leave it skipped`);
  const needs = new Set([].concat(job.needs ?? []));
  const others = Object.keys(ci.jobs).filter((k) => k !== key);
  const ungated = others.filter((k) => !needs.has(k));
  if (ungated.length) problems.push(`${file}:${key} does not need ${ungated.join(', ')}: those jobs could fail and the check stay green`);
  const script = (job.steps ?? []).map((s) => s.run ?? '').join('\n');
  if (!/select\(\.value\.result != "success"\)/.test(script)) {
    problems.push(`${file}:${key} does not fail on every result other than success (skipped and cancelled included)`);
  }
  return problems;
}

// ── Live ─────────────────────────────────────────────────────────────────────────────────────

function gh(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}

function live(repo, rules) {
  let applied;
  try {
    applied = gh(`repos/${repo}/rulesets?includes_parents=true&per_page=100`);
  } catch (error) {
    check(false, 'live: could not read the repository rulesets', String(error.stderr ?? error.message).trim());
    return;
  }
  for (const { name, problems, promises } of rules) {
    const summary = applied.find((r) => r.name === name);
    check(Boolean(summary), `live: ruleset «${name}» is applied on ${repo}`, summary ? `id ${summary.id}` : `${applied.length} ruleset(s), none with that name`);
    if (!summary) continue;
    const found = problems(gh(`repos/${repo}/rulesets/${summary.id}`));
    check(found.length === 0, `live: ${promises}`, found.join('; '));
  }
  const effective = gh(`repos/${repo}/rules/branches/main`);
  const types = new Set(effective.map((r) => r.type));
  const missing = ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks'].filter((t) => !types.has(t));
  check(missing.length === 0, 'live: GitHub enforces the rules on main', missing.length ? `missing: ${missing.join(', ')}` : '');
}

// ── Main ─────────────────────────────────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);
  const rules = RULES.map((rule) => ({ ...rule, ruleset: JSON.parse(readFileSync(join(RULESETS, rule.file), 'utf8')) }));
  for (const { file, problems, promises, ruleset } of rules) {
    const found = problems(ruleset);
    check(found.length === 0, `.github/rulesets/${file}: ${promises}`, found.join('; '));
  }
  // apply-rulesets.sh applies every file of the folder: one nobody checks would be applied unseen.
  const unchecked = readdirSync(RULESETS).filter((file) => !RULES.some((rule) => rule.file === file));
  check(unchecked.length === 0, 'every ruleset file has its check', unchecked.join(', '));
  const wp = workflowProblems(workflows());
  check(wp.length === 0, `«${REQUIRED_CHECK}» is one job of ci.yml, always runs, gates every job; no unsafe pull_request_target; actions pinned`, wp.join('; '));
  if (args[0] === '--live') {
    const repo = args[1] ?? process.env.GITHUB_REPOSITORY;
    if (!repo) throw new Error('--live needs owner/repo or GITHUB_REPOSITORY');
    live(repo, rules.map(({ ruleset, ...rule }) => ({ ...rule, name: ruleset.name })));
  }
  for (const line of passes) console.log(`✓ ${line}`);
  for (const line of failures) console.error(`✗ ${line}`);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
