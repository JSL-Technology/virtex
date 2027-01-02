import assert from 'node:assert/strict';
import test from 'node:test';
import { unscopedLookupsIn } from './tenant-scope-guard.mjs';

const lines = (source) => [...unscopedLookupsIn(source)].map((index) => index + 1);

test('a lookup by id alone is unscoped even when the next method names the tenant', () => {
  // The shape `setOnlineStatus` had: it passed while 40 lines after it were read as the call.
  const source = [
    'class S {',
    '  async online(userId: string) {',
    '    const user = await this.userRepository.findOneBy({ id: userId });',
    '    return user;',
    '  }',
    '  async other(user: User) {',
    '    return this.orgRepository.findOneBy({ id: user.organizationId });',
    '  }',
    '}',
  ].join('\n');
  assert.deepEqual(lines(source), [3]);
});

test('the tenant inside the same call scopes it, in either spelling and over several lines', () => {
  const source = [
    'repo.findOne({ where: { id, organizationId } });',
    'repo.findOneBy({ id: orgId, organization_id: orgId });',
    'repo.findOne({',
    '  where: {',
    '    id: invoiceId,',
    '    organizationId: org,',
    '  },',
    '});',
    // The company's own row: its id is the tenant.
    'organizations.findOneBy({ id: organizationId });',
  ].join('\n');
  assert.deepEqual(lines(source), []);
});

test('a comment or the receiver naming the tenant does not scope the lookup', () => {
  const source = [
    'repo.findOne({ where: { id /* organizationId checked later */ } });',
    'this.tenantRepository.findOneBy({ id });',
    'repo.findOneOrFail({',
    '  // the caller already checked organizationId',
    '  where: { id: requestId },',
    '});',
  ].join('\n');
  assert.deepEqual(lines(source), [1, 2, 3]);
});

test('reports the line of the method name, where the allow marker is looked for', () => {
  const source = ['const row = await this.repository', '  .findOneByOrFail({ id });'].join('\n');
  assert.deepEqual(lines(source), [2]);
});

test('a lookup by something other than the id alone is not this rule', () => {
  const source = [
    "repo.findOneBy({ email: 'a@b.c' });",
    'repo.findOne({ where: { id, status: Status.ACTIVE } });',
    'repo.find();',
  ].join('\n');
  assert.deepEqual(lines(source), []);
});
