import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../../shared/permissions';
import { ReplenishmentAgentController } from './replenishment-agent.controller';

/** What each route of the agent asks: Settings › AI opens to look with `ai_usage:view`, and drew this card refused. */
describe('ReplenishmentAgentController', () => {
  const asks = (route: 'settings' | 'update' | 'run') => Reflect.getMetadata(PERMISSIONS_KEY, ReplenishmentAgentController.prototype[route]);

  it('lets whoever reads the use of AI see what the agent may do, and only its administrators change it', () => {
    expect(asks('settings')).toEqual([PERMISSIONS.AI_USAGE_VIEW]);
    expect(asks('update')).toEqual([PERMISSIONS.AI_AGENTS_MANAGE]);
  });

  it('runs it only for whoever could also create its purchase orders by hand', () => {
    expect(asks('run')).toEqual([PERMISSIONS.AI_AGENTS_MANAGE, PERMISSIONS.PROCUREMENT_MANAGE]);
  });
});
