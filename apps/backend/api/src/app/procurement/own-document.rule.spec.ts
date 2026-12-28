import type { EntityManager } from 'typeorm';
import { answerMembers } from '../roles/contracts/testing/company-members.double';
import { isAloneInCompany, isOwnToApprove } from './own-document.rule';

const manager = (others: number) =>
  ({
    query: jest.fn(answerMembers(['ana', ...Array.from({ length: others }, (_, i) => `otra-${i}`)].map((id) => ({ id })))),
  }) as unknown as Pick<EntityManager, 'query'>;

describe('approving your own document', () => {
  it('is refused while the company has someone else to ask', async () => {
    expect(await isOwnToApprove(manager(2), 'org', 'ana', 'ana')).toBe(true);
  });

  it('is allowed in a company of one: there is nobody else', async () => {
    expect(await isOwnToApprove(manager(0), 'org', 'ana', 'ana')).toBe(false);
  });

  it("never applies to somebody else's document, nor to one nobody signed, and asks nothing for it", async () => {
    const db = manager(2);
    expect(await isOwnToApprove(db, 'org', 'ana', 'luis')).toBe(false);
    expect(await isOwnToApprove(db, 'org', null, 'luis')).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('knows whether somebody else works here', async () => {
    expect(await isAloneInCompany(manager(0), 'org', 'ana')).toBe(true);
    expect(await isAloneInCompany(manager(1), 'org', 'ana')).toBe(false);
  });
});
