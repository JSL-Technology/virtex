import { INTEGRATION_EVENTS, PUBLIC_API_SCOPES } from '@virtex/shared/types';
import type { Permission } from './index';

export { PUBLIC_API_SCOPES, type PublicApiScope } from '@virtex/shared/types';

/** Compiles only while each of those words is a permission there is. */
void ([...PUBLIC_API_SCOPES, ...Object.values(INTEGRATION_EVENTS)] satisfies Permission[]);
