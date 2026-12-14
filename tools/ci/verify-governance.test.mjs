// Negative tests for tools/ci/verify-governance.mjs (audit 2026-12-13, H-01): each weakening of the
// rule must be caught, or the governance check proves nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as jsYaml from 'js-yaml';

const yaml = { load: jsYaml.load ?? jsYaml.default?.load };
import { rulesetProblems, workflowProblems } from './verify-governance.mjs';

const ruleset = () => JSON.parse(readFileSync(new URL('../../.github/rulesets/main.json', import.meta.url), 'utf8'));
const ci = () => ({ file: 'ci.yml', doc: yaml.load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')) });
const rule = (r, type) => r.rules.find((x) => x.type === type);

test('the ruleset in the repository passes', () => assert.deepEqual(rulesetProblems(ruleset()), []));
test('ci.yml passes', () => assert.deepEqual(workflowProblems([ci()]), []));

const weakenings = {
  'a bypass actor': (r) => r.bypass_actors.push({ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }),
  'evaluate mode': (r) => (r.enforcement = 'evaluate'),
  'force-push allowed': (r) => (r.rules = r.rules.filter((x) => x.type !== 'non_fast_forward')),
  'deletion allowed': (r) => (r.rules = r.rules.filter((x) => x.type !== 'deletion')),
  'no review': (r) => (rule(r, 'pull_request').parameters.required_approving_review_count = 0),
  'self-approval of the last push': (r) => (rule(r, 'pull_request').parameters.require_last_push_approval = false),
  'stale approvals kept': (r) => (rule(r, 'pull_request').parameters.dismiss_stale_reviews_on_push = false),
  'conversations unresolved': (r) => (rule(r, 'pull_request').parameters.required_review_thread_resolution = false),
  'check on an older base': (r) => (rule(r, 'required_status_checks').parameters.strict_required_status_checks_policy = false),
  'check from any app': (r) => delete rule(r, 'required_status_checks').parameters.required_status_checks[0].integration_id,
  'another check name': (r) => (rule(r, 'required_status_checks').parameters.required_status_checks[0].context = 'build'),
  'no code scanning': (r) => (r.rules = r.rules.filter((x) => x.type !== 'code_scanning')),
};
for (const [name, weaken] of Object.entries(weakenings)) {
  test(`catches: ${name}`, () => {
    const r = ruleset();
    weaken(r);
    assert.notDeepEqual(rulesetProblems(r), []);
  });
}

test('catches a second workflow that produces «CI required»', () => {
  const impostor = { file: 'shortcut.yml', doc: { on: { pull_request: null }, jobs: { fake: { name: 'CI required', 'runs-on': 'x', steps: [{ run: 'true' }] } } } };
  assert.match(workflowProblems([ci(), impostor]).join(), /produced by 2 job/);
});

test('catches a job of ci.yml that «CI required» does not wait for', () => {
  const w = ci();
  w.doc.jobs.extra = { 'runs-on': 'x', steps: [{ run: 'false' }] };
  assert.match(workflowProblems([w]).join(), /does not need extra/);
});

test('catches «CI required» that does not always run', () => {
  const w = ci();
  delete w.doc.jobs['ci-required'].if;
  assert.match(workflowProblems([w]).join(), /does not always run/);
});

test('catches pull_request_target running the pull request code', () => {
  const unsafe = {
    file: 'unsafe.yml',
    doc: { on: { pull_request_target: null }, jobs: { a: { 'runs-on': 'x', steps: [{ uses: 'actions/checkout@v4', with: { ref: '${{ github.event.pull_request.head.sha }}' } }] } } },
  };
  assert.match(workflowProblems([ci(), unsafe]).join(), /pull_request_target/);
});
