import { asDestination } from './destinations.contract';
import type { Destination } from './destinations.contract';

/** Where the person solves what stopped them, and what the link that takes them there says. */
export interface Remedy {
  readonly labelKey: string;
  readonly destination: Destination;
}

/** The one an answer carries, or none: this version may not know a place a newer server names. */
export function asRemedy(value: unknown): Remedy | null {
  const { labelKey, destination } = (value ?? {}) as { labelKey?: unknown; destination?: { type?: unknown; id?: unknown } };
  const known = asDestination(destination?.type, destination?.id);
  return typeof labelKey === 'string' && known ? { labelKey, destination: known } : null;
}
