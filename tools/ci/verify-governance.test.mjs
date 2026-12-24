// Negative tests for tools/ci/verify-governance.mjs (audit 2026-12-13, H-01): each weakening of the
// rule must be caught, or the governance check proves nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as jsYaml from 'js-yaml';

const yaml = { load: jsYaml.load ?? jsYaml.default?.load };
import { fixedTagsProblems, rulesetProblems, tagCreationProblems, workflowProblems } from './verify-governance.mjs';

const ruleset = (file = 'main.json') => JSON.parse(readFileSync(new URL(`../../.github/rulesets/${file}`, import.meta.url), 'utf8'));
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

const tagWeakenings = {
  'evaluate mode': (r) => (r.enforcement = 'evaluate'),
  'a rule for branches': (r) => (r.target = 'branch'),
  'the desktop versions left out': (r) => (r.conditions.ref_name.include = ['refs/tags/v*']),
  'some versions excluded': (r) => r.conditions.ref_name.exclude.push('refs/tags/v0*'),
};
const fixedWeakenings = {
  ...tagWeakenings,
  'someone who may move one': (r) => r.bypass_actors.push({ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }),
  'deletion allowed': (r) => (r.rules = r.rules.filter((x) => x.type !== 'deletion')),
  'moving allowed': (r) => (r.rules = r.rules.filter((x) => x.type !== 'update')),
  'force-push allowed': (r) => (r.rules = r.rules.filter((x) => x.type !== 'non_fast_forward')),
};
const creationWeakenings = {
  ...tagWeakenings,
  'anyone may create one': (r) => (r.rules = []),
  'whoever can write may create one': (r) => r.bypass_actors.push({ actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' }),
  'an app may create one': (r) => r.bypass_actors.push({ actor_id: 5, actor_type: 'Integration', bypass_mode: 'always' }),
};
for (const [file, problems, cases] of [
  ['version-tags.json', fixedTagsProblems, fixedWeakenings],
  ['version-tag-creation.json', tagCreationProblems, creationWeakenings],
]) {
  test(`${file} passes`, () => assert.deepEqual(problems(ruleset(file)), []));
  for (const [name, weaken] of Object.entries(cases)) {
    test(`${file} catches: ${name}`, () => {
      const r = ruleset(file);
      weaken(r);
      assert.notDeepEqual(problems(r), []);
    });
  }
}

test('catches an action that is not pinned to a commit', () => {
  const loose = { file: 'loose.yml', doc: { on: { push: null }, jobs: { a: { 'runs-on': 'x', steps: [{ uses: 'actions/checkout@v7' }, { uses: './local' }] } } } };
  assert.match(workflowProblems([ci(), loose]).join(), /loose\.yml: actions\/checkout@v7 not pinned/);
});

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
