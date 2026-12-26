import { Logger } from '@nestjs/common';
import type { OrganizationContract } from '@virtex/shared/types';
import { SessionCompanyFacts, SessionContributor, SessionContributorRegistry } from './session-contributor.contract';

/** The session's facts come from their owners, through one registry, without Identity knowing them (ARQ-07). */
describe('SessionContributorRegistry', () => {
  const company = (id: string): OrganizationContract => ({ id, legalName: `QA ${id}`, slug: id }) as OrganizationContract;
  const contributor = (name: string, answer: (ids: readonly string[]) => Promise<ReadonlyMap<string, SessionCompanyFacts>>) => {
    const contribute = jest.fn(answer);
    return { contributorName: name, contribute } satisfies SessionContributor;
  };

  afterEach(() => jest.restoreAllMocks());

  it('asks each contributor once, with each company once, and writes the answer on every copy', async () => {
    const registry = new SessionContributorRegistry();
    const plan = contributor('plan', async (ids) => new Map(ids.map((id) => [id, { features: id === 'a' ? ['ai_assistant'] : [] }])));
    registry.register(plan);
    const [first, again, other] = [company('a'), company('a'), company('b')];

    await registry.compose([first, again, other]);

    expect(plan.contribute).toHaveBeenCalledTimes(1);
    expect(plan.contribute.mock.calls[0][0]).toEqual(['a', 'b']);
    expect([first.features, again.features, other.features]).toEqual([['ai_assistant'], ['ai_assistant'], []]);
  });

  it('a contributor that fails leaves its fields absent and the others still answer', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const registry = new SessionContributorRegistry();
    registry.register(contributor('down', async () => Promise.reject(new Error('redis down'))));
    registry.register(contributor('access', async (ids) => new Map(ids.map((id) => [id, { availability: { available: true } }]))));
    const served = company('a');

    await expect(registry.compose([served])).resolves.toBeUndefined();

    expect(served.features).toBeUndefined();
    expect(served.availability).toEqual({ available: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('«down» failed: redis down'));
  });

  it('registers each contributor once, however often its module initialises', () => {
    const registry = new SessionContributorRegistry();
    const plan = contributor('plan', async () => new Map());
    registry.register(plan);
    registry.register(plan);
    expect(registry.registeredNames).toEqual(['plan']);
  });

  it('asks nobody when the response holds no company', async () => {
    const registry = new SessionContributorRegistry();
    const plan = contributor('plan', async () => new Map());
    registry.register(plan);
    await registry.compose([]);
    expect(plan.contribute).not.toHaveBeenCalled();
  });
});
