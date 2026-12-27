import { processEnvironment } from '../../config/environment';

/**
 * Runtime policy for the extensions sandbox.
 *
 * The security envelope every extension runs inside: which hosts it may reach, and the memory and
 * time the isolate may consume. Egress is deny-by-default: an extension can only call out to the
 * hosts listed here (or granted per-tenant capabilities). An operator changes any of them with the
 * variable that names it, declared in `config/variables/extensions.variables.ts`.
 */
const environment = processEnvironment();

export const PLUGIN_POLICY = {
  egress: {
    allowlist: environment.get('PLUGIN_EGRESS_ALLOWLIST'),
  },
  limits: {
    memoryMb: environment.get('PLUGIN_MEMORY_LIMIT_MB'),
    timeoutMs: environment.get('PLUGIN_TIMEOUT_MS'),
  },
} as const;
