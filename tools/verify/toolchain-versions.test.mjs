import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agrees, disagreements } from './toolchain-versions.mjs';

const versions = { node: '22', postgres: '16', redis: '7.0', python: '3.12' };
const problems = (path, text) => disagreements(path, text, versions).map(({ problem }) => problem);

test('a version that says less agrees when what it says is so', () => {
  assert.equal(agrees('7', '7.0'), true);
  assert.equal(agrees('7.0', '7.0'), true);
  assert.equal(agrees('7.0', '7'), true);
  assert.equal(agrees('7.4', '7.0'), false);
  assert.equal(agrees('7.4', '7'), false);
  assert.equal(agrees('17', '16'), false);
});

test('an image, a default, a package and a guide are compared with the owner', () => {
  assert.deepEqual(problems('ci.yml', '        image: redis:7.4'), ['says redis 7.4, and it is 7.0']);
  assert.deepEqual(problems('ci.yml', '        image: pgvector/pgvector:pg17'), ['says postgres 17, and it is 16']);
  assert.deepEqual(problems('Dockerfile', 'ARG NODE_VERSION=20'), ['says node 20, and it is 22']);
  assert.deepEqual(problems('docs/DEPLOYMENT.md', '| Node.js    | 20.x    | Pinned |'), ['says node 20, and it is 22']);
  assert.deepEqual(problems('requirements.lock', '# uv pip compile --python-version 3.13'), ['says python 3.13, and it is 3.12']);
  assert.deepEqual(problems('ci.yml', 'sudo apt-get install -qy postgresql-16 postgresql-16-pgvector'), []);
});

test('a number in another cell of a table is not a version', () => {
  assert.deepEqual(problems('docs/x.md', '| R-10 | Se comprueba contra PostgreSQL | 1×5 = 5 | en Redis | 2027-03-01 |'), []);
});

test('«or later» is about something else', () => {
  assert.deepEqual(problems('restore-test.sh', '# settings the older server does not know (PostgreSQL 17+)'), []);
});

test('what can read its owner does not write the number', () => {
  assert.equal(problems('deploy/terraform/services/redis.tf', '  engine_version             = "7.1"').length, 1);
  assert.equal(problems('.github/workflows/ci.yml', "          node-version: '22'").length, 1);
  assert.deepEqual(problems('.github/workflows/ci.yml', '          node-version-file: .nvmrc'), []);
});
