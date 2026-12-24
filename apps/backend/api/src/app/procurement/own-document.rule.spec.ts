import type { EntityManager } from 'typeorm';
import { isAloneInCompany, isOwnToApprove } from './own-document.rule';

const answering = (rows: unknown[]) => ({ query: jest.fn(async () => rows) }) as unknown as Pick<EntityManager, 'query'>;
const manager = (others: number) => answering([{ count: others }]);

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

  it('counts a company with no answer as a company of one', async () => {
    expect(await isAloneInCompany(answering([]), 'org', 'ana')).toBe(true);
  });
});
